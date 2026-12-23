// inspect(다른 앱 조사)는 확인만 하고, 쓰기는 허용 목록과 GuardedWrite 를 거친 것만 되는지 확인한다.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { resolveHelperPath } from '../src/main/helperClient'

const desktopRoot = path.resolve(__dirname, '..', '..', '..')
const helperDir = path.join(desktopRoot, 'uia-helper')
const source = (name: string) => readFileSync(path.join(helperDir, name), 'utf8')

test('inspect 코드에는 쓰기·포커스 이동·키 입력·클립보드 호출이 없다', () => {
  assert.doesNotMatch(source('Inspect.cs'), /SetValue|GuardedWrite|SetFocus|SendKeys|SendInput|keybd_event|PostMessage|SendMessage|Clipboard|\.Invoke\(|\.Select\(|File\.(Write|Append)/)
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
  assert.doesNotMatch(source('Serve.cs'), /Inspect/)
})

const exe = process.platform === 'win32' ? resolveHelperPath(desktopRoot) : null
test('실제 GhostUia.exe inspect: 정해진 항목만 보여 주고 주소·경로는 없다', { skip: exe === null ? 'GhostUia.exe 없음(npm run build 필요)' : false }, () => {
  // 지금 포커스된 요소를 본다. 실패해도 출력 내용은 보여 주지 않는다.
  const r = spawnSync(exe!, ['inspect', '--delay', '0'], { encoding: 'utf8', timeout: 20_000, windowsHide: true })
  assert.ok(r.status === 0 || r.status === 3, `종료 코드 ${r.status}`)
  if (r.status === 3) return
  const labels = r.stdout.split(/\r?\n/).filter((l) => l.startsWith('  ')).map((l) => l.trim().split(':')[0])
  assert.ok(labels.join() === '프로세스,서명자,웹 호스트,요소 종류,AutomationId,ClassName,읽기,쓰기', '항목이 다름(도우미가 옛 버전이면 npm run build)')
  assert.ok(!r.stdout.includes('://') && !/[A-Za-z]:\\/.test(r.stdout), '주소나 경로가 보임')
})
