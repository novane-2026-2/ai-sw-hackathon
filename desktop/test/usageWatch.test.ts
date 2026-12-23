// 새 초안마다 토큰을 한 번 읽는 예약과, 그 읽기가 글 읽기·Allow 를 막지 않는지 확인한다. 실제 앱은 읽지 않는다.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import nodePath from 'node:path'
import { test } from 'node:test'
import { asciiJson, HelperClient, resolveHelperPath } from '../src/main/helperClient'
import type { PlaceId } from '../src/main/target'
import { HelperUsageReader, USAGE_GAP_MS, UsageWatch, type Usage, type UsageDraft, type UsageRead } from '../src/main/usageWatch'
import { BODY_REWRITE, PPT, pollAndSettle, run, setup } from './helpers'

const desktopRoot = nodePath.resolve(__dirname, '..', '..', '..')
const exe = process.platform === 'win32' ? resolveHelperPath(desktopRoot) : null
const skip = exe === null ? 'GhostUia.exe 없음(npm run build 필요)' : false
const LATEST: UsageRead = { state: 'latest', used: 323_400, max: 1_000_000, messages: 150_800, conversation: 1 }
const none = { used: null, max: null, messages: null }
const draft = (draftId: string, over: Partial<UsageDraft> = {}): UsageDraft => ({ draftId, place: 'claude-app', command: false, ...over })

/** 시계와 응답 시점을 테스트가 정한다. */
function rig() {
  let clock = 0
  let timers: { at: number; fn: () => void }[] = []
  const answers: ((r: UsageRead | null) => void)[] = []
  const seen: (Usage | null)[] = []
  const state = { busy: false, disposed: 0, reads: [] as number[] }
  const watch = new UsageWatch({
    reader: {
      read: () => { state.reads.push(clock); return new Promise((done) => answers.push(done)) },
      dispose: () => { state.disposed++ },
    },
    onChange: (u) => seen.push(u), busy: () => state.busy, now: () => clock,
    setTimer: (fn, ms) => { const t = { at: clock + ms, fn }; timers.push(t); return t },
    clearTimer: (t) => { timers = timers.filter((x) => x !== t) },
  })
  const flush = async () => { for (let i = 0; i < 10; i++) await Promise.resolve() }
  const advance = async (ms: number) => {
    const end = clock + ms
    for (;;) {
      await flush()
      const next = timers.filter((t) => t.at <= end).sort((a, b) => a.at - b.at)[0]
      if (!next) break
      timers = timers.filter((t) => t !== next)
      clock = Math.max(clock, next.at)
      next.fn()
    }
    clock = end
    await flush()
  }
  const answer = async (r: UsageRead | null) => { answers.shift()!(r); await advance(500) }
  return { watch, seen, state, advance, answer }
}

test('새 초안에서 한 번 읽고, 같은 초안에서는 상태가 몇 번 바뀌어도 다시 읽지 않는다', async () => {
  const r = rig()
  r.watch.update(draft('a'), true)
  assert.equal(r.watch.current()?.state, 'pending', '상태보다 먼저 읽는 중을 알린다')
  await r.advance(0)
  await r.answer(LATEST)
  assert.deepEqual(r.watch.current(), { ...LATEST, draftId: 'a' })
  for (let i = 0; i < 400; i++) { r.watch.update(draft('a'), true); await r.advance(250) }
  assert.equal(r.state.reads.length, 1)
})

test('30초에 한 번까지만 읽고, 그사이 시작한 초안은 남아 있으면 차례가 됐을 때 읽는다', async () => {
  const r = rig()
  r.watch.update(draft('a'), true)
  await r.advance(0)
  await r.answer(LATEST)
  for (let i = 0; i < 20; i++) { r.watch.update(null, true); r.watch.update(draft('b' + i), true); await r.advance(1000) }
  assert.deepEqual([r.state.reads, r.watch.current()?.state], [[0], 'pending'])
  await r.advance(USAGE_GAP_MS)
  assert.deepEqual(r.state.reads, [0, USAGE_GAP_MS])
})

test('모름·못 찾음·오래된 값을 그대로 알리고, 읽기 실패는 모름이다', async () => {
  for (const [reply, expected] of [
    [{ state: 'unknown', ...none, conversation: 1 }, 'unknown'], [{ state: 'notfound', ...none, conversation: 1 }, 'notfound'],
    [{ ...LATEST, state: 'earlier' }, 'earlier'], [null, 'unknown'],
  ] as const) {
    const r = rig()
    r.watch.update(draft('a'), true)
    await r.advance(0)
    await r.answer(reply)
    assert.equal(r.watch.current()?.state, expected)
    await r.advance(USAGE_GAP_MS * 3)
    assert.equal(r.state.reads.length, 1, '실패해도 같은 초안에서 되풀이하지 않는다')
  }
  const thrown: (Usage | null)[] = []
  const w = new UsageWatch({ reader: { read: () => Promise.reject(new Error('x')), dispose() {} }, onChange: (u) => thrown.push(u), setTimer: (fn) => { fn(); return null } })
  w.update(draft('a'), true)
  await new Promise((d) => setImmediate(d))
  assert.equal(thrown.at(-1)?.state, 'unknown')
})

test('Claude 앱이 아니거나, 유령이 먼저 권하지 않는 때이거나, 명령을 쓰는 중이면 읽지 않는다', async () => {
  const r = rig()
  for (const place of ['claude-web', 'chatgpt-app', 'chatgpt-web'] as PlaceId[]) { r.watch.update(draft(place, { place }), true); await r.advance(60_000) }
  r.watch.update(draft('off'), false)
  await r.advance(60_000)
  assert.deepEqual([r.state.reads, r.seen], [[], []])
  r.watch.update(draft('cmd', { command: true }), true)
  await r.advance(60_000)
  assert.equal(r.state.reads.length, 0)
  r.watch.update(draft('next'), true) // /context 를 보낸 뒤의 첫 글은 기다리지 않는다
  await r.advance(0)
  assert.equal(r.state.reads.length, 1)
})

test('늦은 응답과 대상 전환: 그 초안이 끝난 뒤 온 값은 다른 초안에 붙지 않는다', async () => {
  const r = rig()
  r.watch.update(draft('a'), true)
  await r.advance(0)
  r.watch.update(null, true)
  r.watch.update(draft('gpt', { place: 'chatgpt-app' }), true)
  assert.equal(r.watch.current(), null)
  await r.answer(LATEST)
  assert.equal(r.watch.current(), null)
  r.watch.update(draft('b'), true)
  assert.equal(r.watch.current()?.draftId, 'b')
  assert.ok(!r.seen.some((u) => u?.state === 'latest'))

  // 읽은 직후, 초안 읽기가 전환을 알아차리기 전의 짧은 틈.
  const s = rig()
  s.watch.update(draft('a'), true)
  await s.advance(0)
  const settling = s.answer(LATEST)
  s.watch.update(draft('b'), true)
  await settling
  assert.deepEqual([s.watch.current()?.draftId, s.watch.current()?.state], ['b', 'pending'])
})

test('적용·되돌리기 중에는 읽기를 시작하지 않고 끝난 뒤에 읽는다', async () => {
  const r = rig()
  r.state.busy = true
  r.watch.update(draft('a'), true)
  await r.advance(3000)
  assert.equal(r.state.reads.length, 0)
  r.state.busy = false
  await r.advance(500)
  assert.equal(r.state.reads.length, 1)
})

test('앱 종료: 예약과 도우미를 정리하고, 그 뒤에 온 응답은 알리지 않는다', async () => {
  const r = rig()
  r.watch.update(draft('a'), true)
  await r.advance(0)
  const n = r.seen.length
  r.watch.dispose()
  await r.answer(LATEST)
  r.watch.update(draft('b'), true)
  await r.advance(60_000)
  assert.deepEqual([r.seen.length, r.state.reads.length, r.state.disposed], [n, 1, 1])
  const waiting = rig()
  waiting.watch.update(draft('a'), true)
  waiting.watch.dispose()
  await waiting.advance(60_000)
  assert.equal(waiting.state.reads.length, 0)
})

test('토큰 읽기가 끝나지 않아도 글 읽기, Allow, 되돌리기는 그대로 된다', async () => {
  const ctx = setup()
  ctx.target.addField({ id: 'claude', text: PPT, canApply: true, place: 'claude-app' })
  ctx.target.focus('claude')
  let reads = 0
  const watch = new UsageWatch({ reader: { read: () => { reads++; return new Promise(() => {}) }, dispose() {} }, onChange() {}, busy: () => ctx.session.isWriting() })
  ctx.session.subscribe(() => watch.update(ctx.session.usageDraft(), true))
  const d = (await pollAndSettle(ctx.session)).draft!
  await new Promise((done) => setTimeout(done, 5))
  assert.equal(reads, 1)
  const a = (await run(ctx.session, { type: 'review', draftId: d.draftId, revision: 1, choiceId: 'body', remote: false })).state.analysis!
  const applied = (await run(ctx.session, { type: 'apply', suggestionId: a.suggestionId!, draftId: d.draftId, revision: 1 })).state
  assert.equal(ctx.target.textOf('claude'), BODY_REWRITE)
  await run(ctx.session, { type: 'undo', undoId: applied.undoId! })
  assert.equal(ctx.target.textOf('claude'), PPT)
  ctx.target.type('claude', PPT + '!')
  assert.equal((await pollAndSettle(ctx.session)).draft!.text, PPT + '!')
  watch.dispose()
})

const fakeHelper = nodePath.join(__dirname, 'fakeHelper.js')
test('도우미 응답: 숫자와 상태만 옮기고, 숫자가 이상하거나 시점을 모르면 모름이다', async () => {
  const good = new HelperClient(process.execPath, [fakeHelper])
  try { assert.deepEqual(await good.usage('s'), { ok: true, usage: { ...LATEST, conversation: 7 } }) } finally { good.dispose() }
  const bad = [
    { status: 'found', age: 'unknown', used: 1, max: 2, messages: 1 }, { status: 'found', age: 'latest', used: 1, max: 0, messages: 1 },
    { status: 'found', age: 'latest', used: 1, max: 2, messages: 5 }, { status: 'found', age: 'latest', used: '1', max: 2, messages: 1 }, { status: 'x' },
  ]
  const script = `const b=${JSON.stringify(bad)};require('readline').createInterface({input:process.stdin}).on('line',l=>{const q=JSON.parse(l);process.stdout.write(JSON.stringify({...b[q.id-1],id:q.id,ok:true})+'\\n')})`
  const h = new HelperClient(process.execPath, ['-e', script])
  try {
    for (const b of bad) assert.deepEqual(await h.usage('s'), { ok: true, usage: { state: 'unknown', ...none, conversation: null } }, JSON.stringify(b))
  } finally { h.dispose() }
})

test('응답 없는 도우미는 끝내고 다음에 새로 띄우며, 종료하면 남지 않는다', async () => {
  const made: HelperClient[] = []
  const args = [['-e', 'process.stdin.resume()'], [fakeHelper]]
  const reader = new HelperUsageReader(() => { const c = new HelperClient(process.execPath, args[made.length], { usageTimeoutMs: made.length ? 5000 : 200 }); made.push(c); return c })
  assert.equal(await reader.read(), null)
  assert.equal(made[0]!.alive, false)
  assert.equal((await reader.read())?.used, 323_400)
  assert.equal((await reader.read())?.used, 323_400)
  assert.equal(made.length, 2, '정상인 도우미는 다시 쓴다')
  const proc = (made[1] as unknown as { proc: import('node:child_process').ChildProcess }).proc
  const gone = new Promise((done) => proc.once('exit', done))
  reader.dispose()
  await gone
  assert.equal(await reader.read(), null)
  assert.equal(made.length, 2)
})

test('대화 번호는 주소를 드러내지 않고, 같은 대화는 같고 다른 대화와 다른 실행은 다르다', { skip }, () => {
  const ask = (salt: string, ...urls: string[]) => {
    const r = spawnSync(exe!, ['classify'], { input: asciiJson({ kind: 'conversationNumber', salt, urls }) + '\n', encoding: 'utf8', timeout: 60_000, windowsHide: true })
    return JSON.parse(r.stdout) as number[]
  }
  const [a, again, b] = ask('s1', 'https://claude.ai/chat/a', 'https://claude.ai/chat/a?x=1#y', 'https://claude.ai/chat/b')
  assert.equal(a, again)
  assert.notEqual(a, b)
  assert.ok(Number.isSafeInteger(a))
  assert.notEqual(ask('s2', 'https://claude.ai/chat/a')[0], a)
})

test('main 은 글 읽기용 도우미가 아닌 별도 도우미로 토큰을 읽고, 규격과 window.ghost 는 그대로다', () => {
  const src = (...p: string[]) => readFileSync(nodePath.join(desktopRoot, 'src', ...p), 'utf8')
  assert.match(src('main', 'main.ts'), /new HelperUsageReader\(\(\) => new HelperClient\(exe\)\)/)
  assert.doesNotMatch(src('main', 'session.ts'), /\.usage\(/)
  const preload = src('preload', 'preload.ts')
  assert.doesNotMatch(preload.slice(0, preload.indexOf('// ---- 내부: 토큰 사용량')), /usage/i)
})
