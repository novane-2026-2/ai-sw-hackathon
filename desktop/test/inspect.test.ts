// inspect(다른 앱 조사)는 확인만 하고, 쓰기는 허용 목록과 GuardedWrite 를 거친 것만 되는지 확인한다.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { asciiJson, resolveHelperPath } from '../src/main/helperClient'

const desktopRoot = path.resolve(__dirname, '..', '..', '..')
const helperDir = path.join(desktopRoot, 'uia-helper')
const source = (name: string) => readFileSync(path.join(helperDir, name), 'utf8')

test('inspect 코드에는 쓰기·포커스 이동·키 입력·클립보드 호출이 없다', () => {
  assert.doesNotMatch(source('Inspect.cs') + source('InputClues.cs') + source('Composer.cs'), /SetValue|GuardedWrite|SetFocus|SendKeys|SendInput|keybd_event|PostMessage|SendMessage|Clipboard|\.Invoke\(|\.Select\(|File\.(Write|Append)|ScrollIntoView/)
})

test('쓰기는 GuardedWrite 한 곳뿐이고 직접 적용이 열린 대상은 확인을 마친 네 곳뿐이다', () => {
  const all = readdirSync(helperDir).filter((f) => f.endsWith('.cs')).map(source).join('\n')
  assert.equal(all.match(/\.SetValue\(/g)?.length, 1)
  assert.equal(all.match(/new Target\(/g)?.length, 1, '쓰기 대상은 ResolveFocused 에서만 만든다')
  const uia = source('Uia.cs')
  // 쓰기 직전에도 대상 확인(⓪·②)과 원문 확인(④)이 SetValue 앞에 있어야 한다.
  const guarded = uia.slice(uia.indexOf('WriteOutcome GuardedWrite('))
  const order = ['if (!t.MayWrite(out string denied))', 'Automation.Compare(focused, t.Element)', 'Identify(t.Element)', 'web?.url ?? "", t.Address', 'Same(cur.Text, expected)', 'vp.SetValue(to)'].map((s) => guarded.indexOf(s))
  assert.ok(order.every((n, i) => n > (order[i - 1] ?? -1)), order.join())
  assert.deepEqual([...source('Targets.cs').matchAll(/new\("([^"]+)", "[^"]+", "[^"]+"\)/g)].map((m) => m[1]), ['chatgpt-web', 'claude-web', 'claude-app', 'chatgpt-app'])
  assert.doesNotMatch(source('Serve.cs'), /Inspect|InputClues/)
})

const exe = process.platform === 'win32' ? resolveHelperPath(desktopRoot) : null
const skip = exe === null ? 'GhostUia.exe 없음(npm run build 필요)' : false

// 실제 inspect 는 여기서 끝까지 실행하지 않는다. 테스트를 돌릴 때 열려 있던 사용자의 화면을 읽게 되기 때문이다.
test('잘못된 인자면 읽기 전에 멈춘다', { skip }, () => {
  assert.equal(spawnSync(exe!, ['inspect', '--delay', 'x'], { timeout: 20_000, windowsHide: true }).status, 2)
})

type Item = { t: string; k?: string; i?: string; c?: string; n?: string }
type Level = { e: Item; before?: Item[]; after?: Item[]; buttons?: Item[] }
function clues(name: string, levels: Level[], edits = 1, index = 0): string[] {
  const r = spawnSync(exe!, ['classify'], { input: asciiJson({ kind: 'clues', name, edits, index, levels }) + '\n', encoding: 'utf8', timeout: 60_000, windowsHide: true })
  assert.equal(r.status, 0)
  return JSON.parse(r.stdout) as string[]
}

test('주변 구조는 종류·식별자·클래스·버튼 뜻만 보여 주고 이름은 내보내지 않는다', { skip }, () => {
  const out = clues('비밀 대화 글', [
    { e: { t: 'Group', k: '그룹', i: 'thread-0123456789abcdef', c: 'edit-box', n: '비밀 제목' }, before: [{ t: 'Text', n: '비밀 앞' }], after: [{ t: 'Text', n: '비밀 뒤' }],
      buttons: [{ t: 'Button', n: '취소' }, { t: 'Button', n: '보내기', i: 'send' }, { t: 'Button', n: '비밀 버튼' }] },
    { e: { t: 'Group', k: '기본', i: 'https://chatgpt.com/c/1' }, buttons: [{ t: 'Button', n: 'Save' }, { t: 'Button', n: '받아쓰기' }] },
  ], 2, 0).join('\n')
  assert.doesNotMatch(out, /비밀|:\/\/|0123456789abcdef/)
  for (const s of ['안내 문구와 다름', '1번째 / 전체 2개', 'edit-box', '취소', '전송 (AutomationId "send")', '저장', '음성', '다른 버튼 1개']) assert.ok(out.includes(s), s)
})

test('안내 문구는 같은지만 표시한다', { skip }, () => {
  const line = (name: string) => clues(name, [])[0]!
  assert.match(line('무엇이든 요청하세요'), /쓰기를 허용한 문구와 같음/)
  assert.ok(clues('', [], 0, -1).includes('ProseMirror 편집 칸: 셀 수 없음 (문서에서 지금 입력창을 찾지 못함)'), '못 찾았으면 0개라고 하지 않는다')
  assert.match(line('Ask anything…'), /알려진 다른 안내 문구와 같음/)
  assert.match(line(''), /비어 있음/)
  assert.match(line('무엇이든 요청하세요. 수정'), /안내 문구와 다름/)
})
