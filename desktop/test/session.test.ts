import assert from 'node:assert/strict'
import { test } from 'node:test'
import { BODY_REWRITE, PPT, pollAndSettle, run, setup } from './helpers'

test('초안 읽기 → 가짜 분석(clarify) → body 선택(suggest) → 적용 → 되돌리기', async () => {
  const { target, session } = setup()
  let s = await pollAndSettle(session)
  assert.ok(s.draft)
  assert.equal(s.draft.text, PPT)
  assert.equal(s.draft.revision, 1)
  assert.equal(s.draft.canApply, true)

  const d = s.draft
  s = (await run(session, { type: 'review', draftId: d.draftId, revision: 1, choiceId: null, remote: false })).state
  assert.equal(s.analysis?.status, 'clarify')
  assert.equal(s.analysis?.question, 'PPT에서 뭘 줄일까?')
  assert.deepEqual(s.analysis?.choices.map((c) => c.id), ['slides', 'body', 'time'])
  assert.equal(target.textOf('composer'), PPT, '분석만으로는 입력창이 바뀌지 않는다')

  s = (await run(session, { type: 'review', draftId: d.draftId, revision: 1, choiceId: 'body', remote: false })).state
  assert.equal(s.analysis?.status, 'suggest')
  assert.equal(s.analysis?.skill, 'preserve')
  assert.equal(s.analysis?.rewrite, BODY_REWRITE)
  assert.equal(target.textOf('composer'), PPT, '승인 전에는 원문 유지')

  const a = s.analysis!
  const applied = await run(session, { type: 'apply', suggestionId: a.suggestionId!, draftId: a.draftId, revision: a.revision })
  assert.deepEqual(applied.receipt, { ok: true })
  assert.equal(target.textOf('composer'), BODY_REWRITE)
  assert.equal(applied.state.draft?.text, BODY_REWRITE)
  assert.equal(applied.state.draft?.revision, 2)
  assert.equal(applied.state.analysis, null)
  assert.ok(applied.state.undoId)
  assert.equal(applied.state.stats.applied, 1)

  const undone = await run(session, { type: 'undo', undoId: applied.state.undoId! })
  assert.deepEqual(undone.receipt, { ok: true })
  assert.equal(target.textOf('composer'), PPT)
  assert.equal(undone.state.undoId, null)
  assert.equal(undone.state.stats.undone, 1)
})

test('적용할 글은 main 이 저장한 제안뿐이다(renderer 가 준 suggestionId 가 다르면 거부)', async () => {
  const { target, session } = setup()
  const s = await pollAndSettle(session)
  const d = s.draft!
  await run(session, { type: 'review', draftId: d.draftId, revision: 1, choiceId: 'body', remote: false })
  const r = await run(session, { type: 'apply', suggestionId: 'sug-made-up', draftId: d.draftId, revision: 1 })
  assert.equal('code' in r.receipt && r.receipt.code, 'STALE')
  assert.equal(target.textOf('composer'), PPT)
  assert.equal(target.writes, 0)
})

test('원문이 바뀌면 이전 제안을 적용하지 않는다', async () => {
  const { target, session } = setup()
  const s = await pollAndSettle(session)
  const d = s.draft!
  const a = (await run(session, { type: 'review', draftId: d.draftId, revision: 1, choiceId: 'body', remote: false })).state.analysis!
  target.type('composer', PPT + ' 그리고 표지도')
  const s2 = await pollAndSettle(session)
  assert.equal(s2.draft?.revision, 2)
  assert.equal(s2.analysis, null, '글이 바뀌면 이전 응답을 버린다')
  const r = await run(session, { type: 'apply', suggestionId: a.suggestionId!, draftId: a.draftId, revision: a.revision })
  assert.equal('code' in r.receipt && r.receipt.code, 'STALE')
  assert.equal(target.writes, 0)
})

test('대상(포커스)이 바뀌면 적용하지 않는다', async () => {
  const { target, session } = setup()
  const d = (await pollAndSettle(session)).draft!
  const a = (await run(session, { type: 'review', draftId: d.draftId, revision: 1, choiceId: 'body', remote: false })).state.analysis!
  target.focus('other') // 사용자가 다른 입력창으로 옮김(아직 폴링 전)
  const r = await run(session, { type: 'apply', suggestionId: a.suggestionId!, draftId: a.draftId, revision: a.revision })
  assert.deepEqual(r.receipt, { ok: true }, '명령은 받지만')
  assert.equal(r.state.error?.code, 'TARGET_CHANGED', '도우미 재확인에서 거부된다')
  assert.equal(target.textOf('composer'), PPT)
  assert.equal(target.textOf('other'), '다른 입력창 글')
})

test('직접 쓸 수 없으면 적용 대신 복사만 제공한다', async () => {
  const { target, session, copied } = setup({ canApply: false })
  const d = (await pollAndSettle(session)).draft!
  assert.equal(d.canApply, false)
  const a = (await run(session, { type: 'review', draftId: d.draftId, revision: 1, choiceId: 'body', remote: false })).state.analysis!
  const r = await run(session, { type: 'apply', suggestionId: a.suggestionId!, draftId: a.draftId, revision: a.revision })
  assert.equal('code' in r.receipt && r.receipt.code, 'COPY_ONLY')
  assert.equal(target.writes, 0)
  const c = await run(session, { type: 'copy', suggestionId: a.suggestionId!, draftId: a.draftId, revision: a.revision })
  assert.deepEqual(c.receipt, { ok: true })
  assert.deepEqual(copied, [BODY_REWRITE])
  assert.equal(target.textOf('composer'), PPT, '복사는 입력창에 붙여 넣지 않는다')
})

test('쓰기 시점에 복사 전용으로 바뀌어도 새 검토 없이 정확히 그 제안을 복사할 수 있다', async () => {
  const { target, session, copied } = setup()
  const { draftId, revision } = (await pollAndSettle(session)).draft!
  const a = (await run(session, { type: 'review', draftId, revision, choiceId: 'body', remote: false })).state.analysis!
  const ref = { draftId, revision, suggestionId: a.suggestionId! }
  target.addField({ id: 'composer', text: PPT, canApply: false })
  const rejected = (await run(session, { type: 'apply', ...ref })).state
  assert.equal(rejected.error?.code, 'COPY_ONLY')
  assert.equal(rejected.draft?.canApply, false)
  assert.deepEqual(rejected.analysis, a)
  target.addField({ id: 'composer', text: PPT, canApply: true })
  assert.equal((await pollAndSettle(session)).draft?.canApply, false)
  const second = await session.command({ type: 'apply', ...ref })
  assert.ok('code' in second && second.code === 'COPY_ONLY')
  assert.equal(target.writes, 0)
  assert.deepEqual(copied, [])
  const recovered = await run(session, { type: 'copy', ...ref })
  assert.deepEqual(recovered.receipt, { ok: true })
  assert.equal(recovered.state.error, null)
  assert.deepEqual(copied, [BODY_REWRITE])
  target.type('composer', PPT + ' 다른 내용')
  assert.equal((await pollAndSettle(session)).draft?.canApply, true)
  const stale = await session.command({ type: 'copy', ...ref })
  assert.ok('code' in stale && stale.code === 'STALE')
  assert.deepEqual(copied, [BODY_REWRITE])
})

test('빈 입력창의 안내 문구 "무엇이든 요청하세요"는 초안이 아니다', async () => {
  const { target, session } = setup({ text: '' })
  const s = await pollAndSettle(session)
  assert.equal(s.draft, null)
  // 도우미가 안내 문구를 그대로 사용자 글처럼 넘겨도(2차 방어) 초안으로 보지 않는다.
  const raw = setup({ text: '무엇이든 요청하세요', placeholder: '다른 안내' })
  assert.equal((await pollAndSettle(raw.session)).draft, null)
  target.type('composer', '안녕')
  assert.equal((await pollAndSettle(session)).draft?.text, '안녕')
})

test('원격 분석 요청은 이번 단계에서 거부한다', async () => {
  const { session } = setup()
  const d = (await pollAndSettle(session)).draft!
  const r = await run(session, { type: 'review', draftId: d.draftId, revision: 1, choiceId: null, remote: true })
  assert.equal('code' in r.receipt && r.receipt.code, 'BAD_REQUEST')
})

test('분석기가 없으면(서버 미연결) 몰래 데모로 바꾸지 않고 UNAVAILABLE', async () => {
  const { session } = setup({ analyzer: null })
  const d = (await pollAndSettle(session)).draft!
  const r = await run(session, { type: 'review', draftId: d.draftId, revision: 1, choiceId: null, remote: false })
  assert.equal('code' in r.receipt && r.receipt.code, 'UNAVAILABLE')
  assert.equal(r.state.analysis, null)
})

test('구독은 seq 가 증가하는 전체 스냅샷을 받는다', async () => {
  const { session } = setup()
  const seen: number[] = []
  const off = session.subscribe((s) => seen.push(s.seq))
  await pollAndSettle(session)
  off()
  await pollAndSettle(session)
  assert.ok(seen.length >= 1)
  for (let i = 1; i < seen.length; i++) assert.ok(seen[i]! > seen[i - 1]!)
})
