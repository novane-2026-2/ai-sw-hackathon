// 앱을 오갈 때 이전 앱의 제안이 다른 앱에 적용되지 않는지 확인한다.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { MockAnalyzer } from '../src/main/analyzer'
import type { PlaceId } from '../src/main/target'
import { BODY_REWRITE, PPT, pollAndSettle, run, setup } from './helpers'

/** 두 앱에 똑같은 글이 있어도 섞이지 않아야 한다. */
async function suggestIn(from: PlaceId, to: PlaceId, delayMs = 0) {
  const ctx = setup({ analyzer: new MockAnalyzer(delayMs) })
  for (const place of [from, to]) ctx.target.addField({ id: place, text: PPT, canApply: true, place })
  ctx.target.focus(from)
  const d = (await pollAndSettle(ctx.session)).draft!
  const { state } = await run(ctx.session, { type: 'review', draftId: d.draftId, revision: d.revision, choiceId: 'body', remote: false })
  const a = state.analysis!
  assert.equal(a.status, 'suggest')
  return { ...ctx, ref: { suggestionId: a.suggestionId!, draftId: a.draftId, revision: a.revision } }
}

const PAIRS: [PlaceId, PlaceId][] = [
  ['claude-app', 'chatgpt-app'], ['claude-web', 'chatgpt-web'], ['claude-app', 'chatgpt-web'], ['chatgpt-app', 'claude-app'],
  ['chatgpt-web', 'claude-web'], ['claude-web', 'claude-app'], ['chatgpt-web', 'chatgpt-app'],
]

for (const [from, to] of PAIRS) {
  test(`${from} 에서 만든 제안은 ${to} 로 옮긴 뒤 적용·복사되지 않는다`, async () => {
    const { session, target, copied, ref } = await suggestIn(from, to)
    target.focus(to)
    const s = await pollAndSettle(session)
    assert.notEqual(s.draft?.draftId, ref.draftId)
    assert.equal(s.analysis, null)
    // 예전 제안 그대로, 그리고 새 앱의 초안 번호로 바꿔치기해도 거부한다.
    for (const r of [ref, { ...ref, draftId: s.draft!.draftId, revision: s.draft!.revision }]) {
      for (const type of ['apply', 'copy'] as const) {
        const { receipt } = await run(session, { type, ...r })
        assert.equal('code' in receipt && receipt.code, 'STALE')
      }
    }
    assert.deepEqual([target.textOf(from), target.textOf(to), target.writes, copied.length], [PPT, PPT, 0, 0])
  })

  test(`${from} 의 제안: ${to} 로 옮긴 것을 아직 읽기 전에 Allow 를 눌러도 쓰지 않는다`, async () => {
    const { session, target, ref } = await suggestIn(from, to)
    target.focus(to)
    const { state } = await run(session, { type: 'apply', ...ref })
    assert.equal(state.error?.code, 'TARGET_CHANGED')
    assert.equal(state.undoId, null)
    assert.deepEqual([target.textOf(from), target.textOf(to), target.writes], [PPT, PPT, 0])
  })
}

test('Claude 에 적용한 뒤 ChatGPT 로 옮기면 되돌리기가 ChatGPT 를 바꾸지 않는다', async () => {
  const { session, target, ref } = await suggestIn('claude-app', 'chatgpt-app')
  const undoId = (await run(session, { type: 'apply', ...ref })).state.undoId!
  assert.equal(target.textOf('claude-app'), BODY_REWRITE)
  target.focus('chatgpt-app')
  const early = await run(session, { type: 'undo', undoId })
  assert.equal(early.state.error?.code, 'TARGET_CHANGED')
  assert.equal((await pollAndSettle(session)).undoId, null)
  const late = await run(session, { type: 'undo', undoId })
  assert.equal('code' in late.receipt && late.receipt.code, 'STALE')
  assert.deepEqual([target.textOf('claude-app'), target.textOf('chatgpt-app')], [BODY_REWRITE, PPT])
})

test('Claude 의 늦은 분석 결과는 ChatGPT 초안에 붙지 않고, 돌아와도 예전 제안은 되살아나지 않는다', async () => {
  const { session, target, ref } = await suggestIn('claude-app', 'chatgpt-app', 30)
  await session.command({ type: 'review', draftId: ref.draftId, revision: ref.revision, choiceId: 'body', remote: false })
  target.focus('chatgpt-app')
  const s = await pollAndSettle(session)
  assert.deepEqual([s.draft?.platform, s.analysis, s.busy, session.place()], ['chatgpt', null, false, 'ChatGPT 앱'])
  target.focus('claude-app')
  assert.equal((await pollAndSettle(session)).analysis, null)
  const { receipt } = await run(session, { type: 'apply', ...ref })
  assert.equal('code' in receipt && receipt.code, 'STALE')
  assert.equal(target.writes, 0)
})

test('적용 위치 이름은 지금 입력창을 따라간다', async () => {
  const { session, target } = await suggestIn('claude-app', 'chatgpt-web')
  assert.equal(session.place(), 'Claude 앱')
  target.focus('chatgpt-web')
  await pollAndSettle(session)
  assert.equal(session.place(), 'ChatGPT')
  target.focus(null)
  await pollAndSettle(session)
  await pollAndSettle(session)
  assert.equal(session.place(), null)
})
