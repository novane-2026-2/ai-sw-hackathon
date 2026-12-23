// 시험용 간단 화면. 4번 ui/ 를 가져오지 않는다. window.ghost(getState·subscribe·command)만 쓴다.
// 입력창 글은 textContent 로만 넣는다(HTML 로 해석하지 않음).
import type { Command, Snapshot } from '../contract'

const $ = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id)
  if (!el) throw new Error('missing #' + id)
  return el as T
}

const ui = {
  conn: $('conn'), mascot: $('mascot'), status: $('status'), draft: $('draft'), draftMeta: $('draftMeta'),
  review: $<HTMLButtonElement>('review'), analysisBox: $('analysisBox'), question: $('question'), choices: $('choices'),
  rewriteWrap: $('rewriteWrap'), rewrite: $('rewrite'), tip: $('tip'),
  apply: $<HTMLButtonElement>('apply'), copy: $<HTMLButtonElement>('copy'), keep: $<HTMLButtonElement>('keep'),
  undo: $<HTMLButtonElement>('undo'), error: $('error'), pause: $<HTMLButtonElement>('pause'), card: $('card'),
}

const MASCOT: Record<Snapshot['mascot'], string> = {
  idle: '👻', wave: '👋', reading: '👀', idea: '💡', 'thumbs-up': '👍', sparkle: '✨', sleep: '💤', fade: '🌫️',
}
const CONN: Record<Snapshot['connection'], string> = { online: '연결됨', offline: '연결 안 됨', demo: '데모(가짜 분석)' }

let state: Snapshot | null = null
let lastSeq = -1
let localError = ''

function codeLen(s: string): number {
  let n = 0
  for (const _ of s) n++
  return n
}

function statusText(s: Snapshot): string {
  if (s.settings.paused) return '일시정지 중이에요. 입력창을 읽지 않아요.'
  if (s.busy) return s.analysis === null && s.undoId === null ? '살펴보는 중…' : '입력창에 쓰는 중…'
  if (!s.draft) return 'ChatGPT 입력창에 글을 쓰면 여기에 보여요. (빈 입력창은 초안이 아니에요)'
  const a = s.analysis
  if (!a) return '분석을 누르면 살펴볼게요.'
  if (a.status === 'pass') return '좋은 초안이에요! 바꿀 게 없어요.'
  if (a.status === 'clarify') return '하나만 골라 주세요.'
  if (a.status === 'suggest') return s.draft.canApply ? '이렇게 바꾸면 어때요? Allow 를 눌러야 적용돼요.' : '이 입력창은 직접 바꿀 수 없어 복사만 할 수 있어요.'
  return '팁이 있어요.'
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
  ui.draft.textContent = d ? d.text : '(없음)'
  ui.draftMeta.textContent = d ? `· ${d.draftId} rev${d.revision} · ${codeLen(d.text)}자 · ${d.canApply ? '직접 적용 가능' : '복사만'}` : ''
  ui.review.disabled = !d || s.busy || s.settings.paused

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
  ui.tip.textContent = a?.tip ?? ''
  ui.apply.hidden = !suggest
  ui.copy.hidden = !suggest
  ui.apply.disabled = !suggest || s.busy || !d?.canApply
  ui.copy.disabled = !suggest || s.busy
  ui.keep.disabled = s.busy

  ui.undo.hidden = s.undoId === null
  ui.undo.disabled = s.busy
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
  const d = state?.draft
  if (d) void send({ type: 'review', draftId: d.draftId, revision: d.revision, choiceId: null, remote: false })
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
ui.pause.addEventListener('click', () => {
  if (state) void send({ type: 'settings', settings: { ...state.settings, paused: !state.settings.paused } })
})
ui.undo.addEventListener('click', () => {
  const u = state?.undoId
  if (u) void send({ type: 'undo', undoId: u })
})

// 규격: 먼저 구독하고 getState. 이미 받은 seq 이하는 버린다.
function accept(s: Snapshot): void {
  if (s.seq <= lastSeq) return
  lastSeq = s.seq
  localError = ''
  render(s)
}
const ghost = window.ghost
if (!ghost) {
  ui.status.textContent = '브리지가 없습니다(연결 오류).'
} else {
  ghost.subscribe(accept)
  void ghost.getState().then(accept)
}
