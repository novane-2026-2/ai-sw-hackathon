// main 메모리의 초안·승인 상태. renderer 는 이 상태의 스냅샷만 받는다.
//
// 관리하는 것: 대상(targetId), 원문, draftId, revision, 마지막 requestId, 승인 가능한 제안(suggestionId),
// undoId. 입력창 글은 메모리에만 있고 파일·로그로 나가지 않는다(log 콜백에는 ID·길이 같은 메타만).
//
// 규칙(명세서 2번 블록 4항):
//  - 글이 바뀌면(revision 증가) 이전 응답과 승인을 버린다. 대상이 바뀌면 새 draftId.
//  - Allow 는 suggestionId(+draftId/revision)로만 받는다. 적용할 글은 main 이 저장한 제안이다.
//  - 같은 제안은 한 번만 적용한다. 새 분석 요청을 시작하면 이전 승인 권한은 만료된다.
//  - 실제 쓰기는 도우미가 "같은 입력창 포커스 + 원문 일치"를 다시 확인한 뒤에만 한다.
//  - 직접 쓸 수 없으면(canApply=false) 복사만 제공한다. 자동 전송·자동 붙여넣기는 없다.
//  - Undo 는 undoId 로 한 번만. 되돌리지 못해도 원문은 메모리에 남겨 복사할 수 있다.
//  - 자동 분석(autoLocal)은 글이 700ms 동안 그대로이고 한글 조합 중이 아닐 때만, revision 마다 한 번.
//    조합 여부를 알 수 없으면(null) 700ms 안정만 본다. main 이 직접 쓴 글(적용·되돌리기)은 자동 분석하지 않는다.
//  - ask(활용법·모델 추천 질문)는 별도 수동 초안으로 보여 준다. 원래 초안·제안·승인은 main 에 그대로 두고,
//    그 수동 초안에 keep 을 보내면 원래 화면으로 돌아간다. 입력창에는 아무것도 쓰지 않는다.
//  - 통계와 레벨은 서버 값만 쓴다. 이벤트는 ID·종류·분류만 보내고, 보내지 못하면 같은 eventId 로 메모리에
//    남겼다가 다음 기회에 보낸다. 데모(connection='demo')만 메모리에서 따로 센다.
import { randomUUID } from 'node:crypto'
import type { AnalyzeRequest, Analysis, Command, Draft, Failure, GhostEvent, Panel, Platform, Receipt, Ref, Settings, Skill, Snapshot, Stats } from '../contract'
import { AnalyzeError, type Analyzer, type HistoryPort } from './analyzer'
import { PLACES, type Attachments, type CaptureResult, type PlaceId, type TargetPort } from './target'
import type { UsageDraft } from './usageWatch'
import { codePoints, fail, isValidAnalysis, MAX_TEXT } from './validate'

/** 안내 문구를 도우미가 놓쳤을 때를 대비한 2차 방어. */
export const KNOWN_PLACEHOLDERS: readonly string[] = [
  '무엇이든 요청하세요', '무엇이든 물어보세요', 'Ask anything', 'Message ChatGPT', 'ChatGPT에게 메시지 보내기',
  'How can I help you today?', '오늘 어떤 도움을 드릴까요?', 'Reply to Claude', 'Claude에게 답장하기', 'Write a message', '메시지를 입력하세요',
]

export function isBlankOrPlaceholder(text: string): boolean {
  const norm = text.replace(/[\u200B\uFEFF\u2060]/g, '').replace(/\u00A0/g, ' ').trim()
  return norm === '' || KNOWN_PLACEHOLDERS.includes(norm.replace(/\s*(…+|\.\.\.)$/, ''))
}

/** 분석 요청의 context. 이미지나 PDF 가 확실히 있을 때만 수를 적고, 없거나 모르면 비운다. 파일 이름은 넣지 않는다. */
export function attachmentContext(a: Attachments | null): string {
  return a && (a.image > 0 || a.pdf > 0) ? `ghost-attachment:image=${a.image},pdf=${a.pdf}` : ''
}

/** 첨부를 붙이거나 지웠는지. 없음과 모름 사이는 붙은 것이 확인되지 않았으므로 바뀐 것으로 보지 않는다. */
function attachmentsChanged(a: Attachments | null, b: Attachments | null): boolean {
  const key = (x: Attachments | null) => (x && x.image + x.pdf + x.other > 0 ? `${x.image},${x.pdf},${x.other}` : '')
  return key(a) !== key(b)
}

export type SessionDeps = {
  target: TargetPort
  analyzer: Analyzer | null
  connection: Snapshot['connection']
  clipboard: { writeText(text: string): void }
  newId?: (prefix: string) => string
  now?: () => number
  log?: (msg: string) => void
  analyzeTimeoutMs?: number
  allowAdvise?: boolean
}

type Bound = {
  targetId: string; place: PlaceId; platform: Platform; draftId: string; revision: number; text: string; canApply: boolean
  attachments: Attachments | null // 입력창에 붙은 첨부 수. null = 모름
  textRev: number      // 사용자가 마지막으로 글을 바꾼 revision(첨부만 바뀐 것은 세지 않는다)
  changedAt: number    // 마지막으로 글이나 첨부가 바뀐(또는 조합 중이던) 시각
  autoDone: boolean    // 이 revision 은 자동 분석을 했거나 하지 않기로 함
  skill: Skill         // 이 초안에서 마지막으로 받은 분석의 분류(이벤트용)
  coachedRev: number | null // 처음으로 통과하지 못한 revision
  helped: boolean      // 제안을 적용하거나 복사했다(독립 작성이 아님)
  independentSent: boolean
}
/** 질문과 답. analysis 가 null 이면 기다리는 중. */
type Asked = { draftId: string; requestId: string; platform: Platform; text: string; analysis: Analysis | null; abort: AbortController }
type Suggestion = { suggestionId: string; rewrite: string; targetId: string; draftId: string; revision: number; skill: Skill; consumed: boolean; copyOnly?: boolean }
type UndoEntry = { undoId: string; helperUndoId: string; targetId: string; draftId: string; revision: number; skill: Skill; original: string }

export const STABLE_MS = 700
const MAX_PENDING_EVENTS = 200

const DEFAULT_SETTINGS: Settings = { paused: false, showHints: true, startAtLogin: false, autoLocal: true }
const INITIAL_STATS: Stats = {
  analyzed: 0, applied: 0, copied: 0, kept: 0, undone: 0, independent: 0, retries: 0, completed: 0,
  measuredCoachTokens: 0, estimatedCoachTokens: 0, level: 1,
}

export class Session {
  private seq = 0
  private panel: Panel = 'overlay'
  private settings: Settings = { ...DEFAULT_SETTINGS }
  private stats: Stats = { ...INITIAL_STATS }
  private connection: Snapshot['connection']
  private analyzer: Analyzer | null
  private bound: Bound | null = null
  private analysis: Analysis | null = null
  private suggestion: Suggestion | null = null
  private undo: UndoEntry | null = null
  /** 되돌리기에 실패했을 때 복사할 수 있게 남겨 둔 원문(메모리에만). */
  private recoverable: string | null = null
  private activeRequest: { requestId: string; abort: AbortController } | null = null
  private asked: Asked | null = null
  private confirming = false
  private writing = false
  private writeCount = 0 // 읽는 사이에 쓰기가 있었는지 본다
  private polling = false
  private helperDown = false
  private history: HistoryPort | null = null
  private pendingEvents: GhostEvent[] = []
  /** 서버 기록 호출은 한 줄로 세운다(이벤트 → 통계, 삭제 순서가 섞이지 않게). */
  private historyChain: Promise<void> = Promise.resolve()
  private lostPolls = 0
  private error: Failure | null = null
  private listeners = new Set<(s: Snapshot) => void>()
  private inflight = new Set<Promise<void>>()
  private snapshot: Snapshot

  constructor(private readonly deps: SessionDeps) {
    this.connection = deps.connection
    this.analyzer = deps.analyzer
    this.snapshot = this.build()
  }

  // ---- 공개 -------------------------------------------------------------

  getState(): Snapshot {
    return structuredClone(this.snapshot)
  }

  /** 지금 초안을 어디에 적용하는지(예: "Claude 앱"). 규격의 Snapshot 에는 앱과 웹을 가르는 값이 없어 따로 준다. */
  place(): string | null {
    return this.bound ? PLACES[this.bound.place] : null
  }

  /** 토큰 읽기가 볼 초안(질문 화면이어도 원래 초안). 글은 넘기지 않는다. */
  usageDraft(): UsageDraft | null {
    const b = this.bound
    return b ? { draftId: b.draftId, place: b.place, command: b.text.trimStart().startsWith('/') } : null
  }

  isWriting(): boolean {
    return this.writing
  }

  subscribe(listener: (s: Snapshot) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** 진행 중인 분석·쓰기가 모두 끝날 때까지 기다린다(시험용). */
  async settle(): Promise<void> {
    while (this.inflight.size > 0) await Promise.all([...this.inflight])
  }

  setConnection(c: Snapshot['connection']): void {
    if (this.connection === c) return
    this.connection = c
    if (c === 'online' && this.error?.code === 'UNAVAILABLE' && !this.helperDown) this.error = null
    this.publish()
  }

  /** 서버 기록을 붙이거나 뗀다. 붙으면 밀린 이벤트를 보내고 서버 통계를 받는다. */
  setHistory(h: HistoryPort | null): void {
    this.history = h
    if (h) this.syncHistory()
  }

  /** 분석기를 붙이거나 뗀다(서버 연결·끊김). 끊기면 진행 중 분석을 취소한다. 데모로 바꾸지 않는다. */
  setAnalyzer(a: Analyzer | null): void {
    this.analyzer = a
    if (a || (!this.activeRequest && !this.asked)) return
    this.activeRequest?.abort.abort()
    this.activeRequest = null
    if (this.asked && !this.asked.analysis) this.closeAsk()
    this.publish()
  }

  /** 명령과 무관하게 생긴 문제(서버 시작 실패 등)를 화면에 알린다. */
  notice(f: Failure | null): void {
    this.error = f
    this.publish()
  }

  /** 되돌리기에 실패했을 때 남겨 둔 원문이 있으면 클립보드로 복사한다(사용자가 직접 붙여 넣는다). */
  copyRecoverable(): boolean {
    if (this.recoverable === null) return false
    this.deps.clipboard.writeText(this.recoverable)
    return true
  }

  hasRecoverable(): boolean {
    return this.recoverable !== null
  }

  /** 포커스된 입력창을 한 번 읽는다. main 이 주기적으로 호출한다. */
  async poll(): Promise<void> {
    if (this.polling || this.writing || this.settings.paused) return
    this.polling = true
    const writes = this.writeCount
    try {
      const r = await this.deps.target.capture()
      if (this.writing || this.writeCount !== writes || this.settings.paused) return // 쓰기와 겹쳐 읽힌 값은 버린다
      this.onCapture(r)
    } finally {
      this.polling = false
    }
  }

  // Re-read the focused field just before sending the approved bytes. The 250 ms poll
  // may still hold a previous tab, or keep the previous draft during a brief focus loss.
  async adviseCurrent(draftId: string, revision: number, text: string): Promise<Receipt> {
    const stale = () => fail('STALE', '초안이나 입력창이 변경됐어요. 다시 확인해 주세요.', true)
    const b = this.bound
    const current = () => b && this.bound === b && b.draftId === draftId && b.revision === revision &&
      b.text === text && !this.asked && !this.settings.paused && !this.activeRequest &&
      !this.writing && this.connection === 'online'
    if (!b || this.confirming || !current()) return stale()
    this.confirming = true
    try {
      const fresh = await this.deps.target.capture().catch(() => null)
      if (!current() || !fresh?.ok || fresh.composing || fresh.empty || fresh.placeholder ||
          fresh.targetId !== b.targetId || fresh.place !== b.place || fresh.platform !== b.platform ||
          fresh.text !== text) return stale()
      return this.review(draftId, revision, null, true, 'review')
    } finally {
      this.confirming = false
    }
  }

  async command(cmd: Command): Promise<Receipt> {
    switch (cmd.type) {
      case 'review': return cmd.remote
        ? fail('BAD_REQUEST', '조언은 별도 확인 버튼으로 요청해 주세요.')
        : this.review(cmd.draftId, cmd.revision, cmd.choiceId, false, 'review')
      case 'apply': return this.apply(cmd.suggestionId, cmd.draftId, cmd.revision)
      case 'copy': return this.copy(cmd.suggestionId, cmd.draftId, cmd.revision)
      case 'keep': return this.keep(cmd.draftId, cmd.revision)
      case 'undo': return this.undoApply(cmd.undoId)
      case 'retry':
      case 'completed': {
        if (!this.matches(cmd.draftId, cmd.revision)) return this.reject(fail('STALE', '초안이 바뀌었습니다.', true))
        this.record(cmd.type, cmd, this.bound?.skill ?? 'none')
        this.publish()
        return { ok: true }
      }
      case 'refreshStats':
        if (this.demo) return { ok: true }
        if (!this.history) return this.reject(fail('UNAVAILABLE', '분석 서버에 연결되어 있지 않아 통계를 새로 받을 수 없어요.', true))
        this.syncHistory(true)
        return { ok: true }
      case 'clearHistory':
        return this.clearHistory()
      case 'panel':
        this.panel = cmd.panel
        this.publish()
        return { ok: true }
      case 'settings':
        return this.applySettings(cmd.settings)
      case 'ask': return this.ask(cmd.text, cmd.remote)
      case 'manual':
      case 'startCapture':
      case 'stopCapture':
        return this.reject(fail('BAD_REQUEST', '이번 단계에서는 아직 지원하지 않는 명령입니다.'))
    }
  }

  applySettings(s: Settings): Receipt {
    const wasPaused = this.settings.paused
    this.settings = { ...s }
    if (s.paused && !wasPaused) this.clearDraft('일시정지')
    this.publish()
    return { ok: true }
  }

  // ---- 서버 기록(이벤트·통계·삭제) ------------------------------------------

  private get demo(): boolean {
    return this.connection === 'demo'
  }

  /** 사용자의 선택을 기록한다. 데모는 메모리에서만 세고 서버 집계와 섞지 않는다. */
  private record(kind: GhostEvent['kind'], ref: Ref, skill: Skill): void {
    if (this.demo) {
      const key = kind === 'retry' ? 'retries' : kind
      this.stats[key]++
      return
    }
    this.pendingEvents.push({ eventId: this.id('evt'), draftId: ref.draftId, revision: ref.revision, kind, skill })
    if (this.pendingEvents.length > MAX_PENDING_EVENTS) this.pendingEvents.shift()
    this.syncHistory()
  }

  private chain(work: (h: HistoryPort) => Promise<void>): void {
    this.historyChain = this.historyChain.then(async () => {
      const h = this.history
      if (h) await work(h)
    })
    this.track(this.historyChain)
  }

  /** 밀린 이벤트를 차례로 보내고 서버 통계를 받는다. report 면 실패를 화면에 알린다. */
  private syncHistory(report = false): void {
    if (!this.history) return
    this.chain(async (h) => {
      try {
        while (this.pendingEvents[0]) {
          const e = this.pendingEvents[0]
          try {
            await h.sendEvent(e)
          } catch (err) {
            // 거절된 이벤트(400)만 버린다. 그 밖에는 같은 eventId 로 다음에 다시 보낸다(서버가 한 번만 센다).
            if (!(err instanceof AnalyzeError) || err.failure.code !== 'BAD_REQUEST') throw err
            this.log(`이벤트 거절됨(${e.kind})`)
          }
          if (this.pendingEvents[0] === e) this.pendingEvents.shift()
        }
        await this.loadStats(h)
      } catch (err) {
        const f = this.historyFailure(err)
        this.log(`기록 동기화 실패(${f.code})`)
        if (report) this.notice({ ...f, message: '통계를 새로 받지 못했어요. 잠시 뒤 다시 눌러 주세요.' })
      }
    })
  }

  private async loadStats(h: HistoryPort): Promise<void> {
    const s = await h.stats()
    if (this.history !== h) return
    this.stats = s
    this.publishIfChanged()
  }

  private clearHistory(): Receipt {
    if (this.demo) {
      this.stats = { ...INITIAL_STATS }
      this.publish()
      return { ok: true }
    }
    if (!this.history) return this.reject(fail('UNAVAILABLE', '분석 서버에 연결되어 있지 않아 기록을 지울 수 없어요.', true))
    this.chain(async (h) => {
      const before = this.pendingEvents.length
      try {
        await h.clearHistory()
        this.pendingEvents.splice(0, before) // 지우기 전의 기록은 나중에도 보내지 않는다
        if (this.bound) this.bound.coachedRev = null
        await this.loadStats(h)
      } catch (err) {
        this.notice({ ...this.historyFailure(err), message: '기록을 지웠는지 확인하지 못했어요. 다시 눌러 주세요.' })
      }
    })
    return { ok: true }
  }

  private historyFailure(err: unknown): Failure {
    return err instanceof AnalyzeError ? err.failure : fail('INTERNAL', '기록 처리 중 오류입니다.', true)
  }

  // ---- 입력창 읽기 --------------------------------------------------------

  private onCapture(r: CaptureResult): void {
    if (!r.ok) {
      if (r.code === 'UNAVAILABLE') {
        if (this.error?.code !== 'UNAVAILABLE') {
          this.helperDown = true
          this.error = fail('UNAVAILABLE', '입력창 도우미를 사용할 수 없습니다: ' + r.message, true)
          this.publish()
        }
      }
      // 잠깐의 깜빡임은 넘기고, 두 번 연속 대상이 아니면 초안을 지운다(탭·창 변경).
      if (this.bound && ++this.lostPolls >= 2) this.clearDraft('대상 벗어남')
      return
    }
    this.lostPolls = 0
    // 도우미가 되살아났을 때만 지운다. 서버 연결 실패 안내는 남겨 둔다.
    if (this.helperDown) {
      this.helperDown = false
      if (this.error?.code === 'UNAVAILABLE') this.error = null
    }

    if (r.empty || r.placeholder || isBlankOrPlaceholder(r.text)) {
      // 빈 입력창(안내 문구 포함)은 초안이 아니다. 같은 입력창이라도 작성 세션을 끝낸다.
      if (this.bound) this.clearDraft(r.placeholder ? '빈 입력창(안내 문구 무시)' : '빈 입력창')
      else this.publishIfChanged()
      return
    }

    const b = this.bound
    if (!b || b.targetId !== r.targetId) {
      if (b) this.clearDraft('다른 입력창')
      this.closeAsk()
      this.bound = {
        targetId: r.targetId, place: r.place, platform: r.platform, draftId: this.id('draft'), revision: 1, text: r.text, canApply: r.canApply,
        attachments: r.attachments, textRev: 1, changedAt: this.now(), autoDone: false,
        skill: 'none', coachedRev: null, helped: false, independentSent: false,
      }
      this.log(`초안 시작 ${this.bound.draftId} rev1 (${codePoints(r.text)}자, ${r.canApply ? '직접 적용 가능' : '복사만'})`)
      this.publish()
      return
    }
    const attached = attachmentsChanged(b.attachments, r.attachments)
    b.attachments = r.attachments
    if (b.text !== r.text || attached) {
      // 첨부만 바뀌어도 새 revision 이다. 이전 응답·승인은 버리고 안정되면 다시 분석한다.
      const edited = b.text !== r.text
      b.text = r.text
      b.revision++
      if (edited) b.textRev = b.revision
      b.canApply = r.canApply
      b.changedAt = this.now()
      b.autoDone = false
      this.invalidate(edited ? '글 변경' : '첨부 변경')
      this.log(`초안 변경 ${b.draftId} rev${b.revision} (${codePoints(r.text)}자)`)
      this.publish()
      return
    }
    if (r.composing === true) b.changedAt = this.now() // 조합 중이면 아직 안정되지 않았다
    if (b.canApply !== r.canApply) {
      b.canApply = r.canApply
      this.publish()
    }
    this.maybeAutoAnalyze()
  }

  /** 700ms 동안 그대로인 초안만 자동 분석한다. */
  private maybeAutoAnalyze(): void {
    const b = this.bound
    if (!b || b.autoDone || !this.settings.autoLocal || this.settings.paused || this.stats.level >= 5) return
    if (!this.analyzer || this.activeRequest || this.writing || this.confirming || this.analysis) return
    if (this.now() - b.changedAt < STABLE_MS) return
    b.autoDone = true
    const r = this.review(b.draftId, b.revision, null, false, 'auto')
    if ('code' in r) this.log(`자동 분석 생략(${r.code})`)
  }

  // ---- 분석 ---------------------------------------------------------------

  private review(draftId: string, revision: number, choiceId: string | null, remote: boolean, mode: 'review' | 'auto'): Receipt {
    if (remote && (!this.deps.allowAdvise || !this.analyzer?.advise)) {
      return this.reject(fail('BAD_REQUEST', '프롬프트 조언 모델이 설정되지 않았습니다.'))
    }
    if (this.writing) return this.reject(fail('STALE', '입력창에 적용하는 중입니다.', true))
    const b = this.bound
    if (!b || b.draftId !== draftId || b.revision !== revision) return this.reject(fail('STALE', '초안이 바뀌었습니다. 최신 초안으로 다시 요청하세요.', true))
    if (codePoints(b.text) > MAX_TEXT) return this.reject(fail('BAD_REQUEST', '초안이 16000자를 넘어 분석하지 않습니다.'))
    if (!this.analyzer) return this.reject(fail('UNAVAILABLE', '분석 서버에 연결되어 있지 않습니다.', true))

    // 새 요청을 시작하면 이전 응답과 승인 권한은 만료된다.
    this.activeRequest?.abort.abort()
    this.analysis = null
    this.suggestion = null
    this.error = null
    const requestId = this.id('req')
    const abort = new AbortController()
    this.activeRequest = { requestId, abort }
    if (this.demo) this.stats.analyzed++
    b.autoDone = true
    const req: AnalyzeRequest = {
      requestId, draftId: b.draftId, revision: b.revision,
      platform: b.platform, source: 'accessibility',
      // 원격 조언은 확인한 글만 보낸다(규격과 서버가 빈 context 만 받는다).
      text: b.text, context: remote ? '' : attachmentContext(b.attachments), mode, choiceId: mode === 'review' ? choiceId : null,
      level: this.stats.level, remoteAllowed: remote,
    }
    this.publish()
    this.track(this.runAnalysis(req, b.targetId, abort, remote && mode === 'review' && choiceId === null))
    return { ok: true }
  }

  /** 활용법 질문. 결과는 별도 수동 초안(source='manual')으로 보여 주고 원래 초안과 제안은 건드리지 않는다. */
  private ask(text: string, remote: boolean): Receipt {
    if (remote) return this.reject(fail('BAD_REQUEST', '원격 분석은 이번 단계에서 지원하지 않습니다.'))
    if (isBlankOrPlaceholder(text)) return this.reject(fail('BAD_REQUEST', '질문을 적어 주세요.'))
    if (codePoints(text) > MAX_TEXT) return this.reject(fail('BAD_REQUEST', '질문이 16000자를 넘어 보내지 않습니다.'))
    if (!this.analyzer) return this.reject(fail('UNAVAILABLE', '분석 서버에 연결되어 있지 않습니다.', true))
    this.closeAsk()
    this.error = null
    const asked: Asked = {
      draftId: this.id('ask'), requestId: this.id('req'), platform: this.bound?.platform ?? 'other', text,
      analysis: null, abort: new AbortController(),
    }
    this.asked = asked
    if (this.demo) this.stats.analyzed++
    const req: AnalyzeRequest = {
      requestId: asked.requestId, draftId: asked.draftId, revision: 1, platform: asked.platform, source: 'manual',
      text, context: '', mode: 'ask', choiceId: null, level: this.stats.level, remoteAllowed: false,
    }
    this.publish()
    this.track((async () => {
      const r = await this.callAnalyzer(req, asked.abort)
      if (this.asked !== asked) return // 돌아갔거나 다시 물었다
      if ('analysis' in r) {
        asked.analysis = r.analysis
        this.syncHistory()
      } else {
        this.closeAsk()
        if (r.failure.code !== 'CANCELLED') this.error = r.failure
      }
      this.publish()
    })())
    return { ok: true }
  }

  private closeAsk(): void {
    this.asked?.abort.abort()
    this.asked = null
  }

  /** 시간 제한을 두고 분석기를 부르고 응답이 규격에 맞는지 확인한다. */
  private async callAnalyzer(req: AnalyzeRequest, abort: AbortController, useAdvisor = false): Promise<{ analysis: Analysis } | { failure: Failure }> {
    const analyzer = this.analyzer
    if (!analyzer) return { failure: fail('UNAVAILABLE', '분석 서버에 연결되어 있지 않습니다.', true) }
    const timeoutMs = useAdvisor ? 52_000 : (this.deps.analyzeTimeoutMs ?? 10_000)
    let timer: NodeJS.Timeout | undefined
    try {
      const call = useAdvisor && analyzer.advise ? analyzer.advise(req, abort.signal) : analyzer.analyze(req, abort.signal)
      const result: unknown = await Promise.race([
        call,
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            abort.abort()
            reject(new AnalyzeError(fail('TIMEOUT', '분석 서버가 시간 안에 답하지 않았어요. 다시 눌러 주세요.', true)))
          }, timeoutMs)
        }),
      ])
      return isValidAnalysis(result, req) ? { analysis: result } : { failure: fail('INTERNAL', '분석 결과를 읽지 못했어요. 다시 눌러 주세요.', true) }
    } catch (e) {
      return { failure: e instanceof AnalyzeError ? e.failure : fail('INTERNAL', '분석 중 오류가 났습니다.', true) }
    } finally {
      if (timer) clearTimeout(timer)
    }
  }

  private async runAnalysis(req: AnalyzeRequest, targetId: string, abort: AbortController, useAdvisor = false): Promise<void> {
    const r = await this.callAnalyzer(req, abort, useAdvisor)

    // 늦은 응답: 그 사이 다른 요청이 시작됐거나 초안이 바뀌었으면 버린다.
    if (this.activeRequest?.requestId !== req.requestId) return
    this.activeRequest = null
    const b = this.bound
    if (!b || b.draftId !== req.draftId || b.revision !== req.revision || b.targetId !== targetId) {
      this.publish()
      return
    }
    if ('failure' in r) {
      if (r.failure.code !== 'CANCELLED') this.error = r.failure
    } else {
      const result = r.analysis
      this.analysis = result
      b.skill = result.skill
      if (result.status === 'suggest' && result.suggestionId && result.rewrite) {
        this.suggestion = {
          suggestionId: result.suggestionId, rewrite: result.rewrite,
          targetId, draftId: req.draftId, revision: req.revision, skill: result.skill, consumed: false,
        }
      }
      if (result.status !== 'pass') b.coachedRev ??= req.revision
      else if (b.coachedRev !== null && b.coachedRev < b.textRev && !b.helped && !b.independentSent) {
        // 코칭을 받은 뒤 제안을 쓰지 않고 직접 고쳐 통과했다. 초안마다 한 번. 인정 여부는 서버가 정한다.
        b.independentSent = true
        this.record('independent', req, result.skill)
      }
      this.syncHistory()
    }
    this.publish()
  }

  // ---- 승인(적용·복사·유지) -------------------------------------------------

  /** 제안이 지금 초안과 대상에 그대로 묶여 있는지 확인한다. */
  private liveSuggestion(suggestionId: string, draftId: string, revision: number): Suggestion | Failure {
    const s = this.suggestion
    const b = this.bound
    if (!s || s.suggestionId !== suggestionId) return fail('STALE', '이 제안은 더 이상 유효하지 않습니다.')
    if (!b || b.draftId !== draftId || b.revision !== revision
      || s.draftId !== b.draftId || s.revision !== b.revision || s.targetId !== b.targetId) {
      return fail('STALE', '초안이 바뀌어 이 제안을 쓸 수 없습니다. 다시 분석하세요.')
    }
    return s
  }

  private apply(suggestionId: string, draftId: string, revision: number): Receipt {
    if (this.writing) return this.reject(fail('STALE', '이미 적용하는 중입니다.'))
    const s = this.liveSuggestion(suggestionId, draftId, revision)
    if ('code' in s) return this.reject(s)
    if (s.consumed) return this.reject(fail('STALE', '이 제안은 이미 적용했습니다.'))
    const b = this.bound
    if (!b) return this.reject(fail('STALE', '초안이 없습니다.'))
    if (!b.canApply || s.copyOnly) return this.reject(fail('COPY_ONLY', '이 입력창은 직접 바꿀 수 없어 복사만 가능합니다.'))

    s.consumed = true // 결과를 기다리는 동안의 연속 클릭도 막는다
    this.writing = true
    this.writeCount++
    this.error = null
    this.publish()
    const original = b.text
    this.track((async () => {
      const r = await this.deps.target.write(b.targetId, original, s.rewrite)
      this.writing = false
      if (r.ok) {
        const after = r.text ?? s.rewrite
        // 쓰는 사이 일시정지로 초안을 지웠으면 되돌리기도 끝났다. 원문만 복사할 수 있게 남긴다.
        const live = this.bound === b
        this.undo = live ? { undoId: this.id('undo'), helperUndoId: r.undoId, targetId: b.targetId, draftId: b.draftId, revision: s.revision, skill: s.skill, original } : null
        this.recoverable = live ? null : original
        b.text = after
        b.revision++
        b.changedAt = this.now()
        b.autoDone = true // 우리가 쓴 글은 자동 분석하지 않는다
        this.analysis = null
        this.suggestion = null
        b.helped = true
        this.record('applied', s, s.skill)
        this.log(`적용 ${b.draftId} → rev${b.revision}${r.matched ? '' : ' (읽은 값이 미리 본 문장과 다름)'}`)
        if (!r.matched) this.error = fail('INTERNAL', '적용했지만 입력창 내용이 미리 본 문장과 다릅니다. 확인 후 필요하면 되돌리세요.')
      } else {
        switch (r.code) {
          case 'TARGET_CHANGED':
          case 'NOT_TARGET':
            s.consumed = false // 아무것도 쓰지 않았다. 입력창을 다시 클릭하면 다시 시도할 수 있다.
            this.error = fail('TARGET_CHANGED', '원래 입력창에 포커스가 없어 적용하지 않았습니다. ' + PLACES[b.place] + ' 입력창을 클릭한 뒤 다시 누르세요.', true)
            break
          case 'STALE':
            this.error = fail('STALE', '입력창 내용이 바뀌어 적용하지 않았습니다. 다시 분석하세요.', true)
            break
          case 'COPY_ONLY':
            s.consumed = false
            // A later UIA poll may still advertise write access. The rejected
            // suggestion remains usable by explicit copy, never by a second write.
            s.copyOnly = true
            b.canApply = false
            this.error = fail('COPY_ONLY', '이 입력창은 직접 바꿀 수 없습니다. 복사를 사용하세요.')
            break
          default:
            // 결과를 알 수 없다(시간 초과 등). 같은 제안을 다시 쓰지 않는다. 뒤늦게 적용됐을 수 있어
            // 원문을 남기고, 이 초안은 혼자 고친 것으로 세지 않는다.
            this.recoverable = original
            b.helped = true
            this.error = fail('UNAVAILABLE', '적용 결과를 확인하지 못했습니다. 입력창을 직접 확인하세요.')
        }
      }
      this.publish()
    })())
    return { ok: true }
  }

  private copy(suggestionId: string, draftId: string, revision: number): Receipt {
    const s = this.liveSuggestion(suggestionId, draftId, revision)
    if ('code' in s) return this.reject(s)
    this.deps.clipboard.writeText(s.rewrite) // 복사만. 붙여 넣기는 사용자가 한다.
    if (this.error?.code === 'COPY_ONLY') this.error = null
    if (this.bound) this.bound.helped = true
    this.record('copied', s, s.skill)
    this.publish()
    return { ok: true }
  }

  private keep(draftId: string, revision: number): Receipt {
    if (this.asked && this.asked.draftId === draftId) {
      // 질문 답을 닫고 원래 초안과 제안으로 돌아간다. 제안을 고른 것이 아니므로 기록하지 않는다.
      this.closeAsk()
      this.publish()
      return { ok: true }
    }
    if (!this.matches(draftId, revision)) return this.reject(fail('STALE', '초안이 바뀌었습니다.', true))
    this.activeRequest?.abort.abort()
    this.activeRequest = null
    this.analysis = null
    this.suggestion = null
    if (this.error?.code === 'COPY_ONLY') this.error = null
    this.record('kept', { draftId, revision }, this.bound?.skill ?? 'none')
    this.publish()
    return { ok: true }
  }

  private undoApply(undoId: string): Receipt {
    const u = this.undo
    if (!u || u.undoId !== undoId) return this.reject(fail('STALE', '되돌릴 수 있는 적용이 없습니다.'))
    if (this.writing) return this.reject(fail('STALE', '입력창에 쓰는 중입니다.'))
    this.writing = true
    this.writeCount++
    this.undo = null // 한 번만. 아래에서 다시 시도할 수 있는 경우에만 되살린다.
    this.error = null
    this.publish()
    this.track((async () => {
      const r = await this.deps.target.undo(u.helperUndoId)
      this.writing = false
      if (r.ok) {
        const b = this.bound
        if (b && b.targetId === u.targetId) {
          b.text = r.text ?? u.original
          b.revision++
          b.changedAt = this.now()
          b.autoDone = true
        }
        this.analysis = null
        this.suggestion = null
        this.recoverable = null
        this.record('undone', u, u.skill)
        this.log('되돌리기 완료')
        if (!r.matched) this.error = fail('INTERNAL', '되돌렸지만 내용이 원문과 다릅니다. 확인하세요.')
      } else if (r.code === 'TARGET_CHANGED' || r.code === 'NOT_TARGET') {
        // 아무것도 쓰지 않았다. 입력창을 클릭한 뒤 다시 누를 수 있다. 그사이 초안을 지웠으면 복사만 남긴다.
        if (this.bound?.targetId === u.targetId) this.undo = u
        this.recoverable = u.original
        this.error = fail('TARGET_CHANGED', '원래 입력창에 포커스가 없어 되돌리지 않았습니다. 입력창을 클릭한 뒤 다시 누르세요.', true)
      } else if (r.code === 'UNAVAILABLE' || r.code === 'INTERNAL') {
        this.recoverable = u.original
        this.error = fail('UNAVAILABLE', '되돌리기 결과를 확인하지 못했습니다. 입력창을 직접 확인하세요. 원문은 복사할 수 있습니다.')
      } else {
        this.recoverable = u.original
        this.error = fail(r.code === 'COPY_ONLY' ? 'COPY_ONLY' : 'STALE',
          '적용한 뒤 입력창 내용이 바뀌어 되돌리지 않았습니다. 원문은 복사할 수 있습니다.')
      }
      this.publish()
    })())
    return { ok: true }
  }

  // ---- 보조 ---------------------------------------------------------------

  private matches(draftId: string, revision: number): boolean {
    return this.bound !== null && this.bound.draftId === draftId && this.bound.revision === revision
  }

  private invalidate(reason: string): void {
    this.closeAsk()
    if (this.activeRequest) {
      this.activeRequest.abort.abort()
      this.activeRequest = null
    }
    if (this.analysis || this.suggestion) this.log(`이전 응답·승인 폐기(${reason})`)
    this.analysis = null
    this.suggestion = null
    if (this.error?.code !== 'UNAVAILABLE') this.error = null
  }

  private clearDraft(reason: string): void {
    const had = this.bound !== null
    if (this.bound) this.deps.target.release(this.bound.targetId)
    this.invalidate(reason)
    this.bound = null
    this.undo = null
    this.lostPolls = 0
    if (had) this.log(`초안 지움(${reason})`)
    this.publish()
  }

  private reject(f: Failure): Failure {
    return f
  }

  private track(p: Promise<void>): void {
    this.inflight.add(p)
    void p.finally(() => this.inflight.delete(p))
  }

  private id(prefix: string): string {
    if (this.deps.newId) return this.deps.newId(prefix)
    return `${prefix}-${randomUUID()}` // 서버 DB 에 남으므로 실행이 달라도 겹치지 않아야 한다
  }

  private now(): number {
    return this.deps.now ? this.deps.now() : Date.now()
  }

  private log(msg: string): void {
    this.deps.log?.(msg)
  }

  private mascot(): Snapshot['mascot'] {
    if (this.settings.paused) return 'sleep'
    if (this.writing || this.activeRequest || (this.asked && !this.asked.analysis)) return 'reading'
    const st = (this.asked?.analysis ?? this.analysis)?.status
    if (st === 'pass') return 'thumbs-up'
    if (st === 'clarify' || st === 'suggest' || st === 'tip') return 'idea'
    return this.bound ? 'wave' : 'idle'
  }

  private build(): Snapshot {
    const b = this.bound
    const q = this.asked
    const draft: Draft | null = q
      ? { draftId: q.draftId, revision: 1, platform: q.platform, source: 'manual', text: q.text, canApply: false }
      : b
      ? { draftId: b.draftId, revision: b.revision, platform: b.platform, source: 'accessibility', text: b.text, canApply: b.canApply && !this.suggestion?.copyOnly }
      : null
    const analysis = q ? q.analysis : this.analysis && b && this.analysis.draftId === b.draftId && this.analysis.revision === b.revision ? this.analysis : null
    return {
      seq: this.seq, panel: this.panel, mascot: this.mascot(), connection: this.connection, capture: 'off',
      settings: { ...this.settings }, draft, analysis,
      busy: this.writing || this.activeRequest !== null || (q !== null && q.analysis === null),
      undoId: this.undo?.undoId ?? null, stats: { ...this.stats }, error: this.error,
    }
  }

  private publishIfChanged(): void {
    const next = this.build()
    const { seq: _a, ...x } = next
    const { seq: _b, ...y } = this.snapshot
    if (JSON.stringify(x) !== JSON.stringify(y)) this.publish()
  }

  private publish(): void {
    this.seq++
    this.snapshot = this.build()
    const snap = this.snapshot
    for (const l of this.listeners) l(structuredClone(snap))
  }
}
