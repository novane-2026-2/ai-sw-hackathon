// Electron main ↔ 로컬 FastAPI (명세서 2번 블록 [Electron main ↔ FastAPI]).
//  - 모든 호출에 Authorization: Bearer <GHOST_API_TOKEN>. 토큰은 URL·로그·renderer 에 넣지 않는다.
//  - 성공은 200 + envelope 없는 본문. 실패는 Failure(400/401/503/504/500).
//  - main 쪽 시간 제한 10초. 임의로 다시 시도하지 않는다. signal 이 취소되면 연결을 끊는다(서버가 분석을 멈춘다).
//  - main 의 fetch 로만 부른다. Origin 헤더가 붙으면 서버가 401 로 막는다.
//  - 이벤트에는 ID·종류·분류만 넣는다. 원문·개선문은 넣지 않는다.
import { parseProfile, type Profile } from '../profile'
import { parseAdvisor, type AdvisorTarget } from './advisor'
import type { AnalyzeRequest, Analysis, Failure, GhostEvent, Stats } from '../contract'
import { AnalyzeError, type Analyzer, type HistoryPort } from './analyzer'
import { fail, isValidAnalysis, isValidStats } from './validate'

export const API_VERSION = '1.0.0'
export const ANALYZE_TIMEOUT_MS = 10_000
export const HEALTH_TIMEOUT_MS = 2_000
export const HISTORY_TIMEOUT_MS = 5_000

const TIMED_OUT = '분석 서버가 시간 안에 답하지 않았어요. 다시 눌러 주세요.'

/** engineMissing: 서버는 떴지만 엔진을 못 불러왔다(503). 아직 안 뜬 것과 구분한다. */
export type HealthResult = { ok: true } | (Failure & { engineMissing: boolean })

const FAILURE_CODES: ReadonlySet<string> = new Set<Failure['code']>([
  'BAD_REQUEST', 'UNAUTHORIZED', 'UNAVAILABLE', 'TIMEOUT', 'STALE', 'TARGET_CHANGED', 'COPY_ONLY', 'PERMISSION_DENIED', 'CANCELLED', 'INTERNAL',
])

function statusFailure(status: number): Failure {
  switch (status) {
    case 400: return fail('BAD_REQUEST', '분석 서버가 요청을 거부했습니다.')
    case 401: return fail('UNAUTHORIZED', '분석 서버 인증에 실패했습니다.')
    case 503: return fail('UNAVAILABLE', '분석 서버를 지금 쓸 수 없습니다.', true)
    case 504: return fail('TIMEOUT', '분석 서버가 시간 안에 답하지 못했습니다.', true)
    default: return fail('INTERNAL', '분석 서버 오류입니다.', true)
  }
}

/** 서버가 보낸 Failure 가 형식에 맞으면 그 코드·재시도 여부를 쓰되, 메시지는 우리 문구로 바꾼다(원문 노출 방지). */
function parseFailure(body: unknown, status: number): Failure {
  const base = statusFailure(status)
  if (typeof body !== 'object' || body === null) return base
  const o = body as Record<string, unknown>
  if (typeof o['code'] !== 'string' || !FAILURE_CODES.has(o['code']) || typeof o['retryable'] !== 'boolean') return base
  return { code: o['code'] as Failure['code'], message: base.message, retryable: o['retryable'] }
}

export type ApiOptions = { baseUrl: string; token: string; analyzeTimeoutMs?: number; fetchImpl?: typeof fetch }

export class ApiClient implements Analyzer, HistoryPort {
  advisor: AdvisorTarget | null = null
  private oneWay = false

  // A presentation mode, never an /advise destination or a grant to send text.
  get petAdvisor(): AdvisorTarget | 'oneway' | null {
    return this.oneWay && this.advisor === 'ollama' ? 'oneway' : this.advisor
  }

  profile: Profile = {}
  private readonly fetchImpl: typeof fetch
  private readonly analyzeTimeoutMs: number
  /** 분석할 수 있는지가 바뀔 때 main 에 알린다. 통계 응답만으로는 online 이라고 하지 않는다. */
  onConnection: ((online: boolean) => void) | null = null

  constructor(private readonly opts: ApiOptions) {
    if (!/^[0-9a-f]{64}$/.test(opts.token)) throw new Error('GHOST_API_TOKEN 형식이 아닙니다(32바이트 hex).')
    this.fetchImpl = opts.fetchImpl ?? fetch
    this.analyzeTimeoutMs = opts.analyzeTimeoutMs ?? ANALYZE_TIMEOUT_MS
  }

  private async call(method: 'GET' | 'POST' | 'DELETE', path: string, body: unknown, timeoutMs: number, signal?: AbortSignal): Promise<{ status: number; body: unknown; headers: Headers }> {
    if (signal?.aborted) throw new AnalyzeError(fail('CANCELLED', '분석을 취소했습니다.', true))
    const ctl = new AbortController()
    let timedOut = false
    const timer = setTimeout(() => { timedOut = true; ctl.abort() }, timeoutMs)
    const onAbort = () => ctl.abort()
    signal?.addEventListener('abort', onAbort, { once: true })
    let res: Response
    try {
      res = await this.fetchImpl(this.opts.baseUrl + path, {
        method,
        headers: { Authorization: `Bearer ${this.opts.token}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), Accept: 'application/json' },
        body: body === undefined ? null : JSON.stringify(body),
        signal: ctl.signal,
        redirect: 'error',
      })
    } catch {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      if (timedOut) throw new AnalyzeError(fail('TIMEOUT', TIMED_OUT, true))
      if (signal?.aborted) throw new AnalyzeError(fail('CANCELLED', '분석을 취소했습니다.', true))
      this.onConnection?.(false)
      throw new AnalyzeError(fail('UNAVAILABLE', '분석 서버에 연결할 수 없습니다.', true))
    }
    let parsed: unknown = null
    try {
      parsed = await res.json()
    } catch {
      parsed = null
    } finally {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
    }
    if (timedOut) throw new AnalyzeError(fail('TIMEOUT', TIMED_OUT, true))
    if (signal?.aborted) throw new AnalyzeError(fail('CANCELLED', '분석을 취소했습니다.', true))
    if (res.status === 200) {
      if (path === '/v1/stats') this.profile = parseProfile(res.headers?.get('X-Ghost-Profile') ?? null)
      if (path === '/v1/history' && method === 'DELETE') this.profile = {}
    }
    return { status: res.status, body: parsed, headers: res.headers }
  }

  private unwrap(r: { status: number; body: unknown }): unknown {
    if (r.status !== 200) throw new AnalyzeError(parseFailure(r.body, r.status))
    if (r.body === null) throw new AnalyzeError(fail('INTERNAL', '분석 서버의 답을 읽지 못했어요.', true))
    return r.body
  }

  /** GET /v1/health → {ok:true, version:"1.0.0"} 이어야 한다. */
  async health(): Promise<HealthResult> {
    this.advisor = null
    this.oneWay = false
    const no = (f: Failure, engineMissing = false): HealthResult => ({ ...f, engineMissing })
    try {
      const r = await this.call('GET', '/v1/health', undefined, HEALTH_TIMEOUT_MS)
      if (r.status === 503) return no(fail('UNAVAILABLE', '분석 엔진을 불러오지 못했어요. 서버 설치 상태를 확인해 주세요.'), true)
      const o = this.unwrap(r) as Record<string, unknown>
      if (o['ok'] !== true) return no(fail('UNAVAILABLE', '분석 서버 상태 확인에 실패했습니다.', true))
      if (o['version'] !== API_VERSION) return no(fail('UNAVAILABLE', `분석 서버 규격 버전이 맞지 않습니다(필요: ${API_VERSION}).`))
      this.advisor = parseAdvisor(r.headers?.get('X-Ghost-Advisor'))
      this.oneWay = this.advisor === 'ollama' && r.headers?.get('X-Ghost-Oneway') === '1'
      return { ok: true }
    } catch (e) {
      return no(e instanceof AnalyzeError ? e.failure : fail('INTERNAL', '상태 확인 중 오류입니다.', true))
    }
  }

  async analyze(req: AnalyzeRequest, signal?: AbortSignal): Promise<Analysis> {
    const r = await this.call('POST', '/v1/analyze', req, this.analyzeTimeoutMs, signal)
    this.onConnection?.(r.status !== 503) // 엔진을 못 쓰면 서버가 떠 있어도 "연결 안 됨"
    const a = this.unwrap(r)
    if (!isValidAnalysis(a, req)) throw new AnalyzeError(fail('INTERNAL', '분석 결과를 읽지 못했어요. 다시 눌러 주세요.', true))
    return a
  }

  async advise(req: AnalyzeRequest, signal?: AbortSignal): Promise<Analysis> {
    if (!this.advisor || req.mode !== 'review' || !req.remoteAllowed || req.choiceId !== null ||
        req.context || req.source === 'ocr' || signal?.aborted) {
      throw new AnalyzeError(fail('BAD_REQUEST', '승인한 초안만 조언을 요청할 수 있어요.'))
    }
    const r = await this.call('POST', '/v1/advise', req, 50_000, signal)
    const a = this.unwrap(r)
    if (!isValidAnalysis(a, req)) throw new AnalyzeError(fail('INTERNAL', '프롬프트 조언 결과를 읽지 못했어요. 다시 눌러 주세요.', true))
    return a
  }

  async sendEvent(e: GhostEvent): Promise<void> {
    // 정해진 필드만 옮겨 담는다(다른 값이 섞여 나가지 않게).
    const body: GhostEvent = { eventId: e.eventId, draftId: e.draftId, revision: e.revision, kind: e.kind, skill: e.skill }
    this.unwrap(await this.call('POST', '/v1/events', body, HISTORY_TIMEOUT_MS))
  }

  async stats(): Promise<Stats> {
    const s = this.unwrap(await this.call('GET', '/v1/stats', undefined, HISTORY_TIMEOUT_MS))
    if (!isValidStats(s)) throw new AnalyzeError(fail('INTERNAL', '통계를 읽지 못했어요.', true))
    return s
  }

  async clearHistory(): Promise<void> {
    this.unwrap(await this.call('DELETE', '/v1/history', undefined, HISTORY_TIMEOUT_MS))
  }
}
