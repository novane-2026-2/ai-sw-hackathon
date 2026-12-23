// inspect-usage: 사용자가 직접 보낸 /context 결과의 숫자만 읽는지 합성 요소 트리로 확인한다.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import nodePath from 'node:path'
import { test } from 'node:test'
import { asciiJson, resolveHelperPath } from '../src/main/helperClient'

const desktopRoot = nodePath.resolve(__dirname, '..', '..', '..')
const source = (name: string) => readFileSync(nodePath.join(desktopRoot, 'uia-helper', name), 'utf8')
const exe = process.platform === 'win32' ? resolveHelperPath(desktopRoot) : null
const skip = exe === null ? 'GhostUia.exe 없음(npm run build 필요)' : false

type Node = { d: number; t: string; k?: string; c?: string; n?: string; input?: boolean }
type Found = Record<string, number | string | null>
let raw = ''
function read(...parts: Node[][]): Found {
  const nodes = [{ d: 0, t: 'Document' }, ...parts.flat(), { d: 1, t: 'Edit', input: true }, text(2, '/context'), text(2, 'Tokens: 1k / 2k (50%)')]
  const r = spawnSync(exe!, ['classify'], { input: asciiJson({ kind: 'usage', nodes }) + '\n', encoding: 'utf8', timeout: 60_000, windowsHide: true })
  assert.equal(r.status, 0)
  raw = r.stdout
  return JSON.parse(raw) as Found
}
function has(actual: Found, expected: Found) {
  for (const [k, v] of Object.entries(expected)) assert.equal(actual[k], v, `${k} (${String(actual['Reason'])})`)
}
const text = (d: number, n: string): Node => ({ d, t: 'Text', n })
const para = (...lines: string[]): Node[] => [{ d: 1, t: 'Group' }, ...lines.map((l) => text(2, l))]
const head = (n: string): Node[] => [{ d: 1, t: 'Text', k: 'heading', c: 'sr-only', n }, text(2, n)]
const user = (...lines: string[]): Node[] => [...head('You said:'), ...para(...lines)]
const answer = (...body: Node[][]): Node[] => [...head('Claude responded:'), ...body.flat()]
const table = (...rows: string[][]): Node[] => [{ d: 1, t: 'Table' }, ...rows.flatMap((r) => [{ d: 2, t: 'DataItem' }, ...r.map((c) => text(3, c))])]
// 굵은 글씨는 실제 Chromium 에서 글 안의 묶음으로 나온다.
const tokens = (v: string): Node[] => [{ d: 1, t: 'Group' }, { d: 2, t: 'Text', k: '굵게' }, text(3, 'Model:'), text(2, 'claude-x'), text(2, '\n'), { d: 2, t: 'Text', k: '굵게' }, text(3, 'Tokens:'), text(2, ' ' + v)]
const result = (v = '591.5k / 1m (59%)', row: string[] | null = ['Messages', '418.4k', '41.8%']): Node[] =>
  [...tokens(v), ...table(['Category', 'Tokens', 'Percentage'], ['System prompt', '3.1k', '0.3%'], ...(row ? [row] : []))]
const GOOD = { Status: 'found', Used: 591_500, Max: 1_000_000, Percent: 59, Messages: 418_400, MessagesPercent: 41.8 }
const EMPTY = { Used: null, Max: null, Percent: null, Messages: null, MessagesPercent: null }

test('사용량 읽기 코드에는 쓰기·전송·클릭·파일·네트워크 호출이 없고 상시 모드는 숫자와 상태만 보낸다', () => {
  const code = source('Usage.cs')
  assert.doesNotMatch(code, /SetValue|GuardedWrite|SetFocus|SendKeys|SendInput|PostMessage|SendMessage|Clipboard|Invoke\(|\bFile\.|Stream|Http|Socket|AutomationElement/)
  const serve = source('Serve.cs')
  const reply = serve.slice(serve.indexOf('private static string ReadUsage('), serve.indexOf('private static string Write('))
  assert.deepEqual([...reply.matchAll(/\["(\w+)"\]/g)].map((m) => m[1]), ['status', 'age', 'used', 'max', 'messages', 'conversation'])
  assert.doesNotMatch(reply, /Reason|Texts|Address/)
  assert.match(code, /if \(t\.Allowed\.Id != "claude-app"\) return null;/)
  assert.doesNotMatch(code.slice(code.indexOf('private static void Print(')), /\bLine\b|\.Text\b|\.Name\b|nodes/)
})

test('/context 결과의 전체·최대·비율·Messages 를 읽고 k, m, 쉼표를 처리한다', { skip }, () => {
  has(read(user('비밀 질문'), answer(para('비밀 답')), user('/context'), answer(result())), { ...GOOD, Age: 'latest' })
  assert.doesNotMatch(raw, /비밀|claude-x/)
  has(read(user('/context'), answer(result('19,600 / 200,000 (10%)', ['Messages', '1,234', '0.6%']))), { Used: 19_600, Max: 200_000, Messages: 1234, MessagesPercent: 0.6 })
  has(read(user('/context'), answer(result('1.2M / 2M (60%)', ['Messages', '999K', '50.0%']))), { Used: 1_200_000, Max: 2_000_000, Messages: 999_000 })
})

test('메시지를 구분하지 못하거나 /context 가 화면 밖이어도 결과 모양으로 찾는다', { skip }, () => {
  has(read(result()), { ...GOOD, Age: 'latest' })
  has(read(para('/context'), result()), { ...GOOD, Age: 'latest' })
  has(read(answer(result())), { ...GOOD, Age: 'latest' })
  has(read(result(), para('이어진 글')), { ...GOOD, Age: 'unknown' }) // 이어진 대화인지 결과의 일부인지 모른다
})

test('여러 개면 가장 아래 것을 쓰고, 뒤에 대화가 이어졌으면 이전 측정값이다', { skip }, () => {
  const old = result('10k / 200k (5%)', ['Messages', '5k', '2.5%'])
  has(read(user('/context'), answer(old), user('/context'), answer(result())), { ...GOOD, Age: 'latest' })
  has(read(old, result()), GOOD)
  has(read(user('/context'), answer(result()), user('이어서'), answer(para('답'))), { ...GOOD, Age: 'earlier' })
})

test('Tokens 줄과 Messages 줄이 같은 결과 안에 모두 있고 숫자가 맞을 때만 인정한다', { skip }, () => {
  const bad = [
    result(undefined, null), result(undefined, ['Messages', '418.4k', '12%']), result(undefined, ['Messages', '700k', '70%']),
    result('591.5k / 1m (20%)'), result('591.5k of 1m (59%)'), result('591.5k / 0 (59%)'), tokens('591.5k / 1m (59%)'),
    [...result(), ...table(['Messages', '418.4k', '41.8%'])],
    [...para('예:', 'Tokens: 591.5k / 1m (59%)'), ...table(['Messages', '418.4k', '41.8%'])],
    [...para('Tokens: 591.5k / 1m (59%)', '정도예요'), ...table(['Messages', '418.4k', '41.8%'])],
  ]
  for (const b of bad) has(read(user('/context'), answer(b)), { Status: 'unknown', ...EMPTY })
  // 다른 메시지에 나뉘어 있으면 같은 결과가 아니다. 애매한 아래 것 대신 위의 옛 결과를 쓰지도 않는다.
  has(read(user('/context'), answer(result()), user('/context'), answer(result(undefined, null)), user('x'), answer(table(['Messages', '418.4k', '41.8%']))), { Status: 'unknown', ...EMPTY })
})

test('사용자가 적은 숫자, 코드 블록, 답변 속 예시는 결과로 보지 않는다', { skip }, () => {
  const typed = ['/context', 'Tokens: 591.5k / 1m (59%)', 'Messages | 418.4k | 41.8%']
  const code: Node[] = [{ d: 1, t: 'Text', k: '코드', c: 'language-text' }, text(2, typed.join('\n'))]
  has(read(user(...typed.slice(1)), answer(para('네'))), { Status: 'notfound', ...EMPTY })
  has(read(user(...typed), answer(para('네'))), { Status: 'notfound', ...EMPTY })
  has(read(para(...typed)), { Status: 'unknown', ...EMPTY }) // 누가 쓴 글인지 모른다
  has(read(code), { Status: 'notfound', ...EMPTY })
  has(read(user('/context'), answer(code)), { Status: 'notfound', ...EMPTY })
  has(read(user('예시 보여줘'), answer(result())), { Status: 'notfound', ...EMPTY })
  // 진짜 결과 뒤에 사용자가 숫자를 적어도 진짜 결과를 쓴다.
  has(read(user('/context'), answer(result()), user(...typed.slice(1)), answer(code)), { ...GOOD, Age: 'earlier' })
})

test('결과가 읽히지 않으면 모름이 아니라 찾지 못함이다', { skip }, () => {
  has(read(user('안녕'), answer(para('답'))), { Status: 'notfound', ...EMPTY })
  has(read([]), { Status: 'notfound', ...EMPTY })
  has(read(user('/context'), answer(result()), user('/context')), { Status: 'notfound', ...EMPTY }) // 새로 보낸 것의 결과가 아직 없다
})

// 실제 명령은 여기서 끝까지 실행하지 않는다. 테스트를 돌릴 때 열려 있던 사용자의 대화를 읽게 되기 때문이다.
test('잘못된 인자면 읽기 전에 멈춘다', { skip }, () => {
  assert.equal(spawnSync(exe!, ['inspect-usage', '--delay', 'x'], { timeout: 20_000, windowsHide: true }).status, 2)
})
