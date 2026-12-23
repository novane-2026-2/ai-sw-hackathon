// Electron main ↔ 로컬 FastAPI (명세서 2번 블록 [Electron main ↔ FastAPI]).
//  - 모든 호출에 Authorization: Bearer <GHOST_API_TOKEN>. 토큰은 URL·로그·renderer 에 넣지 않는다.
//  - 성공은 200 + envelope 없는 본문. 실패는 Failure(400/401/503/504/500).
//  - main 쪽 시간 제한 10초. 임의로 다시 시도하지 않는다.
import type { AnalyzeRequest, Analysis, Failure } from '../contract'
import { AnalyzeError, type Analyzer } from './analyzer'
import { fail, isValidAnalysis } from './validate'

export const API_VERSION = '1.0.0'
export const ANALYZE_TIMEOUT_MS = 10_000
export const HEALTH_TIMEOUT_MS = 2_000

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

export class ApiClient implements Analyzer {
  private readonly fetchImpl: typeof fetch
  private readonly analyzeTimeoutMs: number
  /** 연결 상태가 바뀔 때 main 에 알린다(online/offline). */
  onConnection: ((online: boolean) => void) | null = null

  constructor(private readonly opts: ApiOptions) {
    if (!/^[0-9a-f]{64}$/.test(opts.token)) throw new Error('GHOST_API_TOKEN 형식이 아닙니다(32바이트 hex).')
    this.fetchImpl = opts.fetchImpl ?? fetch
    this.analyzeTimeoutMs = opts.analyzeTimeoutMs ?? ANALYZE_TIMEOUT_MS
  }

  private async call(method: 'GET' | 'POST', path: string, body: unknown, timeoutMs: number, signal?: AbortSignal): Promise<unknown> {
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
      if (timedOut) throw new AnalyzeError(fail('TIMEOUT', '분석 응답이 10초 안에 오지 않았습니다.', true))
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
    if (timedOut) throw new AnalyzeError(fail('TIMEOUT', '분석 응답이 10초 안에 오지 않았습니다.', true))
    this.onConnection?.(true)
    if (res.status !== 200) throw new AnalyzeError(parseFailure(parsed, res.status))
    if (parsed === null) throw new AnalyzeError(fail('INTERNAL', '분석 서버 응답이 JSON 이 아닙니다.', true))
    return parsed
  }

  /** GET /v1/health → {ok:true, version:"1.0.0"} 이어야 한다. */
  async health(): Promise<{ ok: true } | Failure> {
    try {
      const r = await this.call('GET', '/v1/health', undefined, HEALTH_TIMEOUT_MS)
      const o = r as Record<string, unknown>
      if (o['ok'] !== true) return fail('UNAVAILABLE', '분석 서버 상태 확인에 실패했습니다.', true)
      if (o['version'] !== API_VERSION) return fail('UNAVAILABLE', `분석 서버 규격 버전이 맞지 않습니다(필요: ${API_VERSION}).`)
      return { ok: true }
    } catch (e) {
      return e instanceof AnalyzeError ? e.failure : fail('INTERNAL', '상태 확인 중 오류입니다.', true)
    }
  }

  async analyze(req: AnalyzeRequest, signal?: AbortSignal): Promise<Analysis> {
    const r = await this.call('POST', '/v1/analyze', req, this.analyzeTimeoutMs, signal)
    if (!isValidAnalysis(r, req)) throw new AnalyzeError(fail('INTERNAL', '분석 응답 형식이 규격과 다릅니다.', true))
    return r
  }
}
