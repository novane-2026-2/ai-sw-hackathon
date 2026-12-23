// 서버 연결 준비(명세서 2번 블록 6항, [Electron main ↔ FastAPI]) 자동 테스트. desktop/test 의 가짜 서버만 쓴다.
import assert from 'node:assert/strict'
import net from 'node:net'
import path from 'node:path'
import { test } from 'node:test'
import type { AnalyzeRequest } from '../src/contract'
import { AnalyzeError } from '../src/main/analyzer'
import { ANALYZE_TIMEOUT_MS, ApiClient } from '../src/main/apiClient'
import { ApiServer, choosePort, freePort, isPortFree, newToken, type ServerSpec } from '../src/main/apiServer'
import { PPT, pollAndSettle, run, setup } from './helpers'

const fakeServer = path.join(__dirname, 'fakeApiServer.js')
const spec = (mode = 'normal', extra: Partial<ServerSpec> = {}): ServerSpec => ({
  command: process.execPath, args: [fakeServer], cwd: __dirname,
  env: { FAKE_API_MODE: mode }, startupTimeoutMs: 5000, ...extra,
})
const req = (o: Partial<AnalyzeRequest> = {}): AnalyzeRequest => ({
  requestId: 'req-1', draftId: 'draft-1', revision: 1, platform: 'chatgpt', source: 'accessibility',
  text: PPT, context: '', mode: 'review', choiceId: null, level: 1, remoteAllowed: false, ...o,
})

async function failureOf(p: Promise<unknown>) {
  try {
    await p
  } catch (e) {
    if (e instanceof AnalyzeError) return e.failure
    throw e
  }
  throw new Error('실패해야 하는데 성공함')
}

test('main 쪽 분석 시간 제한은 10초', () => {
  assert.equal(ANALYZE_TIMEOUT_MS, 10_000)
})

test('토큰은 실행마다 새로 만드는 32바이트 hex', () => {
  const a = newToken()
  const b = newToken()
  assert.match(a, /^[0-9a-f]{64}$/)
  assert.notEqual(a, b)
  assert.throws(() => new ApiClient({ baseUrl: 'http://127.0.0.1:1', token: 'short' }))
})

test('서버를 띄우고 인증된 health 확인 뒤 analyze 를 주고받는다(공유 인수 테스트)', async () => {
  const srv = new ApiServer()
  const r = await srv.start(spec())
  try {
    assert.ok('ok' in r, JSON.stringify(r))
    const c1 = await r.client.analyze(req())
    assert.equal(c1.status, 'clarify')
    assert.deepEqual(c1.choices.map((c) => c.id), ['slides', 'body', 'time'])
    const c2 = await r.client.analyze(req({ requestId: 'req-2', choiceId: 'body' }))
    assert.equal(c2.status, 'suggest')
    assert.equal(c2.skill, 'preserve')
    // 토큰은 URL 에 넣지 않는다(헤더로만).
    const paths = await (await fetch(`http://127.0.0.1:${r.port}/__requests`)).json() as string[]
    assert.ok(paths.length >= 3)
    for (const p of paths) assert.ok(!p.includes('?') && !/[0-9a-f]{64}/.test(p), p)
  } finally {
    await srv.stop()
  }
})

test('토큰이 다르면 401 → UNAUTHORIZED (메시지에 토큰 없음)', async () => {
  const srv = new ApiServer()
  const r = await srv.start(spec())
  try {
    assert.ok('ok' in r)
    const wrong = newToken()
    const c = new ApiClient({ baseUrl: `http://127.0.0.1:${r.port}`, token: wrong })
    const h = await c.health()
    assert.ok('code' in h)
    assert.equal(h.code, 'UNAUTHORIZED')
    assert.ok(!h.message.includes(wrong))
  } finally {
    await srv.stop()
  }
})

test('기본 포트가 사용 중이면 빈 포트를 다시 고르고, 다른 프로세스는 건드리지 않는다', async () => {
  const blocker = net.createServer()
  const busy = await freePort()
  await new Promise<void>((res) => blocker.listen(busy, '127.0.0.1', () => res()))
  try {
    assert.equal(await isPortFree(busy), false)
    assert.notEqual(await choosePort(busy), busy)
    const srv = new ApiServer()
    const r = await srv.start(spec('normal', { preferredPort: busy }))
    assert.ok('ok' in r)
    assert.notEqual(r.port, busy)
    await srv.stop()
    assert.equal(blocker.listening, true, '막고 있던 다른 서버는 그대로')
  } finally {
    blocker.close()
  }
})

test('종료하면 직접 띄운 서버 프로세스만 끝난다', async () => {
  const srv = new ApiServer()
  const r = await srv.start(spec())
  assert.ok('ok' in r)
  const pid = srv.pid!
  assert.equal(srv.running, true)
  await srv.stop()
  assert.equal(srv.running, false)
  assert.throws(() => process.kill(pid, 0), 'PID 가 더는 없다')
})

test('analyze 가 시간 안에 오지 않으면 TIMEOUT (시간 제한은 설정값을 따른다)', async () => {
  const srv = new ApiServer()
  const r = await srv.start(spec('slow', { analyzeTimeoutMs: 400 }))
  try {
    assert.ok('ok' in r)
    const t0 = Date.now()
    const f = await failureOf(r.client.analyze(req()))
    assert.equal(f.code, 'TIMEOUT')
    assert.equal(f.retryable, true)
    assert.ok(Date.now() - t0 < 3000)
  } finally {
    await srv.stop()
  }
})

test('연결 실패: 서버가 없으면 UNAVAILABLE, offline 을 알린다', async () => {
  const port = await freePort()
  const c = new ApiClient({ baseUrl: `http://127.0.0.1:${port}`, token: newToken() })
  const states: boolean[] = []
  c.onConnection = (on) => states.push(on)
  const f = await failureOf(c.analyze(req()))
  assert.equal(f.code, 'UNAVAILABLE')
  assert.deepEqual(states, [false])
  const h = await c.health()
  assert.ok('code' in h && h.code === 'UNAVAILABLE')
})

test('서버 실행 파일이 없거나 시작 중에 죽으면 실패로 끝난다(데모로 바꾸지 않음)', async () => {
  const srv = new ApiServer()
  const missing = await srv.start({ ...spec(), command: path.join(__dirname, 'no-such-python.exe') })
  assert.ok('code' in missing && missing.code === 'UNAVAILABLE')
  const dies = await srv.start(spec('exit-now'))
  assert.ok('code' in dies && dies.code === 'UNAVAILABLE')
})

test('준비되지 않는 서버는 시작 제한 시간 뒤 UNAVAILABLE, 그 프로세스는 정리한다', async () => {
  const srv = new ApiServer()
  const r = await srv.start(spec('never-listen', { startupTimeoutMs: 800 }))
  assert.ok('code' in r && r.code === 'UNAVAILABLE')
  assert.equal(srv.running, false)
})

test('늦게 준비되는 서버는 health 가 통과할 때까지 기다린다', async () => {
  const srv = new ApiServer()
  const r = await srv.start(spec('normal', { env: { FAKE_API_MODE: 'normal', FAKE_API_READY_MS: '600' } }))
  try {
    assert.ok('ok' in r)
  } finally {
    await srv.stop()
  }
})

test('규격 버전이 다르면 연결하지 않는다', async () => {
  const srv = new ApiServer()
  const r = await srv.start(spec('wrong-version'))
  assert.ok('code' in r)
  assert.match(r.message, /1\.0\.0/)
  assert.equal(srv.running, false)
})

test('서버 실패 응답은 Failure 로 바꾸고 서버의 상세 문구는 노출하지 않는다', async () => {
  const srv = new ApiServer()
  const r = await srv.start(spec('error-503'))
  try {
    assert.ok('ok' in r)
    const f = await failureOf(r.client.analyze(req()))
    assert.equal(f.code, 'UNAVAILABLE')
    assert.equal(f.retryable, true)
    assert.ok(!f.message.includes('노출 금지'))
  } finally {
    await srv.stop()
  }
})

test('규격과 다른 분석 응답(ID 불일치)은 INTERNAL 로 거부', async () => {
  const srv = new ApiServer()
  const r = await srv.start(spec('bad-analysis'))
  try {
    assert.ok('ok' in r)
    const f = await failureOf(r.client.analyze(req()))
    assert.equal(f.code, 'INTERNAL')
  } finally {
    await srv.stop()
  }
})

test('GHOST_API_EXTERNAL: 떠 있는 서버에 같은 토큰·포트로 붙고, 프로세스를 띄우지 않는다', async () => {
  const owner = new ApiServer()
  const port = await freePort()
  const token = newToken()
  // 다른 사람이 띄운 개발 서버를 흉내: 토큰을 직접 정해 띄운다.
  const { spawn } = await import('node:child_process')
  const child = spawn(process.execPath, [fakeServer], { env: { ...process.env, GHOST_PORT: String(port), GHOST_API_TOKEN: token }, stdio: 'ignore' })
  try {
    let r: Awaited<ReturnType<typeof ApiServer.attach>> = { code: 'UNAVAILABLE', message: '', retryable: true }
    for (let i = 0; i < 25 && !('ok' in r); i++) {
      r = await ApiServer.attach({ GHOST_PORT: String(port), GHOST_API_TOKEN: token })
      if (!('ok' in r)) await new Promise((res) => setTimeout(res, 100))
    }
    assert.ok('ok' in r)
    assert.equal(r.external, true)
    assert.equal((await r.client.analyze(req())).status, 'clarify')
    const bad = await ApiServer.attach({ GHOST_PORT: String(port), GHOST_API_TOKEN: 'nope' })
    assert.ok('code' in bad && bad.code === 'UNAUTHORIZED')
    assert.equal(owner.running, false)
  } finally {
    child.kill()
  }
})

test('세션: 서버가 분석 도중 죽으면 연결 안 됨 + UNAVAILABLE, 가짜 결과로 바꾸지 않는다', async () => {
  const srv = new ApiServer()
  const r = await srv.start(spec('exit-on-analyze'))
  assert.ok('ok' in r)
  const ctx = setup({ analyzer: null })
  ctx.session.setAnalyzer(r.client)
  r.client.onConnection = (on) => ctx.session.setConnection(on ? 'online' : 'offline')
  ctx.session.setConnection('online')
  const d = (await pollAndSettle(ctx.session)).draft!
  const out = await run(ctx.session, { type: 'review', draftId: d.draftId, revision: 1, choiceId: null, remote: false })
  assert.deepEqual(out.receipt, { ok: true })
  assert.equal(out.state.error?.code, 'UNAVAILABLE')
  assert.equal(out.state.connection, 'offline')
  assert.equal(out.state.analysis, null)
  await srv.stop()
})

test('세션: 서버가 없으면(분석기 없음) 분석 요청은 UNAVAILABLE 이고 연결 상태는 offline', async () => {
  const ctx = setup({ analyzer: null })
  ctx.session.setConnection('offline')
  const d = (await pollAndSettle(ctx.session)).draft!
  const out = await run(ctx.session, { type: 'review', draftId: d.draftId, revision: 1, choiceId: null, remote: false })
  assert.equal('code' in out.receipt && out.receipt.code, 'UNAVAILABLE')
  assert.equal(out.state.connection, 'offline')
})
