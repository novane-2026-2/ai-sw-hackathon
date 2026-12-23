// 초안·승인 관리(명세서 2번 블록 4항) 경우별 자동 테스트. 가짜 입력창만 쓴다.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AnalyzeRequest, Analysis } from '../src/contract'
import { MockAnalyzer, type Analyzer } from '../src/main/analyzer'
import { STABLE_MS } from '../src/main/session'
import { BODY_REWRITE, PPT, pollAndSettle, run, setup } from './helpers'

/** 응답 시점을 테스트가 정하는 분석기(늦은 응답 재현용). */
class DeferredAnalyzer implements Analyzer {
  private inner = new MockAnalyzer(0)
  pending: { req: AnalyzeRequest; resolve: () => void }[] = []
  requests: AnalyzeRequest[] = []
  analyze(req: AnalyzeRequest): Promise<Analysis> {
    this.requests.push(req)
    return new Promise((resolve) => {
      this.pending.push({ req, resolve: () => void this.inner.analyze(req).then(resolve) })
    })
  }
  release(i = 0): void {
    this.pending.splice(i, 1)[0]?.resolve()
  }
}

async function suggested(ctx: ReturnType<typeof setup>) {
  const d = (await pollAndSettle(ctx.session)).draft!
  const a = (await run(ctx.session, { type: 'review', draftId: d.draftId, revision: d.revision, choiceId: 'body', remote: false })).state.analysis!
  assert.equal(a.status, 'suggest')
  return a
}

// ---- 글이 바뀌면 이전 응답과 승인을 버린다 ----------------------------------

test('분석 중에 글이 바뀌면 늦게 온 응답을 버린다', async () => {
  const analyzer = new DeferredAnalyzer()
  const ctx = setup({ analyzer })
  const d = (await pollAndSettle(ctx.session)).draft!
  await ctx.session.command({ type: 'review', draftId: d.draftId, revision: 1, choiceId: 'body', remote: false })
  assert.equal(ctx.session.getState().busy, true)
  ctx.target.type('composer', PPT + '!')
  await ctx.session.poll()
  analyzer.release()
  await ctx.session.settle()
  const s = ctx.session.getState()
  assert.equal(s.draft?.revision, 2)
  assert.equal(s.analysis, null, '이전 revision 의 응답은 표시하지 않는다')
  assert.equal(s.busy, false)
})

test('같은 초안에서 새 요청을 시작하면 이전 승인(suggestionId)은 만료된다', async () => {
  const ctx = setup()
  const a = await suggested(ctx)
  await run(ctx.session, { type: 'review', draftId: a.draftId, revision: a.revision, choiceId: 'slides', remote: false })
  const r = await run(ctx.session, { type: 'apply', suggestionId: a.suggestionId!, draftId: a.draftId, revision: a.revision })
  assert.equal('code' in r.receipt && r.receipt.code, 'STALE')
  assert.equal(ctx.target.writes, 0)
})

test('먼저 보낸 요청의 응답이 나중에 와도 마지막 요청의 결과만 남는다', async () => {
  const analyzer = new DeferredAnalyzer()
  const ctx = setup({ analyzer })
  const d = (await pollAndSettle(ctx.session)).draft!
  await ctx.session.command({ type: 'review', draftId: d.draftId, revision: 1, choiceId: 'slides', remote: false })
  await ctx.session.command({ type: 'review', draftId: d.draftId, revision: 1, choiceId: 'body', remote: false })
  analyzer.release(1) // body 먼저 도착
  analyzer.release(0) // 그다음 늦은 slides
  await ctx.session.settle()
  const s = ctx.session.getState()
  assert.equal(s.analysis?.rewrite, BODY_REWRITE)
  assert.equal(s.analysis?.requestId, analyzer.requests[1]!.requestId)
  assert.notEqual(analyzer.requests[0]!.requestId, analyzer.requests[1]!.requestId, '요청마다 새 requestId')
})

// ---- 이중 적용 / 다른 창·탭 / 되돌리기 두 번 ---------------------------------

test('Allow 연속 클릭: 같은 제안은 한 번만 쓴다', async () => {
  const ctx = setup()
  const a = await suggested(ctx)
  const cmd = { type: 'apply' as const, suggestionId: a.suggestionId!, draftId: a.draftId, revision: a.revision }
  const [r1, r2] = await Promise.all([ctx.session.command(cmd), ctx.session.command(cmd)])
  await ctx.session.settle()
  assert.deepEqual(r1, { ok: true })
  assert.equal('code' in r2 && r2.code, 'STALE')
  const r3 = await run(ctx.session, cmd)
  assert.equal('code' in r3.receipt && r3.receipt.code, 'STALE', '적용 뒤에도 같은 제안 재적용 불가')
  assert.equal(ctx.target.writes, 1)
  assert.equal(ctx.target.textOf('composer'), BODY_REWRITE)
})

test('다른 탭·창으로 옮기면(두 번 연속 대상 아님) 초안·제안·되돌리기를 지운다', async () => {
  const ctx = setup()
  const a = await suggested(ctx)
  ctx.target.focus(null)
  await ctx.session.poll()
  assert.ok(ctx.session.getState().draft, '한 번의 깜빡임은 넘긴다')
  await ctx.session.poll()
  const s = ctx.session.getState()
  assert.equal(s.draft, null)
  assert.equal(s.analysis, null)
  assert.equal(s.undoId, null)
  ctx.target.focus('composer')
  const back = await pollAndSettle(ctx.session)
  assert.notEqual(back.draft?.draftId, a.draftId, '돌아오면 새 작성 세션')
  const r = await run(ctx.session, { type: 'apply', suggestionId: a.suggestionId!, draftId: a.draftId, revision: a.revision })
  assert.equal('code' in r.receipt && r.receipt.code, 'STALE')
  assert.equal(ctx.target.writes, 0)
})

test('다른 입력창에 포커스가 가면 새 draftId 이고 이전 제안은 그 입력창에 적용되지 않는다', async () => {
  const ctx = setup()
  const a = await suggested(ctx)
  ctx.target.focus('other')
  const s = await pollAndSettle(ctx.session)
  assert.equal(s.draft?.text, '다른 입력창 글')
  assert.notEqual(s.draft?.draftId, a.draftId)
  const r = await run(ctx.session, { type: 'apply', suggestionId: a.suggestionId!, draftId: a.draftId, revision: a.revision })
  assert.equal('code' in r.receipt && r.receipt.code, 'STALE')
  const forged = await run(ctx.session, { type: 'apply', suggestionId: a.suggestionId!, draftId: s.draft!.draftId, revision: s.draft!.revision })
  assert.equal('code' in forged.receipt && forged.receipt.code, 'STALE')
  assert.equal(ctx.target.textOf('other'), '다른 입력창 글')
  assert.equal(ctx.target.textOf('composer'), PPT)
})

test('포커스가 잠깐 다른 곳에 있어 적용이 거부되면, 돌아온 뒤 같은 제안을 다시 시도할 수 있다', async () => {
  const ctx = setup()
  const a = await suggested(ctx)
  ctx.target.focus('other')
  const r1 = await run(ctx.session, { type: 'apply', suggestionId: a.suggestionId!, draftId: a.draftId, revision: a.revision })
  assert.equal(r1.state.error?.code, 'TARGET_CHANGED')
  assert.equal(ctx.target.writes, 0)
  ctx.target.focus('composer')
  const r2 = await run(ctx.session, { type: 'apply', suggestionId: a.suggestionId!, draftId: a.draftId, revision: a.revision })
  assert.deepEqual(r2.receipt, { ok: true })
  assert.equal(ctx.target.textOf('composer'), BODY_REWRITE)
})

test('확인과 쓰기 사이에 사용자가 고치면 쓰지 않는다', async () => {
  const ctx = setup()
  const a = await suggested(ctx)
  ctx.target.beforeWrite = () => ctx.target.type('composer', PPT + ' (방금 고침)')
  const r = await run(ctx.session, { type: 'apply', suggestionId: a.suggestionId!, draftId: a.draftId, revision: a.revision })
  assert.equal(r.state.error?.code, 'STALE')
  assert.equal(ctx.target.textOf('composer'), PPT + ' (방금 고침)', '사용자 글을 덮지 않는다')
  assert.equal(r.state.undoId, null)
})

test('되돌리기는 한 번만', async () => {
  const ctx = setup()
  const a = await suggested(ctx)
  const s = (await run(ctx.session, { type: 'apply', suggestionId: a.suggestionId!, draftId: a.draftId, revision: a.revision })).state
  const undoId = s.undoId!
  const [u1, u2] = await Promise.all([
    ctx.session.command({ type: 'undo', undoId }),
    ctx.session.command({ type: 'undo', undoId }),
  ])
  await ctx.session.settle()
  assert.deepEqual(u1, { ok: true })
  assert.equal('code' in u2 && u2.code, 'STALE')
  const u3 = await run(ctx.session, { type: 'undo', undoId })
  assert.equal('code' in u3.receipt && u3.receipt.code, 'STALE')
  assert.equal(ctx.target.textOf('composer'), PPT)
  assert.equal(ctx.target.writes, 2, '적용 1 + 되돌리기 1')
})

test('적용 뒤 사용자가 고쳤으면 되돌리지 않고, 원문은 복사할 수 있게 남긴다', async () => {
  const ctx = setup()
  const a = await suggested(ctx)
  const s = (await run(ctx.session, { type: 'apply', suggestionId: a.suggestionId!, draftId: a.draftId, revision: a.revision })).state
  ctx.target.type('composer', BODY_REWRITE + ' 내가 덧붙임')
  const u = await run(ctx.session, { type: 'undo', undoId: s.undoId! })
  assert.deepEqual(u.receipt, { ok: true })
  assert.equal(u.state.error?.code, 'STALE')
  assert.equal(ctx.target.textOf('composer'), BODY_REWRITE + ' 내가 덧붙임', '사용자 글 유지')
  assert.equal(u.state.undoId, null, '다시 시도하지 않는다')
  assert.equal(ctx.session.copyRecoverable(), true)
  assert.deepEqual(ctx.copied, [PPT])
})

test('되돌릴 때 포커스가 없으면 쓰지 않고, 돌아와서 다시 시도할 수 있다', async () => {
  const ctx = setup()
  const a = await suggested(ctx)
  const s = (await run(ctx.session, { type: 'apply', suggestionId: a.suggestionId!, draftId: a.draftId, revision: a.revision })).state
  ctx.target.focus('other')
  const u1 = await run(ctx.session, { type: 'undo', undoId: s.undoId! })
  assert.equal(u1.state.error?.code, 'TARGET_CHANGED')
  assert.equal(u1.state.undoId, s.undoId)
  assert.equal(ctx.target.textOf('composer'), BODY_REWRITE)
  ctx.target.focus('composer')
  const u2 = await run(ctx.session, { type: 'undo', undoId: s.undoId! })
  assert.equal(u2.state.error, null)
  assert.equal(ctx.target.textOf('composer'), PPT)
})

test('쓴 뒤 읽은 값이 다르면 알리고 자동으로 되돌리지 않는다', async () => {
  const ctx = setup()
  const a = await suggested(ctx)
  ctx.target.mangle = (to) => to + '\n'
  const s = (await run(ctx.session, { type: 'apply', suggestionId: a.suggestionId!, draftId: a.draftId, revision: a.revision })).state
  assert.equal(s.error?.code, 'INTERNAL')
  assert.equal(ctx.target.textOf('composer'), BODY_REWRITE + '\n')
  assert.equal(ctx.target.writes, 1, '자동 되돌리기 없음')
  assert.ok(s.undoId, '사용자가 원하면 되돌릴 수는 있다')
  assert.equal(s.draft?.text, BODY_REWRITE + '\n', '초안은 실제로 읽힌 값')
})

// ---- 700ms 안정 후 자동 분석 ---------------------------------------------------

test('자동 분석: 글이 700ms 동안 그대로일 때만, revision 마다 한 번', async () => {
  const analyzer = new DeferredAnalyzer()
  const ctx = setup({ analyzer })
  await ctx.session.poll() // 초안 시작
  ctx.advance(STABLE_MS - 1)
  await ctx.session.poll()
  assert.equal(analyzer.requests.length, 0, '699ms 에는 분석하지 않는다')
  ctx.advance(1)
  await ctx.session.poll()
  assert.equal(analyzer.requests.length, 1, '700ms 에 분석')
  const req = analyzer.requests[0]!
  assert.equal(req.mode, 'auto')
  assert.equal(req.remoteAllowed, false)
  assert.equal(req.choiceId, null)
  assert.equal(req.context, '')
  analyzer.release()
  await ctx.session.settle()
  ctx.advance(5000)
  await ctx.session.poll()
  assert.equal(analyzer.requests.length, 1, '같은 revision 은 다시 분석하지 않는다')
})

test('자동 분석: 계속 타이핑하면(글이 바뀌면) 타이머가 다시 시작된다', async () => {
  const analyzer = new DeferredAnalyzer()
  const ctx = setup({ analyzer, text: '이' })
  await ctx.session.poll()
  for (const t of ['이 P', '이 PP', '이 PPT', '이 PPT 좀', PPT]) {
    ctx.advance(500)
    ctx.target.type('composer', t)
    await ctx.session.poll()
  }
  assert.equal(analyzer.requests.length, 0)
  ctx.advance(STABLE_MS)
  await ctx.session.poll()
  assert.equal(analyzer.requests.length, 1)
  assert.equal(analyzer.requests[0]!.text, PPT, '안정된 마지막 글만 분석')
})

test('자동 분석: 한글 조합 중이라고 알려지면 보류하고, 조합이 끝난 뒤 700ms 를 다시 센다', async () => {
  const analyzer = new DeferredAnalyzer()
  const ctx = setup({ analyzer })
  ctx.target.composing = true
  await ctx.session.poll()
  ctx.advance(2000)
  await ctx.session.poll()
  assert.equal(analyzer.requests.length, 0, '조합 중에는 분석하지 않는다')
  ctx.target.composing = false
  ctx.advance(STABLE_MS - 1)
  await ctx.session.poll()
  assert.equal(analyzer.requests.length, 0)
  ctx.advance(1)
  await ctx.session.poll()
  assert.equal(analyzer.requests.length, 1)
})

test('자동 분석: autoLocal 이 꺼져 있거나 일시정지면 하지 않는다', async () => {
  const analyzer = new DeferredAnalyzer()
  const ctx = setup({ analyzer })
  ctx.session.applySettings({ paused: false, showHints: true, startAtLogin: false, autoLocal: false })
  await ctx.session.poll()
  ctx.advance(5000)
  await ctx.session.poll()
  assert.equal(analyzer.requests.length, 0)
  ctx.session.applySettings({ paused: true, showHints: true, startAtLogin: false, autoLocal: true })
  ctx.advance(5000)
  await ctx.session.poll()
  assert.equal(analyzer.requests.length, 0)
  assert.equal(ctx.session.getState().draft, null, '일시정지하면 초안을 지운다')
  assert.equal(ctx.session.getState().mascot, 'sleep')
})

test('자동 분석: 적용·되돌리기로 main 이 쓴 글은 다시 자동 분석하지 않는다', async () => {
  const analyzer = new DeferredAnalyzer()
  const ctx = setup({ analyzer })
  const d = (await pollAndSettle(ctx.session)).draft!
  await ctx.session.command({ type: 'review', draftId: d.draftId, revision: 1, choiceId: 'body', remote: false })
  analyzer.release()
  await ctx.session.settle()
  const a = ctx.session.getState().analysis!
  await run(ctx.session, { type: 'apply', suggestionId: a.suggestionId!, draftId: a.draftId, revision: a.revision })
  ctx.advance(5000)
  await ctx.session.poll()
  assert.equal(analyzer.requests.length, 1)
  ctx.target.type('composer', BODY_REWRITE + ' 추가')
  await ctx.session.poll()
  ctx.advance(STABLE_MS)
  await ctx.session.poll()
  assert.equal(analyzer.requests.length, 2, '사용자가 고친 글은 다시 분석한다')
})

// ---- 빈 입력창 안내 문구 -------------------------------------------------------

test('안내 문구만 보이는 빈 입력창은 초안이 아니고 자동 분석도 하지 않는다', async () => {
  const analyzer = new DeferredAnalyzer()
  const ctx = setup({ analyzer, text: '' })
  await ctx.session.poll()
  ctx.advance(5000)
  await ctx.session.poll()
  assert.equal(ctx.session.getState().draft, null)
  assert.equal(analyzer.requests.length, 0)
})

test('보낸 뒤 입력창이 비면(안내 문구) 작성 세션을 끝내고 다음 글은 새 draftId', async () => {
  const ctx = setup()
  const first = (await pollAndSettle(ctx.session)).draft!
  ctx.target.type('composer', '')
  assert.equal((await pollAndSettle(ctx.session)).draft, null)
  ctx.target.type('composer', '새 질문')
  const next = (await pollAndSettle(ctx.session)).draft!
  assert.notEqual(next.draftId, first.draftId)
  assert.equal(next.revision, 1)
})

test('공백·폭 없는 문자만 있는 글도 초안이 아니다', async () => {
  const ctx = setup({ text: ' \u200B\n\u00A0 ' })
  assert.equal((await pollAndSettle(ctx.session)).draft, null)
})

test('적용 결과를 알 수 없으면(도우미 응답 없음) 같은 제안을 다시 쓰지 않는다', async () => {
  const ctx = setup()
  const a = await suggested(ctx)
  ctx.target.available = false
  const r1 = await run(ctx.session, { type: 'apply', suggestionId: a.suggestionId!, draftId: a.draftId, revision: a.revision })
  assert.equal(r1.state.error?.code, 'UNAVAILABLE')
  ctx.target.available = true
  const r2 = await run(ctx.session, { type: 'apply', suggestionId: a.suggestionId!, draftId: a.draftId, revision: a.revision })
  assert.equal('code' in r2.receipt && r2.receipt.code, 'STALE')
  assert.equal(ctx.target.writes, 0)
})
