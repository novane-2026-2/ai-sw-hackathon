// inspect-conversation(대화 읽기 조사): 읽기만 하는지, 합성 요소 트리에서 수를 맞게 세는지 확인한다.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { asciiJson, resolveHelperPath } from '../src/main/helperClient'

const desktopRoot = path.resolve(__dirname, '..', '..', '..')
const source = (name: string) => readFileSync(path.join(desktopRoot, 'uia-helper', name), 'utf8')
const exe = process.platform === 'win32' ? resolveHelperPath(desktopRoot) : null
const skip = exe === null ? 'GhostUia.exe 없음(npm run build 필요)' : false

type Node = { d: number; t: string; k?: string; c?: string; n?: string; off?: boolean; input?: boolean; scroll?: number }
type Reading = Record<string, number | string | null>
function measure(nodes: Node[]): Reading {
  const r = spawnSync(exe!, ['classify'], { input: asciiJson({ kind: 'conversation', nodes }) + '\n', encoding: 'utf8', timeout: 60_000, windowsHide: true })
  assert.equal(r.status, 0)
  return JSON.parse(r.stdout) as Reading
}
function has(actual: Reading, expected: Reading) {
  for (const [k, v] of Object.entries(expected)) assert.equal(actual[k], v, k)
}

const text = (d: number, n: string, off = false): Node => ({ d, t: 'Text', n, off })
const heading = (d: number, n: string): Node[] => [{ d, t: 'Text', k: 'heading', c: 'sr-only', n }, text(d + 1, n)]
const page = (messages: Node[], scroll = 50): Node[] => [
  { d: 0, t: 'Document' }, { d: 1, t: 'Hyperlink', n: '지난 대화' }, text(2, '지난 대화'),
  { d: 1, t: 'Group', scroll }, ...messages,
  { d: 1, t: 'Edit', input: true, n: '입력창' }, text(2, '쓰는 중인 초안'), text(1, '안내'),
]

test('대화 읽기 코드에는 쓰기·포커스·스크롤·키 입력·클립보드·파일·네트워크 호출이 없고 상시 모드에 연결되지 않았다', () => {
  assert.doesNotMatch(source('Conversation.cs'), /SetValue|GuardedWrite|SetFocus|ScrollIntoView|\.Scroll\(|SetScrollPercent|SendKeys|SendInput|keybd_event|PostMessage|SendMessage|Clipboard|\.Invoke\(|\.Select\(\)|\bFile\.|StreamWriter|Http|Socket/)
  assert.doesNotMatch(source('Serve.cs'), /Conversation/)
})

test('역할 제목으로 메시지를 나누고 입력창·버튼·메뉴 글은 메시지에서 뺀다', { skip }, () => {
  has(measure(page([
    ...heading(2, 'You said:'), text(2, '가나다', true),
    ...heading(2, 'Claude responded: 미리보기'), text(2, '👻ab'), { d: 2, t: 'Button', n: '복사' }, text(3, '복사'),
    ...heading(2, '나의 말:'), text(2, '넷넷넷넷', true),
  ])), {
    By: 'heading', Messages: 3, User: 2, Assistant: 1, MessageChars: 10, PageChars: 17,
    Above: 1, AboveChars: 3, Visible: 1, Below: 1, BelowChars: 4, EmptyMessages: 0, Scroll: 50,
  })
})

test('틀만 있고 글이 없는 메시지를 따로 센다', { skip }, () => {
  const article = (...inner: Node[]): Node[] => [{ d: 2, t: 'Group', k: 'article' }, ...inner]
  has(measure(page([...article(), ...article(), ...article(...heading(3, 'ChatGPT의 말:'), text(3, '보임')), ...article()])), {
    By: 'article', Messages: 4, Assistant: 1, User: 0, MessageChars: 2, EmptyMessages: 3, EmptyAbove: 2, Above: 2, Visible: 1, Below: 1,
  })
})

test('본문에 있는 비슷한 문구나 모르는 제목으로 메시지를 지어내지 않는다', { skip }, () => {
  has(measure(page([{ d: 2, t: 'Text', k: 'heading', n: 'You said:' }, text(3, 'You said:'), ...heading(2, '모르는 제목')])), {
    By: 'none', Messages: 0, HiddenHeadings: 1, Headings: 0,
  })
  has(measure([{ d: 0, t: 'Document' }]), { By: 'none', PageChars: 0 })
})

// 실제 명령은 여기서 실행하지 않는다. 테스트를 돌릴 때 열려 있던 사용자의 대화를 읽게 되기 때문이다.
test('결과 출력은 수만 쓰고, 잘못된 인자면 읽기 전에 멈춘다', { skip }, () => {
  const code = source('Conversation.cs')
  const print = code.slice(code.indexOf('private static void Print('))
  assert.ok(print.length > 100)
  assert.doesNotMatch(print, /Node|\.Name|\.Address|\.Class\b/)
  assert.doesNotMatch(code.slice(0, code.indexOf('private static void Print(')), /Console\./)
  assert.equal(spawnSync(exe!, ['inspect-conversation', '--delay', 'x'], { timeout: 20_000, windowsHide: true }).status, 2)
})
