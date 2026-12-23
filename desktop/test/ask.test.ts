// 활용법·모델 추천 질문(ask): 별도 수동 초안으로 답하고 원래 제안으로 돌아올 수 있다. 입력창은 바꾸지 않는다.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AnalyzeRequest } from '../src/contract'
import { AnalyzeError, MockAnalyzer } from '../src/main/analyzer'
import { codePoints } from '../src/main/validate'
import { MODEL_QUESTION, modelQuestion } from '../src/modelQuestion'
import { BODY_REWRITE, PPT, pollAndSettle, run, setup } from './helpers'

function recording() {
  const mock = new MockAnalyzer(0)
  const seen: AnalyzeRequest[] = []
  return { seen, analyzer: { analyze: (q: AnalyzeRequest, s?: AbortSignal) => { seen.push(q); return mock.analyze(q, s) } } }
}

async function withSuggestion() {
  const rec = recording()
  const ctx = setup({ analyzer: rec.analyzer })
  const d = (await pollAndSettle(ctx.session)).draft!
  const s = (await run(ctx.session, { type: 'review', draftId: d.draftId, revision: 1, choiceId: 'body', remote: false })).state
  return { ...ctx, seen: rec.seen, draft: d, suggestion: s.analysis! }
}

test('모델 추천을 보고 돌아오면 같은 제안을 그대로 적용할 수 있다', async () => {
  const { session, target, seen, draft, suggestion } = await withSuggestion()
  const { receipt, state } = await run(session, { type: 'ask', text: modelQuestion(PPT), remote: false })
  assert.deepEqual(receipt, { ok: true })
  const q = seen.at(-1)!
  assert.deepEqual([q.mode, q.source, q.remoteAllowed, q.context, q.choiceId, q.platform], ['ask', 'manual', false, '', null, 'chatgpt'])
  assert.notEqual(q.draftId, draft.draftId)
  assert.deepEqual([state.draft?.source, state.draft?.canApply, state.draft?.draftId], ['manual', false, q.draftId])
  assert.deepEqual([state.analysis?.status, state.analysis?.skill, state.analysis?.draftId], ['tip', 'model', q.draftId])
  assert.equal(target.writes, 0)

  // 답을 보는 동안 입력창을 계속 읽어도 답은 그대로다.
  assert.equal((await pollAndSettle(session)).draft?.source, 'manual')

  const back = await run(session, { type: 'keep', draftId: q.draftId, revision: 1 })
  assert.equal(back.state.draft?.draftId, draft.draftId)
  assert.equal(back.state.analysis?.suggestionId, suggestion.suggestionId)
  assert.equal(back.state.stats.kept, 0, '돌아가기는 원문 유지로 세지 않는다')
  await run(session, { type: 'apply', suggestionId: suggestion.suggestionId!, draftId: draft.draftId, revision: 1 })
  assert.equal(target.textOf('composer'), BODY_REWRITE)
})

test('자동으로 묻지 않고, 글을 고치면 답을 닫고 새 초안을 보여 준다', async () => {
  const { session, target, seen, advance } = await withSuggestion()
  await run(session, { type: 'ask', text: modelQuestion(PPT), remote: false })
  target.type('composer', '다른 글이에요')
  const s = await pollAndSettle(session)
  assert.deepEqual([s.draft?.source, s.draft?.text, s.analysis], ['accessibility', '다른 글이에요', null])
  advance(700)
  await pollAndSettle(session)
  advance(5000)
  await pollAndSettle(session)
  assert.equal(seen.filter((q) => q.mode === 'ask').length, 1)
})

test('원격·빈 질문·너무 긴 질문·연결 없음은 거부하고 원래 화면을 둔다', async () => {
  const { session, seen, suggestion } = await withSuggestion()
  const n = seen.length
  for (const cmd of [{ text: '질문', remote: true }, { text: ' \n', remote: false }, { text: 'ㄱ'.repeat(16_001), remote: false }]) {
    const { receipt } = await run(session, { type: 'ask', ...cmd })
    assert.equal('code' in receipt && receipt.code, 'BAD_REQUEST')
  }
  session.setAnalyzer(null)
  const off = await run(session, { type: 'ask', text: '질문', remote: false })
  assert.equal('code' in off.receipt && off.receipt.code, 'UNAVAILABLE')
  assert.equal(seen.length, n)
  assert.equal(off.state.analysis?.suggestionId, suggestion.suggestionId)
})

test('질문이 실패하면 이유를 보여 주고 원래 제안으로 돌아온다', async () => {
  const mock = new MockAnalyzer(0)
  const { session } = setup({ analyzer: { analyze: async (q) => {
    if (q.mode === 'ask') throw new AnalyzeError({ code: 'TIMEOUT', message: '늦음', retryable: true })
    return mock.analyze(q)
  } } })
  const d = (await pollAndSettle(session)).draft!
  await run(session, { type: 'review', draftId: d.draftId, revision: 1, choiceId: 'body', remote: false })
  const { state } = await run(session, { type: 'ask', text: '질문', remote: false })
  assert.deepEqual([state.error?.code, state.draft?.draftId, state.analysis?.status, state.busy], ['TIMEOUT', d.draftId, 'suggest', false])
})

test('답을 기다리다 돌아가면 요청을 취소하고 늦은 답을 버린다', async () => {
  const { session } = setup({ analyzer: new MockAnalyzer(50) })
  const d = (await pollAndSettle(session)).draft!
  await session.command({ type: 'ask', text: '모델?', remote: false })
  const q = session.getState()
  assert.equal(q.busy, true)
  const { state } = await run(session, { type: 'keep', draftId: q.draft!.draftId, revision: 1 })
  assert.deepEqual([state.draft?.draftId, state.analysis, state.error, state.busy], [d.draftId, null, null, false])
})

test('질문 문장은 초안 뒤에 붙고 16,000자를 넘지 않는다', () => {
  assert.equal(modelQuestion('이 코드 고쳐줘'), `이 코드 고쳐줘\n\n${MODEL_QUESTION}`)
  const long = modelQuestion('👻'.repeat(16_000))
  assert.ok(codePoints(long) <= 16_000 && long.endsWith(MODEL_QUESTION))
})
