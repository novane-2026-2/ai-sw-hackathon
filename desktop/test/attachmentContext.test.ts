// 입력창 첨부 → 분석 요청의 context. 수만 전달하고, 첨부가 바뀌면 이전 제안을 버리고 다시 분석하는지 확인한다.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import nodePath from 'node:path'
import { test } from 'node:test'
import type { AnalyzeRequest } from '../src/contract'
import { MockAnalyzer } from '../src/main/analyzer'
import { asciiJson, HelperClient, resolveHelperPath } from '../src/main/helperClient'
import { attachmentContext, STABLE_MS } from '../src/main/session'
import { pollAndSettle, run, setup } from './helpers'

const desktopRoot = nodePath.resolve(__dirname, '..', '..', '..')
const source = (name: string) => readFileSync(nodePath.join(desktopRoot, 'uia-helper', name), 'utf8')
const exe = process.platform === 'win32' ? resolveHelperPath(desktopRoot) : null
const skip = exe === null ? 'GhostUia.exe 없음(npm run build 필요)' : false

let raw = ''
function classify(cases: Record<string, unknown>[]): Record<string, unknown>[] {
  const r = spawnSync(exe!, ['classify'], { input: cases.map((c) => asciiJson(c) + '\n').join(''), encoding: 'utf8', timeout: 60_000, windowsHide: true })
  assert.equal(r.status, 0)
  raw = r.stdout
  return raw.trim().split(/\r?\n/).map((l) => JSON.parse(l) as Record<string, unknown>)
}

type Node = { d: number; t: string; n?: string; c?: string; input?: boolean }
const node = (d: number, t: string, n = '', c = ''): Node => ({ d, t, n, c })
const SURFACE = 'relative composer-attachment-surface'
/** 사용자가 본 이미지 한 장: 카드 1, 이름 글 1, 이미지 1, 제거 버튼 1 */
const surface = (file: string, ...extra: Node[]): Node[] => [
  node(0, 'Group', '', SURFACE), node(1, 'Group', file), node(2, 'Image'), node(2, 'Text', file), node(1, 'Button', '파일 제거'), ...extra,
]
const body: Node[] = [
  node(0, 'Group', '', 'ComposerLayoutBody-uBBf1A'), node(1, 'Button', '파일 추가 및 기타'),
  { d: 1, t: 'Edit', input: true }, node(2, 'Text', '초안비밀.pdf'), node(1, 'Button', '심층 리서치 제거'), node(1, 'Button', '보내기'),
]
const attached = (surfaces: Node[][], over: Record<string, unknown> = {}) => ({ kind: 'attached', surfaces, body, ...over })
const counts = (cases: Record<string, unknown>[]) => classify(cases).map((r) => {
  const c = r['count'] as Record<string, number> | null
  return c && [c['Image'], c['Pdf'], c['Other']]
})

test('첨부 상자 하나를 한 번만 세고 확장자로 종류를 나눈다', { skip }, () => {
  assert.deepEqual(counts([
    attached([]), attached([surface('사진비밀.PNG')]), attached([surface('a.pdf')]), attached([surface('a.docx')]), attached([surface('a.unknownx')]),
    attached([surface('사진비밀.png'), surface('사진비밀.png'), surface('b.pdf')]),
    attached([[node(0, 'Group', '', SURFACE), node(1, 'Button', '긴 이름의 보고서.pdf 열기'), node(1, 'Text', '긴 이…고서.pdf'), node(1, 'Text', 'PDF'), node(1, 'Button', 'Remove')]]),
  ]), [[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1], [0, 0, 1], [2, 1, 0], [0, 1, 0]])
  assert.doesNotMatch(raw, /비밀|보고서/, '파일 이름이 나감')
})

test('상자와 제거 버튼의 수가 다르거나 종류를 알 수 없으면 모름이다', { skip }, () => {
  const cases = [
    attached([surface('a.png').slice(0, -1)]),                                          // 제거 버튼 없음(올리는 중)
    attached([surface('a.png', node(1, 'Button', '파일 제거'))]),                         // 한 상자에 버튼 둘
    attached([[node(0, 'Group', '', SURFACE), node(1, 'Image'), node(1, 'Button', '파일 제거')]]), // 확장자 없음
    attached([surface('a.png', node(1, 'Text', 'b.png'))]), attached([surface('a.png', node(1, 'Text', 'PDF'))]),
    attached([], { body: [...body, node(1, 'Button', '파일 1 제거')] }),                   // 상자는 없고 버튼만 있음
    attached([surface('a.png')], { body: [...body, node(1, 'Text', 'b.pdf')] }),
    attached([surface('a.png')], { stray: true }), attached([surface('a.png', node(1, 'Group', '', SURFACE))]),
  ]
  assert.deepEqual(counts(cases), cases.map(() => null))
})

test('입력창 바로 앞 형제만 세고, 대화 내용 안의 편집 칸과 조건식 클래스는 쓰지 않는다', { skip }, () => {
  const siblings = (children: string[], at: number) => ({ kind: 'siblings', children, body: at })
  assert.deepEqual(classify([
    siblings(['x', SURFACE, SURFACE, 'B'], 3), siblings([SURFACE, 'x', 'B'], 2), siblings(['B', SURFACE], 0),
    siblings(['has-[.composer-attachment-surface]:p-1', 'B'], 1), siblings(['my-composer-attachment-surface', 'B'], 1),
  ]), [{ found: [1, 2], stray: false }, { found: [], stray: true }, { found: [], stray: true }, { found: [], stray: false }, { found: [], stray: false }])
  const box = (...p: string[]) => ({ kind: 'box', path: p })
  assert.deepEqual(classify([
    box('x', 'ComposerLayoutBody-A1', 'footer-z'), box('x', 'has-[.ComposerLayoutBody]'), box('ComposerLayoutBody-A1', 'transcriptContent-b'), box('x'),
  ]).map((r) => r['index']), [1, -1, -1, -1])
})

test('바뀌지 않았으면 다시 읽지 않고, 모름이면 1초에 한 번까지만 다시 본다', { skip }, () => {
  const c = (same: boolean, known: boolean, age: number) => ({ kind: 'reread', same, known, age })
  assert.deepEqual(classify([c(true, true, 60_000), c(false, true, 0), c(true, false, 250), c(true, false, 1000)]).map((r) => r['read']), [false, true, false, true])
})

test('첨부 읽기 코드에는 쓰기·클릭·파일·네트워크 호출이 없고 ChatGPT 앱에서만 켜진다', () => {
  assert.doesNotMatch(source('AttachmentWatch.cs'), /SetValue|SetFocus|SendKeys|SendInput|PostMessage|SendMessage|Clipboard|\.Invoke\(|\bFile\.|Stream|Http|Socket|Console\./)
  const targets = source('Targets.cs')
  assert.equal(targets.match(/ReadsAttachments = true/g)?.length, 1)
  assert.ok(targets.indexOf('ReadsAttachments = true') > targets.indexOf('new("chatgpt-app"'))
})

test('도우미 응답: 수만 옮기고, 없거나 형식이 다르면 모름으로 본다', async () => {
  const script = `require('readline').createInterface({input:process.stdin}).on('line',l=>{const q=JSON.parse(l);const a=[{image:1,pdf:0,other:0,name:'비밀.png'},{image:-1,pdf:0,other:0},null,undefined][q.id-1];
    process.stdout.write(JSON.stringify({id:q.id,ok:true,targetId:'t',target:'chatgpt-app',platform:'chatgpt',text:'x',empty:false,placeholder:false,canApply:true,composing:null,attachments:a})+'\\n')})`
  const h = new HelperClient(process.execPath, ['-e', script])
  try {
    const got = []
    for (let i = 0; i < 4; i++) { const r = await h.capture(); got.push(r.ok ? r.attachments : 'fail') }
    assert.deepEqual(got, [{ image: 1, pdf: 0, other: 0 }, null, null, null])
  } finally { h.dispose() }
})

test('context 는 이미지나 PDF 가 확실할 때만 정해진 형식으로 만든다', () => {
  assert.equal(attachmentContext({ image: 1, pdf: 0, other: 0 }), 'ghost-attachment:image=1,pdf=0')
  assert.equal(attachmentContext({ image: 2, pdf: 1, other: 3 }), 'ghost-attachment:image=2,pdf=1')
  for (const none of [null, { image: 0, pdf: 0, other: 0 }, { image: 0, pdf: 0, other: 1 }]) assert.equal(attachmentContext(none), '')
})

class Recorder extends MockAnalyzer {
  readonly seen: AnalyzeRequest[] = []
  constructor() { super(0) }
  override async analyze(req: AnalyzeRequest, signal?: AbortSignal) { this.seen.push(req); return super.analyze(req, signal) }
}
const one = { image: 1, pdf: 0, other: 0 }
const none = { image: 0, pdf: 0, other: 0 }

test('첨부를 붙이거나 지우면 글이 같아도 이전 제안을 버리고 안정된 뒤 다시 분석한다', async () => {
  const analyzer = new Recorder()
  const { target, session, advance } = setup({ analyzer })
  target.attach('composer', none)
  const settle = async () => { await pollAndSettle(session); advance(STABLE_MS); return pollAndSettle(session) }
  const first = await settle()
  assert.deepEqual(analyzer.seen.map((r) => r.context), [''])
  const suggested = (await run(session, { type: 'review', draftId: first.draft!.draftId, revision: first.draft!.revision, choiceId: 'body', remote: false })).state
  const old = suggested.analysis!.suggestionId!
  assert.ok(old)

  target.attach('composer', one)
  const changed = await pollAndSettle(session)
  assert.equal(changed.draft!.draftId, first.draft!.draftId)
  assert.equal(changed.draft!.revision, first.draft!.revision + 1)
  assert.equal(changed.analysis, null)
  const denied = await run(session, { type: 'apply', suggestionId: old, draftId: first.draft!.draftId, revision: first.draft!.revision })
  assert.equal('code' in denied.receipt && denied.receipt.code, 'STALE')
  assert.equal(target.writes, 0)
  await pollAndSettle(session)
  assert.equal(analyzer.seen.length, 2, '700ms 전에는 분석하지 않는다')
  await settle()
  assert.equal(analyzer.seen.at(-1)!.context, 'ghost-attachment:image=1,pdf=0')
  assert.equal(analyzer.seen.at(-1)!.text, first.draft!.text)

  const n = analyzer.seen.length
  await settle()
  assert.equal(analyzer.seen.length, n, '바뀌지 않으면 다시 분석하지 않는다')
  target.attach('composer', none)
  await settle()
  assert.deepEqual([analyzer.seen.length, analyzer.seen.at(-1)!.context], [n + 1, ''])
})

test('없음과 모름 사이에서는 제안을 버리지 않고, 붙어 있던 첨부를 모르게 되면 비운다', async () => {
  const analyzer = new Recorder()
  const { target, session, advance } = setup({ analyzer })
  target.attach('composer', none)
  const a = await pollAndSettle(session)
  target.attach('composer', null)
  assert.equal((await pollAndSettle(session)).draft!.revision, a.draft!.revision)
  target.attach('composer', one)
  await pollAndSettle(session)
  target.attach('composer', null)
  assert.equal((await pollAndSettle(session)).draft!.revision, a.draft!.revision + 2)
  advance(STABLE_MS)
  await pollAndSettle(session)
  assert.equal(analyzer.seen.at(-1)!.context, '')
})

test('질문(ask)의 context 는 비워 두고, 첨부가 바뀐 뒤에도 되돌리기는 된다', async () => {
  const analyzer = new Recorder()
  const { target, session } = setup({ analyzer })
  target.attach('composer', one)
  const s = await pollAndSettle(session)
  await run(session, { type: 'ask', text: 'MCP는 언제 쓰면 좋아?', remote: false })
  assert.equal(analyzer.seen.at(-1)!.context, '')
  const back = await run(session, { type: 'review', draftId: s.draft!.draftId, revision: s.draft!.revision, choiceId: 'body', remote: false })
  assert.equal(analyzer.seen.at(-1)!.context, 'ghost-attachment:image=1,pdf=0')
  const kept = await run(session, { type: 'keep', draftId: session.getState().draft!.draftId, revision: 1 })
  assert.deepEqual(kept.receipt, { ok: true })
  const applied = await run(session, { type: 'apply', suggestionId: back.state.analysis?.suggestionId ?? kept.state.analysis!.suggestionId!, draftId: s.draft!.draftId, revision: s.draft!.revision })
  assert.ok(applied.state.undoId, JSON.stringify(applied.receipt))
  target.attach('composer', none)
  const after = await pollAndSettle(session)
  assert.equal(after.undoId, applied.state.undoId)
  await run(session, { type: 'undo', undoId: after.undoId! })
  assert.equal(target.textOf('composer'), s.draft!.text)
})

test('첨부만 바꿔 통과한 것은 직접 고친 것으로 세지 않는다', async () => {
  const { target, session } = setup()
  target.attach('composer', none)
  const s = await pollAndSettle(session)
  await run(session, { type: 'review', draftId: s.draft!.draftId, revision: 1, choiceId: null, remote: false })
  const b = (session as unknown as { bound: { textRev: number; coachedRev: number } }).bound
  target.attach('composer', one)
  await pollAndSettle(session)
  assert.deepEqual([b.coachedRev, b.textRev], [1, 1])
  target.type('composer', '대학 신입생에게 보낼 동아리 환영 문자를 존댓말로 두 문장 써줘.')
  await pollAndSettle(session)
  assert.equal(b.textRev, 3)
})
