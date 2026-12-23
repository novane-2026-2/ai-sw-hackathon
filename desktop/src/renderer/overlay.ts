// 시험용 간단 화면. 4번 ui/ 를 가져오지 않는다. window.ghost(getState·subscribe·command)만 쓴다.
// 입력창 글은 textContent 로만 넣는다(HTML 로 해석하지 않음).
import type { Command, Snapshot } from '../contract'
import { modelQuestion } from '../modelQuestion.js'

const $ = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id)
  if (!el) throw new Error('missing #' + id)
  return el as T
}

const llmMode = location.hash === '#llm=local' ? 'local' : location.hash === '#llm=remote' ? 'remote' : 'off'

const ui = {
  conn: $('conn'), mascot: $('mascot'), status: $('status'), draft: $('draft'), draftMeta: $('draftMeta'),
  review: $<HTMLButtonElement>('review'), advise: $<HTMLButtonElement>('advise'),
  adviseConfirm: $('adviseConfirm'), adviseConfirmOk: $<HTMLButtonElement>('adviseConfirmOk'),
  adviseConfirmCancel: $<HTMLButtonElement>('adviseConfirmCancel'),
  analysisBox: $('analysisBox'), question: $('question'), choices: $('choices'),
  rewriteWrap: $('rewriteWrap'), rewrite: $('rewrite'), tip: $('tip'),
  apply: $<HTMLButtonElement>('apply'), copy: $<HTMLButtonElement>('copy'), keep: $<HTMLButtonElement>('keep'),
  undo: $<HTMLButtonElement>('undo'), notice: $('notice'), draftLabel: $('draftLabel'),
  askModel: $<HTMLButtonElement>('askModel'), askBack: $<HTMLButtonElement>('askBack'), stats: $('stats'),
  refreshStats: $<HTMLButtonElement>('refreshStats'), clearHistory: $<HTMLButtonElement>('clearHistory'), error: $('error'), pause: $<HTMLButtonElement>('pause'), card: $('card'),
}

const MASCOT: Record<Snapshot['mascot'], string> = {
  idle: '👻', wave: '👋', reading: '👀', idea: '💡', 'thumbs-up': '👍', sparkle: '✨', sleep: '💤', fade: '🌫️',
}
const CONN: Record<Snapshot['connection'], string> = { online: '로컬 분석', offline: '연결 안 됨', demo: '데모(가짜 분석)' }

let state: Snapshot | null = null
let lastSeq = -1
let localError = ''
let confirmDraftKey = ''
/** 적용 성공 안내. 그 글이 그대로 있는 동안만 보여 준다. */
let applied: { undoId: string; draftId: string; revision: number } | null = null

function codeLen(s: string): number {
  let n = 0
  for (const _ of s) n++
  return n
}

/** preload 가 상태와 함께 알려 주는 적용 위치(예: "Claude 앱"). */
function place(): string {
  return document.documentElement.dataset['ghostPlace'] ?? '입력창'
}

function statusText(s: Snapshot): string {
  if (s.settings.paused) return '일시정지 중이에요. 입력창을 읽지 않아요.'
  if (s.busy && s.draft?.source === 'manual') return '어떤 모델이 맞는지 보는 중…'
  if (s.busy) return s.analysis === null && s.undoId === null ? '살펴보는 중…' : '입력창에 쓰는 중…'
  if (!s.draft) return 'ChatGPT 나 Claude 입력창에 글을 쓰면 여기에 보여요. (빈 입력창은 초안이 아니에요)'
  const a = s.analysis
  if (s.draft.source === 'manual') return a?.skill === 'model' ? '이런 모델이 잘 맞아요. 바꾸는 건 직접 골라 주세요.' : '이 작업에 도움이 될 방법이에요.'
  if (!a) return '분석을 누르면 살펴볼게요.'
  if (a.status === 'pass') return '좋은 초안이에요! 바꿀 게 없어요.'
  if (a.status === 'clarify') return '하나만 골라 주세요.'
  if (a.status === 'suggest') return s.draft.canApply ? `이렇게 바꾸면 어때요? Allow 를 누르면 ${place()}에 적용돼요.` : '이 입력창은 직접 바꿀 수 없어 복사만 할 수 있어요.'
  return '팁이 있어요.'
}

function trackApplied(prev: Snapshot | null, s: Snapshot): void {
  const d = s.draft
  if (s.undoId !== null && d && !s.busy && !s.error && prev !== null && prev.undoId !== s.undoId) {
    applied = { undoId: s.undoId, draftId: d.draftId, revision: d.revision }
  } else if (applied && d?.source !== 'manual' && (s.undoId !== applied.undoId || d?.draftId !== applied.draftId || d.revision !== applied.revision)) {
    applied = null
  }
}

function render(s: Snapshot): void {
  state = s
  ui.conn.textContent = CONN[s.connection]
  ui.conn.className = 'conn ' + s.connection
  ui.mascot.textContent = MASCOT[s.mascot]
  ui.pause.textContent = s.settings.paused ? '다시 시작' : '일시정지'
  ui.card.classList.toggle('paused', s.settings.paused)
  ui.status.textContent = statusText(s)

  const d = s.draft
  const draftKey = d ? `${d.draftId}:${d.revision}` : ''
  if (confirmDraftKey && confirmDraftKey !== draftKey) confirmDraftKey = ''
  ui.draft.textContent = d ? d.text : '(없음)'
  const asking = d?.source === 'manual'
  ui.draftMeta.textContent = d ? `· ${d.draftId} rev${d.revision} · ${codeLen(d.text)}자 · ${asking ? '질문' : d.canApply ? `${place()}에 적용` : `${place()} (복사만)`}` : ''
  // 질문 답은 별도 수동 초안으로 온다. 원래 초안과 제안은 main 에 그대로 있다.
  ui.draftLabel.textContent = asking ? '물어본 내용' : '읽은 초안'
  ui.review.hidden = asking
  ui.askModel.hidden = !d || asking
  ui.askModel.disabled = s.busy || s.settings.paused
  ui.askBack.hidden = !asking
  ui.review.disabled = !d || s.busy || s.settings.paused
  ui.advise.hidden = llmMode === 'off'
  ui.advise.disabled = !d || s.busy || s.settings.paused || s.connection !== 'online'
  ui.adviseConfirm.hidden = llmMode !== 'remote' || !d || confirmDraftKey !== draftKey
  ui.adviseConfirmOk.disabled = s.busy || s.connection !== 'online'

  const a = s.analysis && d && s.analysis.draftId === d.draftId && s.analysis.revision === d.revision ? s.analysis : null
  ui.analysisBox.hidden = a === null
  ui.question.textContent = a?.question ?? ''
  ui.question.hidden = !a?.question
  ui.choices.replaceChildren()
  if (a && a.status === 'clarify' && d) {
    for (const c of a.choices) {
      const b = document.createElement('button')
      b.type = 'button'
      b.textContent = c.label
      b.disabled = s.busy
      b.addEventListener('click', () => void send({ type: 'review', draftId: d.draftId, revision: d.revision, choiceId: c.id, remote: false }))
      ui.choices.append(b)
    }
  }
  const suggest = a?.status === 'suggest' && a.rewrite !== null && a.suggestionId !== null
  ui.rewriteWrap.hidden = !suggest
  ui.rewrite.textContent = suggest ? a.rewrite : ''
  ui.tip.textContent = a?.tip ? (a.usage.engine === 'remote' ? `[프롬프트 조언 · ${a.usage.model}] ${a.tip}` : a.tip) : ''
  ui.apply.hidden = !suggest
  ui.apply.textContent = d?.canApply ? `Allow · ${place()}에 적용` : `${place()}: 복사만 가능`
  ui.copy.hidden = !suggest
  ui.apply.disabled = !suggest || s.busy || !d?.canApply
  ui.copy.disabled = !suggest || s.busy
  ui.keep.hidden = asking
  ui.keep.disabled = s.busy

  ui.undo.hidden = s.undoId === null
  ui.undo.disabled = s.busy
  const st = s.stats
  ui.stats.textContent = `레벨 ${st.level} · 분석 ${st.analyzed} · 적용 ${st.applied} · 복사 ${st.copied} · 유지 ${st.kept} · 되돌림 ${st.undone} · 독립 ${st.independent}`
  ui.notice.textContent = applied ? '적용했어요! 확인하고 직접 전송하세요.' : ''
  ui.error.textContent = localError || s.error?.message || ''
}

async function send(cmd: Command): Promise<void> {
  const ghost = window.ghost
  if (!ghost) return
  localError = ''
  const r = await ghost.command(cmd)
  if ('code' in r) localError = r.message
  if (state) render(state)
}

ui.review.addEventListener('click', () => {
  confirmDraftKey = ''
  const d = state?.draft
  if (d) void send({ type: 'review', draftId: d.draftId, revision: d.revision, choiceId: null, remote: false })
})
ui.advise.addEventListener('click', () => {
  const d = state?.draft
  if (!d) return
  if (llmMode === 'local') {
    void send({ type: 'review', draftId: d.draftId, revision: d.revision, choiceId: null, remote: true })
  } else if (llmMode === 'remote') {
    const k = `${d.draftId}:${d.revision}`
    confirmDraftKey = confirmDraftKey === k ? '' : k
    if (state) render(state)
  }
})
ui.adviseConfirmOk.addEventListener('click', () => {
  confirmDraftKey = ''
  const d = state?.draft
  if (d) void send({ type: 'review', draftId: d.draftId, revision: d.revision, choiceId: null, remote: true })
})
ui.adviseConfirmCancel.addEventListener('click', () => {
  confirmDraftKey = ''
  if (state) render(state)
})
ui.apply.addEventListener('click', () => {
  const a = state?.analysis
  if (a?.suggestionId) void send({ type: 'apply', suggestionId: a.suggestionId, draftId: a.draftId, revision: a.revision })
})
ui.copy.addEventListener('click', () => {
  const a = state?.analysis
  if (a?.suggestionId) void send({ type: 'copy', suggestionId: a.suggestionId, draftId: a.draftId, revision: a.revision })
})
ui.keep.addEventListener('click', () => {
  const d = state?.draft
  if (d) void send({ type: 'keep', draftId: d.draftId, revision: d.revision })
})
ui.askModel.addEventListener('click', () => {
  const d = state?.draft
  if (d && d.source !== 'manual') void send({ type: 'ask', text: modelQuestion(d.text), remote: false })
})
ui.askBack.addEventListener('click', () => {
  const d = state?.draft
  if (d?.source === 'manual') void send({ type: 'keep', draftId: d.draftId, revision: d.revision })
})
ui.pause.addEventListener('click', () => {
  if (state) void send({ type: 'settings', settings: { ...state.settings, paused: !state.settings.paused } })
})
ui.undo.addEventListener('click', () => {
  const u = state?.undoId
  if (u) void send({ type: 'undo', undoId: u })
})

ui.refreshStats.addEventListener('click', () => void send({ type: 'refreshStats' }))
// 되돌릴 수 없으므로 4초 안에 한 번 더 눌러야 지운다.
let clearArmed: ReturnType<typeof setTimeout> | null = null
function disarmClear(): void {
  if (clearArmed) clearTimeout(clearArmed)
  clearArmed = null
  ui.clearHistory.textContent = '기록 지우기'
}
ui.clearHistory.addEventListener('click', () => {
  if (clearArmed) {
    disarmClear()
    void send({ type: 'clearHistory' })
    return
  }
  ui.clearHistory.textContent = '한 번 더 누르면 지워요'
  clearArmed = setTimeout(disarmClear, 4000)
})

// 규격: 먼저 구독하고 getState. 이미 받은 seq 이하는 버린다.
function accept(s: Snapshot): void {
  if (s.seq <= lastSeq) return
  lastSeq = s.seq
  localError = ''
  trackApplied(state, s)
  render(s)
}
const ghost = window.ghost
if (!ghost) {
  ui.status.textContent = '브리지가 없습니다(연결 오류).'
} else {
  ghost.subscribe(accept)
  void ghost.getState().then(accept)
}
