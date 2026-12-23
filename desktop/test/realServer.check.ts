// 실제 서버 + 실제 엔진 자동 시험(npm run test:real). GHOST_SERVER_ROOT 의 server/.venv Python 을 쓴다.
// 합성 문장과 가짜 입력창만 쓰고, 기록 DB 는 임시 폴더에 만들었다가 지운다. 조건이 안 맞으면 건너뛰지 않고 실패한다.
import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, before, test } from 'node:test'
import type { Analysis, AnalyzeRequest } from '../src/contract'
import type { ApiClient } from '../src/main/apiClient'
import { ApiServer, isPortFree, realServerSpec, resolveServerRoot } from '../src/main/apiServer'
import { modelQuestion } from '../src/modelQuestion'
import { PPT, pollAndSettle, run, setup } from './helpers'

const CLEAR = '대학 신입생에게 보낼 동아리 환영 문자를 존댓말로 두 문장 써줘.'
const dataDir = mkdtempSync(path.join(os.tmpdir(), 'ghost-real-'))
const srv = new ApiServer()
let client: ApiClient
let port = 0
let n = 0
const texts = new Set<string>()

before(async () => {
  const spec = realServerSpec(resolveServerRoot(path.resolve(__dirname, '..', '..')))
  assert.ok(!('code' in spec), 'code' in spec ? spec.message : '')
  const r = await srv.start({ ...spec, env: { ...spec.env, GHOST_DATA_DIR: dataDir } })
  assert.ok('ok' in r, JSON.stringify(r))
  assert.equal(r.engineError, null)
  client = r.client
  port = r.port
})

after(async () => {
  await srv.stop()
  rmSync(dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
})

async function ask(text: string, mode: AnalyzeRequest['mode'], o: Partial<AnalyzeRequest> = {}): Promise<Analysis> {
  n++
  const t0 = performance.now()
  const a = await client.analyze({
    requestId: `real-${n}`, draftId: `real-draft-${n}`, revision: 1, platform: 'chatgpt', source: 'accessibility',
    text, context: '', mode, choiceId: null, level: 1, remoteAllowed: false, ...o,
  }) // 규격 불변식과 ID 일치는 client 가 검사한다
  texts.add(text)
  if (a.rewrite) texts.add(a.rewrite)
  assert.equal(a.usage.engine, 'local', '원격 호출 없음')
  console.log(`  [${mode}${o.choiceId ? ':' + o.choiceId : ''}] ${text} → ${a.status}/${a.skill} ${Math.round(performance.now() - t0)}ms`
    + (a.question ? `\n      질문: ${a.question} [${a.choices.map((c) => c.label).join(' | ')}]` : '')
    + (a.rewrite ? `\n      제안: ${a.rewrite.replace(/\n/g, ' ⏎ ')}` : '') + (a.tip ? `\n      팁: ${a.tip}` : ''))
  return a
}

test('공통 인수 1: PPT 줄이기 → 질문 → body 선택 → 제안', async () => {
  const a = await ask(PPT, 'review')
  assert.equal(a.status, 'clarify')
  assert.equal(a.question, 'PPT에서 뭘 줄일까?')
  assert.deepEqual(a.choices, [{ id: 'slides', label: '슬라이드 수' }, { id: 'body', label: '장당 글자 수' }, { id: 'time', label: '발표 시간' }])
  const b = await ask(PPT, 'review', { choiceId: 'body' })
  assert.equal(b.status, 'suggest')
  assert.equal(b.skill, 'preserve')
  assert.match(b.rewrite!, /슬라이드 수.*유지/)
  assert.match(b.rewrite!, /본문/)
  assert.match(b.rewrite!, /수치.*출처/)
})

test('공통 인수 2: 명확한 요청은 auto 에서 pass', async () => {
  assert.equal((await ask(CLEAR, 'auto')).status, 'pass')
})

test('공통 인수 3: MCP 질문은 ask 에서 tip', async () => {
  const a = await ask('MCP는 언제 쓰면 좋아?', 'ask')
  assert.equal(a.status, 'tip')
  assert.equal(a.skill, 'mcp')
})

test('모델 추천: 초안과 함께 물으면 ask 로 팁을 받는다', async () => {
  assert.equal((await ask(modelQuestion('이 코드 고쳐줘'), 'ask', { source: 'manual' })).skill, 'model')
  // 지금 엔진은 도구 이름이 있는 초안에 모델 대신 도구를 알려 준다. 규격에 맞는 팁인지만 본다.
  for (const d of ['발표 PPT 만들어줘', 'MCP 서버 연결해줘']) assert.equal((await ask(modelQuestion(d), 'ask', { source: 'manual' })).status, 'tip')
})

for (const text of ['발표 PPT 만들어줘', '교수님께 메일 써줘', '이 코드 고쳐줘']) {
  test(`모호한 요청은 도와준다: ${text}`, async () => {
    for (const mode of ['auto', 'review'] as const) {
      const a = await ask(text, mode)
      assert.notEqual(a.status, 'pass')
      if (a.status !== 'clarify') continue
      const b = await ask(text, 'review', { choiceId: a.choices[0]!.id })
      assert.notEqual(b.status, 'pass')
    }
  })
}

test('간단한 계산은 끼어들지 않는다: 17 곱하기 25는?', async () => {
  for (const mode of ['auto', 'review'] as const) assert.equal((await ask('17 곱하기 25는?', mode)).status, 'pass')
})

test('앱 전체 흐름: 자동 분석 → 선택 → Allow → 되돌리기 → 직접 고쳐 통과, 통계는 서버 값', async () => {
  await client.clearHistory()
  const { session, target, advance } = setup({ analyzer: client })
  session.setConnection('online')
  session.setHistory(client)
  const d = (await pollAndSettle(session)).draft!
  advance(700)
  const auto = await pollAndSettle(session)
  assert.equal(auto.analysis?.status, 'clarify')
  const s = (await run(session, { type: 'review', draftId: d.draftId, revision: d.revision, choiceId: 'body', remote: false })).state.analysis!
  assert.equal(target.textOf('composer'), PPT, '승인 전에는 원문 그대로')
  const applied = await run(session, { type: 'apply', suggestionId: s.suggestionId!, draftId: s.draftId, revision: s.revision })
  assert.equal(target.textOf('composer'), s.rewrite)
  assert.deepEqual([applied.state.stats.analyzed, applied.state.stats.applied, applied.state.error], [2, 1, null])
  const undone = await run(session, { type: 'undo', undoId: applied.state.undoId! })
  assert.equal(target.textOf('composer'), PPT)
  assert.equal(undone.state.stats.undone, 1)

  // 새 초안: 코칭을 받고 제안 없이 직접 고쳐 통과 → 서버가 독립 작성으로 인정
  target.type('composer', '')
  await pollAndSettle(session)
  for (const [text, status] of [[PPT, 'clarify'], [CLEAR, 'pass']] as const) {
    target.type('composer', text)
    const x = (await pollAndSettle(session)).draft!
    const { state } = await run(session, { type: 'review', draftId: x.draftId, revision: x.revision, choiceId: null, remote: false })
    assert.equal(state.analysis?.status, status)
  }
  assert.equal(session.getState().stats.independent, 1)

  // 기록 파일에 글이 남지 않는다
  for (const f of readdirSync(dataDir)) {
    const raw = readFileSync(path.join(dataDir, f))
    for (const t of texts) assert.ok(!raw.includes(Buffer.from(t, 'utf8')), `${f} 에 입력 글이 있음`)
  }
  const cleared = await run(session, { type: 'clearHistory' })
  assert.deepEqual([cleared.state.stats.analyzed, cleared.state.stats.applied, cleared.state.stats.independent], [0, 0, 0])
})

test('서버를 끝내면 실제 Python 까지 끝나고 포트가 비워진다', async () => {
  await srv.stop()
  let free = false
  for (let i = 0; i < 20 && !free; i++) {
    free = await isPortFree(port)
    if (!free) await new Promise((r) => setTimeout(r, 100))
  }
  assert.ok(free)
})
