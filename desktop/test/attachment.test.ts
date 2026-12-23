// inspect-attachment(첨부 조사): 읽기만 하는지, 입력창 첨부와 이전 첨부를 가르는지, 이름을 내보내지 않는지 합성 트리로 확인한다.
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

type Node = { d: number; t: string; k?: string; c?: string; n?: string; input?: boolean }
type Found = Record<string, number | string | null>
let raw = ''
function measure(nodes: Node[]): Found {
  const r = spawnSync(exe!, ['classify'], { input: asciiJson({ kind: 'attachment', nodes }) + '\n', encoding: 'utf8', timeout: 60_000, windowsHide: true })
  assert.equal(r.status, 0)
  raw = r.stdout
  return JSON.parse(raw) as Found
}
function has(actual: Found, expected: Found) {
  for (const [k, v] of Object.entries(expected)) assert.equal(actual[k], v, k)
}

const text = (d: number, n: string): Node => ({ d, t: 'Text', n })
const button = (d: number, n: string): Node => ({ d, t: 'Button', n })
const card = (d: number, n: string): Node[] => [{ d, t: 'Group', n }, text(d + 1, n), text(d + 1, 'PDF')]
const user: Node[] = [{ d: 2, t: 'Text', c: 'sr-only', n: '나의 말:' }, text(3, '나의 말:')]
const answer: Node[] = [{ d: 2, t: 'Text', c: 'sr-only', n: 'ChatGPT의 말:' }, text(3, 'ChatGPT의 말:'), text(2, '답변')]
const menu: Node[] = [{ d: 0, t: 'Document' }, { d: 1, t: 'Group', k: '탐색' }, button(2, '메뉴비밀.pdf 옵션')]
const main: Node = { d: 1, t: 'Group', k: '기본' }
const input = (d: number): Node[] => [{ d, t: 'Edit', input: true, n: '초안비밀.docx' }, text(d + 1, '초안비밀.docx')]
// 입력 영역이 묶음으로 나뉜 화면과, 메시지와 나란히 놓인 화면
const boxed = (messages: Node[], files: Node[]): Node[] => [...menu, main, ...messages, { d: 2, t: 'Group' }, ...files, ...input(3), button(3, '파일 추가 및 기타')]
const flat = (messages: Node[], files: Node[]): Node[] => [...menu, main, ...messages, ...files, ...input(2)]

test('첨부 조사 코드에는 쓰기·클릭·포커스·파일·네트워크 호출이 없고 상시 모드에 연결되지 않았다', () => {
  const code = source('Attachment.cs')
  assert.doesNotMatch(code, /SetValue|GuardedWrite|SetFocus|SendKeys|SendInput|PostMessage|SendMessage|Clipboard|Invoke|\bFile\.|Stream|Http|Socket|Process\.|AutomationElement/)
  assert.doesNotMatch(source('Serve.cs'), /\bAttachment\./) // 앱은 수만 세는 AttachmentWatch 를 쓴다
  const print = code.slice(code.indexOf('private static void Print('))
  assert.ok(print.length > 100)
  assert.doesNotMatch(print, /Sign\b|\.Name|nodes/)
  assert.doesNotMatch(code.slice(0, code.indexOf('private static void Print(')), /Console\./)
})

test('입력창 첨부, 이전 메시지 첨부, AI 답변의 파일을 따로 센다', { skip }, () => {
  const before = [...user, ...card(2, '이전비밀.docx'), ...answer, ...card(2, '답변비밀.xlsx')]
  has(measure(boxed(before, [...card(3, '지금비밀.pdf'), button(3, 'Remove file 1: 지금비밀.pdf'), { d: 3, t: 'Image', n: '그림비밀.PNG' }, button(3, '파일 2 제거')])), {
    Composer: 2, ComposerExts: 'pdf 1, png 1', Cards: 1, Images: 1, Removes: 2, Sent: 1, SentExts: 'docx 1', InAnswers: 1, Unplaced: 0,
  })
  assert.doesNotMatch(raw, /비밀/, '파일 이름이 나감')
  has(measure(boxed([...before, ...user, ...card(2, 'b.pdf')], [])), { Composer: 0, ComposerExts: '', Sent: 2, SentExts: 'docx 1, pdf 1' })
})

test('가를 수 없으면 알 수 없음이고, 제거 버튼이 모두 있을 때만 입력창 첨부로 본다', { skip }, () => {
  const sent = [...user, ...card(2, 'a.pdf')]
  has(measure(flat(sent, [])), { Composer: null, Sent: null, Unplaced: 1 })
  has(measure(flat(sent, [...card(2, 'b.pdf'), button(2, '파일 1 제거')])), { Composer: null, Unplaced: 2 })
  has(measure(flat([...user, text(2, '질문'), ...answer], [...card(2, 'b.pdf'), button(2, '파일 1 제거')])), { Composer: 1, ComposerExts: 'pdf 1' })
  // 새 대화이거나 메시지를 못 알아본 화면
  has(measure(boxed([], card(3, 'b.pdf'))), { Composer: null, Sent: null })
  has(measure(boxed([], [...card(3, 'b.pdf'), button(3, '파일 1 제거')])), { Composer: 1, Sent: null })
  // 이전 메시지 수정 칸
  has(measure([...boxed(user, card(3, 'b.pdf')), ...answer]), { Composer: null })
  has(measure([{ d: 0, t: 'Document' }]), { Composer: null })
})

test('설명 없는 이미지와 제거 버튼은 추측하지 않고, 같은 파일을 두 번 세지 않는다', { skip }, () => {
  const talk = [...user, text(2, '질문'), ...answer]
  has(measure(boxed(talk, [{ d: 3, t: 'Image' }])), { Composer: null, Images: 1 })
  has(measure(boxed(talk, [button(3, 'Remove')])), { Composer: null, OtherRemoves: 1 })
  has(measure(boxed(talk, [text(3, '아주긴…pdf'), button(3, '심층 리서치')])), { Composer: 0 })
  has(measure(boxed(talk, [button(3, '긴이름.pdf'), text(3, '긴이….pdf'), text(3, 'PDF'), button(3, 'Remove')])), { Composer: 1, ComposerExts: 'pdf 1' })
  has(measure(boxed(talk, [...card(3, 'a.pdf'), ...card(3, 'a.pdf')])), { Composer: 2, ComposerExts: 'pdf 2' })
  has(measure(boxed(talk, [button(3, '보고서'), text(4, '보고서'), text(4, 'PDF')])), { Composer: 1, ComposerExts: 'pdf 1' })
})

test('목록에 없는 확장자와 이름 일부는 내보내지 않고, 본문에 적힌 파일 이름은 첨부로 세지 않는다', { skip }, () => {
  has(measure(boxed([...user, text(2, 'main.py'), ...answer, text(2, 'main.py')], [{ d: 3, t: 'Group', n: 'kim.secretname' }, button(3, 'Remove file 1: kim.secretname')])), {
    Composer: 1, ComposerExts: '', Sent: 0, Unplaced: 1, InAnswers: 0,
  })
  assert.doesNotMatch(raw, /secret|kim/)
})

// 실제 명령은 여기서 끝까지 실행하지 않는다. 테스트를 돌릴 때 열려 있던 사용자의 화면을 읽게 되기 때문이다.
test('잘못된 인자면 읽기 전에 멈춘다', { skip }, () => {
  assert.equal(spawnSync(exe!, ['inspect-attachment', '--delay', 'x'], { timeout: 20_000, windowsHide: true }).status, 2)
})
