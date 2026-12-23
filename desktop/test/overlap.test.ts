// 적용·되돌리기가 끝나기 전에 일시정지, 첨부 변경, 읽기가 겹치는 경우. 가짜 입력창만 쓴다.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AnalyzeRequest } from '../src/contract'
import { MockAnalyzer } from '../src/main/analyzer'
import { STABLE_MS } from '../src/main/session'
import { BODY_REWRITE, PPT, pollAndSettle, run, setup } from './helpers'

const one = { image: 1, pdf: 0, other: 0 }
const none = { image: 0, pdf: 0, other: 0 }

/** 입력창에는 바로 쓰이지만 응답은 release 를 부를 때 온다. */
function hold<K extends 'write' | 'undo' | 'capture'>(target: ReturnType<typeof setup>['target'], op: K) {
  const real = target[op].bind(target) as (...a: unknown[]) => Promise<unknown>
  let release = () => {}
  const gate = new Promise<void>((r) => { release = r })
  ;(target as unknown as Record<string, unknown>)[op] = async (...a: unknown[]) => {
    ;(target as unknown as Record<string, unknown>)[op] = real
    const r = await real(...a)
    await gate
    return r
  }
  return () => release()
}

async function suggested(analyzer = new MockAnalyzer(0)) {
  const ctx = setup({ analyzer })
  ctx.target.attach('composer', none)
  const d = (await pollAndSettle(ctx.session)).draft!
  const a = (await run(ctx.session, { type: 'review', draftId: d.draftId, revision: 1, choiceId: 'body', remote: false })).state.analysis!
  return { ...ctx, apply: { type: 'apply' as const, suggestionId: a.suggestionId!, draftId: d.draftId, revision: 1 } }
}
const pause = (s: Awaited<ReturnType<typeof suggested>>['session'], paused: boolean) => s.applySettings({ ...s.getState().settings, paused })

test('적용 중에 일시정지하면 되돌리기를 남기지 않고 원문은 복사할 수 있다', async () => {
  const { target, session, apply, copied } = await suggested()
  const release = hold(target, 'write')
  await session.command(apply)
  pause(session, true)
  release()
  await session.settle()
  assert.equal(target.textOf('composer'), BODY_REWRITE)
  assert.deepEqual([session.getState().draft, session.getState().undoId, session.getState().busy], [null, null, false])
  pause(session, false)
  assert.equal((await pollAndSettle(session)).undoId, null)
  assert.equal(session.copyRecoverable(), true)
  assert.deepEqual(copied, [PPT])
})

test('되돌리는 중에 일시정지하면 실패한 되돌리기가 되살아나지 않는다', async () => {
  const { target, session, apply } = await suggested()
  const undoId = (await run(session, apply)).state.undoId!
  target.focus('other')
  const release = hold(target, 'undo')
  await session.command({ type: 'undo', undoId })
  pause(session, true)
  release()
  await session.settle()
  assert.equal(session.getState().undoId, null)
  assert.equal(session.hasRecoverable(), true)
})

test('적용하는 동안 첨부가 바뀌어도 적용은 한 번이고, 다음 읽기에서 반영되며 되돌릴 수 있다', async () => {
  const seen: AnalyzeRequest[] = []
  const analyzer = new (class extends MockAnalyzer { override async analyze(r: AnalyzeRequest, s?: AbortSignal) { seen.push(r); return super.analyze(r, s) } })(0)
  const { target, session, apply, advance } = await suggested(analyzer)
  const release = hold(target, 'write')
  await session.command(apply)
  target.attach('composer', one)
  await session.poll() // 쓰는 동안에는 읽지 않는다
  assert.equal(session.getState().draft!.revision, 1)
  release()
  await session.settle()
  const undoId = session.getState().undoId!
  const after = await pollAndSettle(session)
  assert.deepEqual([after.draft!.revision, after.undoId, target.writes], [3, undoId, 1])
  advance(STABLE_MS)
  await pollAndSettle(session)
  assert.equal(seen.at(-1)!.context, 'ghost-attachment:image=1,pdf=0')
  target.attach('composer', none)
  await run(session, { type: 'undo', undoId })
  assert.equal(target.textOf('composer'), PPT)
  assert.equal((await pollAndSettle(session)).draft!.text, PPT)
})

test('첨부가 바뀐 것을 읽은 뒤에는 예전 Allow 를 쓰지 않는다', async () => {
  const { target, session, apply } = await suggested()
  target.attach('composer', one)
  await session.poll()
  const { receipt } = await run(session, apply)
  assert.equal('code' in receipt && receipt.code, 'STALE')
  assert.equal(target.writes, 0)
})

test('적용 직전에 시작한 읽기가 쓰는 중에 끝나면 옛 글로 되돌아간 것처럼 보이지 않는다', async () => {
  const { target, session, apply } = await suggested()
  const releaseRead = hold(target, 'capture')
  const reading = session.poll()
  const releaseWrite = hold(target, 'write')
  await session.command(apply)
  releaseRead()
  await reading
  releaseWrite()
  await session.settle()
  const s = await pollAndSettle(session)
  assert.deepEqual([s.draft!.text, s.draft!.revision], [BODY_REWRITE, 2])
})

test('적용 직전에 시작한 읽기가 적용이 끝난 뒤에 와도 옛 글을 받아들이지 않는다', async () => {
  const { target, session, apply } = await suggested()
  const releaseRead = hold(target, 'capture')
  const reading = session.poll()
  await run(session, apply)
  releaseRead()
  await reading
  const s = session.getState()
  assert.deepEqual([s.draft!.text, s.draft!.revision], [BODY_REWRITE, 2])
})

test('적용 결과를 모르면 원문을 남기고, 나중에 바뀐 글을 직접 고친 것으로 세지 않는다', async () => {
  const { target, session, apply, advance } = await suggested()
  target.write = async () => ({ ok: false, code: 'UNAVAILABLE', message: '시간 초과' })
  const { state } = await run(session, apply)
  assert.equal(state.error?.code, 'UNAVAILABLE')
  assert.equal(session.hasRecoverable(), true)
  target.type('composer', '대학 신입생에게 보낼 동아리 환영 문자를 존댓말로 두 문장 써줘.')
  await pollAndSettle(session)
  advance(STABLE_MS)
  const s = await pollAndSettle(session)
  assert.equal(s.analysis?.status, 'pass')
  assert.equal(s.stats.independent, 0)
})

test('되돌리기 결과를 모르면 글이 바뀌었다고 말하지 않고, 성공한 뒤에는 남은 원문이 없다', async () => {
  const { target, session, apply } = await suggested()
  const undoId = (await run(session, apply)).state.undoId!
  target.focus('other')
  await run(session, { type: 'undo', undoId })
  assert.equal(session.hasRecoverable(), true)
  target.focus('composer')
  await run(session, { type: 'undo', undoId })
  assert.equal(session.hasRecoverable(), false)

  const b = await suggested()
  const id = (await run(b.session, b.apply)).state.undoId!
  b.target.undo = async () => ({ ok: false, code: 'UNAVAILABLE', message: '시간 초과' })
  const s = (await run(b.session, { type: 'undo', undoId: id })).state
  assert.equal(s.error?.code, 'UNAVAILABLE')
  assert.equal(b.session.hasRecoverable(), true)
})
