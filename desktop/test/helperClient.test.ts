import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { HelperClient, asciiJson, resolveHelperPath } from '../src/main/helperClient'

const fake = path.join(__dirname, 'fakeHelper.js')
const desktopRoot = path.resolve(__dirname, '..', '..', '..')

test('asciiJson 은 한글·이모지·줄바꿈을 \\u 로 보내고 그대로 복원된다', () => {
  const s = '한글 👻\n"따옴표" \\ 끝'
  const j = asciiJson({ s })
  assert.match(j, /^[\x00-\x7f]*$/)
  assert.equal((JSON.parse(j) as { s: string }).s, s)
})

test('가짜 도우미: capture/write 왕복에서 글이 그대로 유지된다', async () => {
  const c = new HelperClient(process.execPath, [fake])
  try {
    const cap = await c.capture()
    assert.ok(cap.ok)
    assert.deepEqual([cap.place, cap.platform], ['claude-app', 'claude'])
    assert.equal(cap.text, '한글 👻\n둘째 줄')
    const to = '바꾼 글 ✨\r\n여러 줄\n세 번째'
    const w = await c.write('t1', cap.text, to)
    assert.ok(w.ok)
    assert.equal(w.text, to)
    const stale = await c.write('t1', cap.text, 'x')
    assert.equal(!stale.ok && stale.code, 'STALE')
    const other = await c.write('t2', to, 'x')
    assert.equal(!other.ok && other.code, 'TARGET_CHANGED')
  } finally {
    c.dispose()
  }
})

test('가짜 도우미: 응답이 없으면 시간 초과, 이상한 줄은 무시', async () => {
  const c = new HelperClient(process.execPath, [fake], { captureTimeoutMs: 300 })
  try {
    const r = await c.request('hang', {}, 300)
    assert.equal(r['ok'], false)
    assert.equal(r['code'], 'UNAVAILABLE')
    const g = await c.request('garbage', {}, 1000)
    assert.equal(g['ok'], true)
  } finally {
    c.dispose()
  }
})

test('가짜 도우미: 프로세스가 죽으면 이후 요청은 UNAVAILABLE', async () => {
  const c = new HelperClient(process.execPath, [fake])
  const r = await c.request('exit', {}, 2000)
  assert.equal(r['code'], 'UNAVAILABLE')
  const cap = await c.capture()
  assert.equal(!cap.ok && cap.code, 'UNAVAILABLE')
  c.dispose()
})

const exe = process.platform === 'win32' ? resolveHelperPath(desktopRoot) : null
test('실제 GhostUia.exe serve: ping·echo·비대상 거부·모르는 대상 쓰기 거부', { skip: exe === null ? 'GhostUia.exe 없음(npm run build 필요)' : false }, async () => {
  assert.ok(exe && existsSync(exe))
  const c = new HelperClient(exe!)
  try {
    assert.equal(await c.ping(), true)
    const sample = '한글 👻\n줄바꿈'
    const e = await c.request('echo', { text: sample }, 3000)
    assert.equal(e['text'], sample)
    assert.equal(e['codePoints'], 8, '이모지는 코드 포인트 1개(UTF-16 2개가 아님)')
    assert.equal(sample.length, 9)
    const cap = await c.capture() // 이 테스트는 터미널에서 돌므로 포커스가 ChatGPT 가 아니다
    if (cap.ok) assert.equal(typeof cap.targetId, 'string')
    else assert.ok(['NOT_TARGET', 'READ_FAILED', 'TARGET_CHANGED'].includes(cap.code), cap.code)
    const w = await c.write('t999', 'a', 'b')
    assert.equal(!w.ok && w.code, 'TARGET_CHANGED')
    const u = await c.undo('u999')
    assert.equal(!u.ok && u.code, 'STALE')
    const bad = await c.request('nope', {}, 3000)
    assert.equal(bad['code'], 'BAD_REQUEST')
  } finally {
    c.dispose()
  }
})
