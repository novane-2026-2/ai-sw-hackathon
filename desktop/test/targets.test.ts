// 허용 대상 목록(uia-helper/Targets.cs)과 빈 입력창 판정. 실제 GhostUia.exe 의 판단 코드를 화면 없이 부른다.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdtempSync, openSync, closeSync, readFileSync, readSync, rmSync, writeSync } from 'node:fs'
import os from 'node:os'
import nodePath from 'node:path'
import { test } from 'node:test'
import { asciiJson, resolveHelperPath } from '../src/main/helperClient'
import { KNOWN_PLACEHOLDERS, isBlankOrPlaceholder } from '../src/main/session'
import { pollAndSettle, run, setup } from './helpers'

const desktopRoot = nodePath.resolve(__dirname, '..', '..', '..')
const exe = process.platform === 'win32' ? resolveHelperPath(desktopRoot) : null
const skip = exe === null ? 'GhostUia.exe 없음(npm run build 필요)' : false

type Case = Record<string, unknown>
type Judged = { reuse?: boolean; verdict?: string; target?: string | null; platform?: string; mayWrite?: boolean; reason?: string; empty?: boolean; placeholder?: boolean }
function classify(cases: Case[]): Judged[] {
  const r = spawnSync(exe!, ['classify'], { input: cases.map((c) => asciiJson(c) + '\n').join(''), encoding: 'utf8', timeout: 60_000, windowsHide: true })
  assert.equal(r.status, 0)
  return r.stdout.trim().split(/\r?\n/).map((l) => JSON.parse(l) as Judged)
}

const EDIT = { kind: 'target', controlType: 'ControlType.Edit', className: 'tiptap ProseMirror' }
const claudeWeb: Case = { ...EDIT, process: 'chrome', url: 'https://claude.ai/chat/abc', automationId: 'box' }
const claudeApp: Case = { ...EDIT, process: 'claude', url: 'https://claude.ai/chat/abc', automationId: 'box', signer: 'Anthropic, PBC' }
const chatgptApp: Case = { ...EDIT, process: 'ChatGPT', automationId: '', name: '무엇이든 요청하세요', signer: 'OpenAI OpCo, LLC' }
const chatgptWeb: Case = { kind: 'target', process: 'chrome', url: 'https://chatgpt.com/c/abc' }
const without = (c: Case, key: string): Case => Object.fromEntries(Object.entries(c).filter(([k]) => k !== key))

test('허용 대상 네 곳은 모두 직접 적용할 수 있다', { skip }, () => {
  assert.deepEqual(classify([chatgptWeb, claudeWeb, claudeApp, chatgptApp]).map((r) => [r.target, r.platform, r.mayWrite]), [
    ['chatgpt-web', 'chatgpt', true], ['claude-web', 'claude', true], ['claude-app', 'claude', true], ['chatgpt-app', 'chatgpt', true],
  ])
})

test('ChatGPT 앱은 구조를 못 읽으면 이름이 확인된 안내 문구와 같을 때만 쓰고, 아니면 읽기와 복사만 된다', { skip }, () => {
  const named = (name: string): Case => ({ ...chatgptApp, name })
  const r = classify([without(chatgptApp, 'name'), named(''), named('메시지 편집'), named('무엇이든 물어보세요'), named('무엇이든 요청하세요. 수정'), named('무엇이든\u00A0요청하세요 ')])
  assert.deepEqual(r.map((x) => [x.target, x.mayWrite]), [...Array(5).fill(['chatgpt-app', false]), ['chatgpt-app', true]])
})

// 사용자가 실제 앱에서 본 대화 아래 입력창(B)의 단서로 만든 합성 구조. 단계 수는 실제와 다를 수 있다.
const EDIT_RULE = 'has-[.user-message-edit]:hidden'
const layout = (over: Case = {}): Case => ({
  path: [{ c: 'ProseMirror' }, { c: 'relative' }, { c: `flex ComposerLayoutBody-uBBf1A ${EDIT_RULE}` }, { c: 'footer-A8ZvKV' }, { c: `thread ${EDIT_RULE}` }],
  complete: true, box: ['파일 추가 및 기타', '받아쓰기', '보내기'], around: ['파일 추가 및 기타', '받아쓰기', '보내기'], ...over,
})
const path = (...classes: string[]) => layout({ path: [{ c: 'ProseMirror' }, ...classes.map((c) => ({ c }))] })
const inTalk = (structure: Case): Case => ({ ...chatgptApp, name: 'ChatGPT와 채팅', ...structure })
const mayWrite = (cases: Case[]) => classify(cases).map((r) => r.mayWrite)

test('ChatGPT 앱: 구조가 모두 확인된 대화 아래 입력창은 이름이 달라도 쓸 수 있다', { skip }, () => {
  assert.deepEqual(mayWrite([
    inTalk(layout()), inTalk({ ...layout(), name: '' }),
    inTalk(path('ComposerLayoutBody-zzz999', 'footer-zzz999')), // 뒤의 무작위 글자는 비교하지 않는다
    inTalk(layout({ box: ['Add files and more', 'Send prompt'], around: [] })),
  ]), [true, true, true, true])
})

test('ChatGPT 앱: 조건이 하나라도 없거나 못 읽으면 복사만 된다', { skip }, () => {
  const cases = [
    inTalk({}), inTalk(layout({ complete: false })),
    inTalk(path('footer-a')), inTalk(path('ComposerLayoutBody-a')), inTalk(path('footer-a', 'ComposerLayoutBody-a')), // 아래 영역이 상자 밖에 있어야 한다
    inTalk(path('MyComposerLayoutBody-a', 'footer-a')), inTalk(path('ComposerLayoutBody-a', 'page-footer-a')),
    inTalk(path('has-[.ComposerLayoutBody-a]', 'footer-a')), inTalk(path('ComposerLayoutBody-a', 'hover:footer-a')),
    inTalk(path(...Array<string>(10).fill('x'), 'ComposerLayoutBody-a', 'footer-a')), // 가까운 부모가 아니다
    inTalk(path('ComposerLayoutBody-a', 'footer-a', 'transcriptContent-a')), // 대화 안의 편집 칸
    inTalk(layout({ box: [] })), inTalk(layout({ box: ['보내기'] })), // 버튼이 없는 칸
    inTalk(layout({ box: ['파일 추가', '음성 모드 시작'] })), inTalk(layout({ box: ['파일 추가', '응답 중지'] })), // 빈 칸, 답변 생성 중
    inTalk(layout({ box: ['파일 추가', '보내기.pdf'] })), inTalk(layout({ box: ['파일 추가', '보내기 자료 제거'] })), // 첨부 파일 이름
  ]
  assert.deepEqual(mayWrite(cases), cases.map(() => false))
})

test('ChatGPT 앱: 수정 칸 표시가 보이면 새 채팅 문구와 같아도 거부하고, 조건식 클래스는 무시한다', { skip }, () => {
  const edits = [
    layout({ around: ['취소'] }), layout({ box: ['파일 추가', '보내기', '저장'] }), layout({ around: ['Cancel'] }), layout({ around: ['Save'] }),
    path('ComposerLayoutBody-a', 'footer-a', 'user-message-edit'), path('ComposerLayoutBody-a user-message-edit-x', 'footer-a'),
  ]
  assert.deepEqual(classify(edits.map((e) => ({ kind: 'composer', ...e }))).map((r) => r.verdict), edits.map(() => 'Edit'))
  assert.deepEqual(mayWrite([...edits.map(inTalk), ...edits.map((e) => ({ ...chatgptApp, ...e }))]), Array(edits.length * 2).fill(false))
  // 새 채팅: 문구가 같으면 구조를 못 읽거나 조건이 없어도 지금처럼 된다.
  assert.deepEqual(mayWrite([chatgptApp, { ...chatgptApp, ...path(EDIT_RULE) }, { ...chatgptApp, ...layout({ box: [], around: [] }) }]), [true, true, true])
})

test('구조는 입력창이 바뀔 때만 다시 읽고, 쓰기 직전에는 항상 새로 읽는다', { skip }, () => {
  const c = (sameName: boolean, sameEmpty: boolean, allowed: boolean, age: number): Case => ({ kind: 'reuse', sameName, sameEmpty, allowed, age })
  assert.deepEqual(classify([c(true, true, true, 60_000), c(true, true, false, 250), c(true, true, false, 1000), c(false, true, true, 0), c(true, false, true, 0)]).map((r) => r.reuse),
    [true, true, false, false, false])
  const uia = readFileSync(nodePath.join(desktopRoot, 'uia-helper', 'Uia.cs'), 'utf8')
  const guarded = uia.slice(uia.indexOf('WriteOutcome GuardedWrite('), uia.indexOf('DraftRead ReadDraft('))
  assert.match(guarded, /t\.MayWrite\(out string denied\)/)
  assert.doesNotMatch(guarded, /MayShowApply|_shown/)
})

test('ChatGPT 앱: 구조가 맞아도 서명과 입력창 종류가 다르면 거부한다', { skip }, () => {
  const good = inTalk(layout())
  assert.deepEqual(classify([{ ...good, signer: 'Someone' }, without(good, 'signer'), { ...good, process: 'other' }, { ...good, className: 'x' }]).map((r) => r.target), [null, null, null, null])
})

test('하나라도 다르거나 확인할 수 없으면 거부한다', { skip }, () => {
  const bad: Case[] = [
    // 브라우저: 주소
    { ...chatgptWeb, url: 'http://chatgpt.com/' }, { ...chatgptWeb, url: 'https://chatgpt.com.evil.example/' },
    { ...chatgptWeb, url: 'https://evil.example/chatgpt.com' }, without(chatgptWeb, 'url'), { ...chatgptWeb, process: 'msedge' },
    { ...claudeWeb, url: 'https://support.claude.ai/' }, { ...claudeWeb, url: 'https://claude.ai.evil.example/' }, without(claudeWeb, 'url'),
    // 앱: 서명자와 호스트
    without(claudeApp, 'signer'), { ...claudeApp, signer: 'Anthropic' }, { ...claudeApp, signer: 'OpenAI OpCo, LLC' },
    without(claudeApp, 'url'), { ...claudeApp, url: 'https://chatgpt.com/' }, { ...claudeApp, process: 'claude-helper' },
    without(chatgptApp, 'signer'), { ...chatgptApp, signer: 'Anthropic, PBC' }, { ...chatgptApp, url: 'https://evil.example/' },
    // 메시지 입력창이 아닌 칸
    { ...claudeWeb, automationId: 'search' }, { ...claudeApp, className: 'ProseMirrorLike' }, { ...chatgptApp, controlType: 'ControlType.Document' },
  ]
  classify(bad).forEach((r, i) => {
    assert.equal(r.target, null, JSON.stringify(bad[i]))
    assert.ok(r.reason && !r.reason.includes('://'), '이유는 있고 주소는 없다')
  })
})

test('이름만 같은 다른 프로그램은 실제 파일 서명으로 거부한다', { skip }, () => {
  const dir = mkdtempSync(nodePath.join(os.tmpdir(), 'ghost-sign-'))
  try {
    const unsigned = nodePath.join(dir, 'claude.exe')
    copyFileSync(exe!, unsigned) // 서명 없는 프로그램
    const other = nodePath.join(dir, 'ChatGPT.exe')
    copyFileSync(process.execPath, other) // 다른 회사가 서명한 프로그램
    const tampered = nodePath.join(dir, 'tampered.exe')
    copyFileSync(process.execPath, tampered) // 서명은 붙어 있지만 내용이 바뀐 프로그램
    const fd = openSync(tampered, 'r+')
    const b = Buffer.alloc(1)
    readSync(fd, b, 0, 1, 0x5000)
    writeSync(fd, Buffer.from([b[0]! ^ 0xff]), 0, 1, 0x5000)
    closeSync(fd)
    const r = classify([
      { ...without(claudeApp, 'signer'), file: unsigned }, { ...without(chatgptApp, 'signer'), file: other },
      { ...without(chatgptApp, 'signer'), file: tampered }, { ...without(claudeApp, 'signer'), file: nodePath.join(dir, 'none.exe') },
    ])
    assert.deepEqual(r.map((x) => x.target), [null, null, null, null])
    assert.match(r[0]!.reason!, /서명을 확인할 수 없습니다/)
    assert.match(r[1]!.reason!, /서명자가 다릅니다/)
    assert.match(r[2]!.reason!, /서명을 확인할 수 없습니다/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('빈 입력창 안내 문구는 도우미와 main 모두 빈 글로 본다', { skip }, () => {
  const src = readFileSync(nodePath.join(desktopRoot, 'uia-helper', 'Targets.cs'), 'utf8')
  const block = /Placeholders =\s*\{([\s\S]*?)\};/.exec(src)![1]!
  assert.deepEqual([...block.matchAll(/"([^"]+)"/g)].map((m) => m[1]), [...KNOWN_PLACEHOLDERS], '두 목록이 같아야 한다')
  const shown = [...KNOWN_PLACEHOLDERS, 'Reply to Claude...', 'Reply to Claude…', '\u200B메시지를 입력하세요…\n']
  classify(shown.map((text) => ({ kind: 'empty', text }))).forEach((r, i) => {
    assert.deepEqual(r, { empty: true, placeholder: true }, shown[i])
    assert.ok(isBlankOrPlaceholder(shown[i]!), shown[i])
  })
  // 목록에 없어도 요소 이름과 같으면 안내 문구다. 사용자가 쓴 글은 그대로 둔다.
  assert.deepEqual(classify([
    { kind: 'empty', text: 'Write your prompt', name: 'Write your prompt' }, { kind: 'empty', text: '\n' },
    { kind: 'empty', text: 'Reply to Claude in English', name: 'Write your prompt' },
  ]), [{ empty: true, placeholder: true }, { empty: true, placeholder: false }, { empty: false, placeholder: false }])
  assert.ok(!isBlankOrPlaceholder('Reply to Claude in English'))
})

test('--target 은 roundtrip·replace 에서 새 대상 세 곳만 받는다', { skip }, () => {
  const code = (...args: string[]) => spawnSync(exe!, args, { timeout: 20_000, windowsHide: true }).status
  const text = ['--expect', 'ghost-test-원문', '--to', 'ghost-test-새글']
  assert.equal(code('replace', '--delay', '0', '--target', 'chatgpt-web', ...text), 2)
  assert.equal(code('replace', '--delay', '0', '--target', 'notepad', ...text), 2)
  assert.equal(code('read', '--delay', '0', '--target', 'claude-app'), 2)
  assert.equal(code('undo', '--delay', '0', '--target', 'claude-app', ...text), 2)
  assert.equal(code('roundtrip', '--delay', '0', '--target'), 2)
})

test('복사만 되는 입력창: 분석 요청에 서비스가 실리고 Allow 는 막히며 복사는 된다', async () => {
  const { session, target, copied } = setup({ canApply: false })
  target.addField({ id: 'claude', text: '이 PPT 좀 줄여줘.', canApply: false, place: 'claude-app' })
  target.focus('claude')
  const d = (await pollAndSettle(session)).draft!
  assert.equal(d.platform, 'claude')
  assert.equal(d.canApply, false)
  const a = (await run(session, { type: 'review', draftId: d.draftId, revision: 1, choiceId: 'body', remote: false })).state.analysis!
  const ref = { suggestionId: a.suggestionId!, draftId: a.draftId, revision: a.revision }
  const r = (await run(session, { type: 'apply', ...ref })).receipt
  assert.equal('code' in r && r.code, 'COPY_ONLY')
  assert.deepEqual((await run(session, { type: 'copy', ...ref })).receipt, { ok: true })
  assert.deepEqual(copied, [a.rewrite])
  assert.equal(target.textOf('claude'), '이 PPT 좀 줄여줘.')
})
