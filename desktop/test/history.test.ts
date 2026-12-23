// 이벤트·통계·기록 삭제와 서버 규칙(503, 취소, 새 ID) 자동 테스트. desktop/test 의 가짜 서버만 쓴다.
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import type { AnalyzeRequest, GhostEvent } from '../src/contract'
import { AnalyzeError, MockAnalyzer, type HistoryPort } from '../src/main/analyzer'
import type { ApiClient } from '../src/main/apiClient'
import { ApiServer, realServerSpec, resolveServerRoot, serverEnv, type Connected, type ServerSpec } from '../src/main/apiServer'
import type { Session } from '../src/main/session'
import { isValidStats } from '../src/main/validate'
import { BODY_REWRITE, PPT, pollAndSettle, run, setup } from './helpers'

const spec = (mode: string): ServerSpec => ({
  command: process.execPath, args: [path.join(__dirname, 'fakeApiServer.js')], cwd: __dirname,
  env: { FAKE_API_MODE: mode }, startupTimeoutMs: 5000,
})

async function withServer(mode: string, fn: (r: Connected, srv: ApiServer) => Promise<void>): Promise<void> {
  const srv = new ApiServer()
  try {
    const r = await srv.start(spec(mode))
    assert.ok('ok' in r, JSON.stringify(r))
    await fn(r, srv)
  } finally {
    await srv.stop()
  }
}

const peek = async <T>(port: number, name: string): Promise<T> => (await fetch(`http://127.0.0.1:${port}/${name}`)).json() as Promise<T>

function online(session: Session, client: ApiClient): void {
  session.setAnalyzer(client)
  session.setConnection('online')
  session.setHistory(client)
}

async function suggest(session: Session) {
  const d = (await pollAndSettle(session)).draft!
  await run(session, { type: 'review', draftId: d.draftId, revision: d.revision, choiceId: null, remote: false })
  const { state } = await run(session, { type: 'review', draftId: d.draftId, revision: d.revision, choiceId: 'body', remote: false })
  return state.analysis!
}

test('적용·되돌리기가 서버 이벤트로 가고, 통계와 레벨은 서버 값을 쓴다(원문·개선문 없음)', async () => {
  await withServer('normal', async (r) => {
    const { session } = setup({ analyzer: null })
    online(session, r.client)
    await session.settle()
    assert.equal(session.getState().stats.level, 3, '서버가 준 레벨')
    const a = await suggest(session)
    const applied = await run(session, { type: 'apply', suggestionId: a.suggestionId!, draftId: a.draftId, revision: a.revision })
    assert.equal(applied.state.stats.applied, 1)
    assert.equal(applied.state.stats.analyzed, 2)
    const undone = await run(session, { type: 'undo', undoId: applied.state.undoId! })
    assert.equal(undone.state.stats.undone, 1)
    const sent = await peek<GhostEvent[]>(r.port, '__events')
    assert.deepEqual(sent.map((e) => [e.kind, e.draftId, e.revision, e.skill]), [
      ['applied', a.draftId, a.revision, 'preserve'], ['undone', a.draftId, a.revision, 'preserve'],
    ])
    for (const e of sent) assert.deepEqual(Object.keys(e).sort(), ['draftId', 'eventId', 'kind', 'revision', 'skill'])
    const raw = JSON.stringify(sent)
    assert.ok(!raw.includes(PPT) && !raw.includes(BODY_REWRITE))
  })
})

test('요청의 level 은 서버 통계의 레벨이고 remoteAllowed 는 항상 false', async () => {
  const seen: AnalyzeRequest[] = []
  const mock = new MockAnalyzer(0)
  const { session } = setup({ analyzer: { analyze: (q, s) => { seen.push(q); return mock.analyze(q, s) } } })
  await withServer('normal', async (r) => {
    session.setConnection('online')
    session.setHistory(r.client)
    await session.settle()
    const d = (await pollAndSettle(session)).draft!
    const remote = await run(session, { type: 'review', draftId: d.draftId, revision: 1, choiceId: null, remote: true })
    assert.ok('code' in remote.receipt)
    await run(session, { type: 'review', draftId: d.draftId, revision: 1, choiceId: null, remote: false })
    await run(session, { type: 'review', draftId: d.draftId, revision: 1, choiceId: null, remote: false })
  })
  assert.deepEqual(seen.map((q) => [q.level, q.remoteAllowed]), [[3, false], [3, false]])
  assert.notEqual(seen[0]!.requestId, seen[1]!.requestId, '다시 누르면 새 requestId')
})

test('이벤트를 못 보냈으면 같은 eventId 로 다음에 다시 보낸다', async () => {
  await withServer('events-503-once', async (r) => {
    const { session } = setup({ analyzer: null })
    online(session, r.client)
    const d = (await pollAndSettle(session)).draft!
    await run(session, { type: 'keep', draftId: d.draftId, revision: 1 })
    assert.equal(session.getState().stats.kept, 0, '보내지 못한 것을 센 척하지 않는다')
    const { state } = await run(session, { type: 'refreshStats' })
    assert.equal(state.stats.kept, 1)
    const sent = await peek<GhostEvent[]>(r.port, '__events')
    assert.equal(sent.length, 2)
    assert.equal(sent[0]!.eventId, sent[1]!.eventId)
  })
})

test('기록 지우기: 서버에서 지우고 통계를 다시 받는다', async () => {
  await withServer('normal', async (r) => {
    const { session } = setup({ analyzer: null })
    online(session, r.client)
    const d = (await pollAndSettle(session)).draft!
    assert.equal((await run(session, { type: 'keep', draftId: d.draftId, revision: 1 })).state.stats.kept, 1)
    const { receipt, state } = await run(session, { type: 'clearHistory' })
    assert.deepEqual(receipt, { ok: true })
    assert.equal(state.stats.kept, 0)
    assert.equal(state.error, null)
  })
})

test('기록 지우기에 실패하면 밀린 이벤트와 통계를 그대로 두고 알린다', async () => {
  const down = async () => { throw new AnalyzeError({ code: 'UNAVAILABLE', message: 'x', retryable: true }) }
  const h: HistoryPort = { sendEvent: down, stats: down, clearHistory: down }
  const { session } = setup()
  session.setConnection('online')
  session.setHistory(h)
  const { state } = await run(session, { type: 'clearHistory' })
  assert.match(state.error?.message ?? '', /기록을 지웠는지 확인하지 못했어요/)
})

test('서버가 없으면 통계·삭제 명령은 UNAVAILABLE, 데모는 메모리에서만 센다', async () => {
  const off = setup({ analyzer: null })
  off.session.setConnection('offline')
  for (const type of ['refreshStats', 'clearHistory'] as const) {
    const { receipt } = await run(off.session, { type })
    assert.equal('code' in receipt && receipt.code, 'UNAVAILABLE')
  }
  const demo = setup()
  const d = (await pollAndSettle(demo.session)).draft!
  assert.equal((await run(demo.session, { type: 'keep', draftId: d.draftId, revision: 1 })).state.stats.kept, 1)
  assert.equal((await run(demo.session, { type: 'clearHistory' })).state.stats.kept, 0)
})

const CLEAR = '대학 신입생에게 보낼 동아리 환영 문자를 존댓말로 두 문장 써줘.'

test('independent: 코칭 뒤 직접 고쳐 통과하면 초안마다 한 번만 보낸다', async () => {
  await withServer('normal', async (r) => {
    const { session, target } = setup({ analyzer: null })
    online(session, r.client)
    const kinds = async () => (await peek<GhostEvent[]>(r.port, '__events')).map((e) => e.kind)
    const review = async () => {
      const d = (await pollAndSettle(session)).draft!
      return (await run(session, { type: 'review', draftId: d.draftId, revision: d.revision, choiceId: null, remote: false })).state.analysis!.status
    }
    assert.equal(await review(), 'clarify')
    target.type('composer', CLEAR)
    assert.equal(await review(), 'pass')
    assert.deepEqual(await kinds(), ['independent'])
    target.type('composer', CLEAR + ' 부탁해.')
    assert.equal(await review(), 'pass')
    assert.deepEqual(await kinds(), ['independent'])
  })
})

test('independent: 처음부터 통과했거나 제안을 복사했으면 보내지 않는다', async () => {
  await withServer('normal', async (r) => {
    const first = setup({ analyzer: null, text: CLEAR })
    online(first.session, r.client)
    const d = (await pollAndSettle(first.session)).draft!
    await run(first.session, { type: 'review', draftId: d.draftId, revision: 1, choiceId: null, remote: false })

    const helped = setup({ analyzer: null })
    online(helped.session, r.client)
    const a = await suggest(helped.session)
    await run(helped.session, { type: 'copy', suggestionId: a.suggestionId!, draftId: a.draftId, revision: a.revision })
    helped.target.type('composer', CLEAR)
    const d2 = (await pollAndSettle(helped.session)).draft!
    const { state } = await run(helped.session, { type: 'review', draftId: d2.draftId, revision: d2.revision, choiceId: null, remote: false })
    assert.equal(state.analysis?.status, 'pass')
    assert.deepEqual((await peek<GhostEvent[]>(r.port, '__events')).map((e) => e.kind), ['copied'])
  })
})

test('글이 바뀌면 진행 중인 요청의 연결을 끊는다', async () => {
  await withServer('slow', async (r) => {
    const { session, target } = setup({ analyzer: null })
    online(session, r.client)
    const d = (await pollAndSettle(session)).draft!
    await session.command({ type: 'review', draftId: d.draftId, revision: 1, choiceId: null, remote: false })
    await new Promise((res) => setTimeout(res, 200))
    assert.equal(await peek<number>(r.port, '__aborted'), 0)
    target.type('composer', '다른 글로 고쳤어요.')
    await session.poll()
    let n = 0
    for (let i = 0; i < 20 && n === 0; i++) {
      await new Promise((res) => setTimeout(res, 50))
      n = await peek<number>(r.port, '__aborted')
    }
    assert.equal(n, 1)
    await session.settle()
    assert.equal(session.getState().error, null, '취소는 오류로 보이지 않는다')
    assert.equal(session.getState().connection, 'online')
  })
})

test('health 503(엔진 없음): 한 번만 확인하고 서버를 다시 띄우지 않으며 통계는 쓸 수 있다', async () => {
  await withServer('no-engine', async (r, srv) => {
    assert.ok(r.engineError)
    assert.equal(r.engineError.code, 'UNAVAILABLE')
    assert.ok(!r.engineError.message.includes('노출 금지'))
    assert.equal(srv.running, true)
    const states: boolean[] = []
    r.client.onConnection = (on) => states.push(on)
    assert.equal((await r.client.stats()).level, 3)
    assert.deepEqual(states, [], '통계가 된다고 연결됨으로 바꾸지 않는다')
    const paths = await peek<string[]>(r.port, '__requests')
    assert.equal(paths.filter((p) => p === '/v1/health').length, 1)
  })
})

test('서버 실패 안내는 입력창을 읽었다고 지워지지 않는다', async () => {
  const { session } = setup({ analyzer: null })
  session.setConnection('offline')
  session.notice({ code: 'UNAVAILABLE', message: '서버 없음', retryable: true })
  assert.equal((await pollAndSettle(session)).error?.message, '서버 없음')
  session.setConnection('online')
  assert.equal(session.getState().error, null)
})

test('자식 서버에 원격 모델 키·mock 설정·토큰을 물려주지 않는다', () => {
  const env = serverEnv({ PATH: 'p', OPENAI_API_KEY: 'k', openai_base_url: 'u', GHOST_LLM_API_KEY: 'k', GHOST_EXPERIMENT_API_KEY: 'k', GHOST_ENGINE: 'mock', GHOST_API_TOKEN: 't', GHOST_DATA_DIR: 'd' })
  assert.deepEqual(env, { PATH: 'p', GHOST_DATA_DIR: 'd' })
})

test('GHOST_SERVER_ROOT: 폴더를 고르고, 빠진 것이 있으면 이유를 알려 준다', () => {
  assert.equal(resolveServerRoot('/a/desktop', {}), path.resolve('/a'))
  const root = mkdtempSync(path.join(os.tmpdir(), 'ghost-root-'))
  const touch = (...p: string[]) => { mkdirSync(path.join(root, ...p.slice(0, -1)), { recursive: true }); writeFileSync(path.join(root, ...p), '') }
  const message = () => { const r = realServerSpec(root, {}); return 'code' in r ? r.message : 'ok' }
  try {
    assert.equal(resolveServerRoot('/a/desktop', { GHOST_SERVER_ROOT: root }), path.resolve(root))
    assert.match(message(), /GHOST_SERVER_ROOT/)
    touch('server', 'ghost_api', '__main__.py')
    assert.match(message(), /engine/)
    touch('engine', 'ghost_ai', 'engine.py')
    assert.match(message(), /\.venv/)
    touch('server', '.venv', 'Scripts', 'python.exe')
    touch('server', '.venv', 'bin', 'python')
    const r = realServerSpec(root, { GHOST_PORT: '50001' })
    assert.ok(!('code' in r))
    assert.ok(r.command.startsWith(path.join(root, 'server', '.venv')))
    touch('.venv', 'Scripts', 'python.exe')
    touch('.venv', 'bin', 'python')
    const preferred = realServerSpec(root, {})
    assert.ok(!('code' in preferred) && preferred.command.startsWith(path.join(root, '.venv')))
    assert.deepEqual([r.args, r.cwd, r.preferredPort], [['-m', 'server.ghost_api'], root, 50001])
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('졸업하면 자동 분석을 쉬고 사용자가 직접 요청한 검토만 처리한다', async () => {
  const analyzer = new MockAnalyzer(0)
  const { session, advance } = setup({ analyzer })
  session.setConnection('online')
  session.setHistory({
    stats: async () => ({ ...session.getState().stats, level: 5 }),
    clearHistory: async () => {}, sendEvent: async () => {},
  })
  const d = (await pollAndSettle(session)).draft!
  advance(1200)
  await pollAndSettle(session)
  assert.equal(analyzer.calls, 0)
  await run(session, { type: 'review', draftId: d.draftId, revision: d.revision, choiceId: null, remote: false })
  assert.equal(analyzer.calls, 1)
})

test('통계 응답은 정해진 모양과 레벨 1~5 만 받는다', () => {
  const ok = { analyzed: 0, applied: 0, copied: 0, kept: 0, undone: 0, independent: 0, retries: 0, completed: 0, measuredCoachTokens: 0, estimatedCoachTokens: 0, level: 1 }
  assert.ok(isValidStats(ok))
  assert.ok(!isValidStats({ ...ok, level: 0 }) && !isValidStats({ ...ok, level: 6 }) && !isValidStats({ ...ok, extra: 1 }) && !isValidStats({ ...ok, applied: -1 }))
})
