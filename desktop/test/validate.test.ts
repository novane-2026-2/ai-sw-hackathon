import assert from 'node:assert/strict'
import { test } from 'node:test'
import { sameDrive } from '../src/main/fileUrl'
import { MockAnalyzer } from '../src/main/analyzer'
import { isValidAnalysis, parseCommand } from '../src/main/validate'
import type { AnalyzeRequest } from '../src/contract'

test('apply 는 suggestionId·draftId·revision 만 받는다(새 문자열 끼워 넣기 거부)', () => {
  assert.ok(parseCommand({ type: 'apply', suggestionId: 's1', draftId: 'd1', revision: 1 }))
  assert.equal(parseCommand({ type: 'apply', suggestionId: 's1', draftId: 'd1', revision: 1, text: '몰래 바꿀 글' }), null)
  assert.equal(parseCommand({ type: 'apply', suggestionId: '', draftId: 'd1', revision: 1 }), null)
  assert.equal(parseCommand({ type: 'apply', suggestionId: 's1', draftId: 'd1', revision: 0 }), null)
  assert.equal(parseCommand({ type: 'apply', suggestionId: 's1', draftId: 'd1', revision: 1.5 }), null)
})

test('알 수 없는 명령·형식 오류는 거부', () => {
  for (const bad of [null, 1, 'x', [], {}, { type: 'send' }, { type: 'review', draftId: 'd', revision: 1, choiceId: null },
    { type: 'review', draftId: 'd', revision: 1, choiceId: null, remote: 'yes' }, { type: 'undo' },
    { type: 'settings', settings: { paused: true } }, { type: 'panel', panel: 'evil' }, { type: 'refreshStats', x: 1 }]) {
    assert.equal(parseCommand(bad), null, JSON.stringify(bad))
  }
  assert.ok(parseCommand({ type: 'settings', settings: { paused: true, showHints: true, startAtLogin: false, autoLocal: true } }))
  assert.ok(parseCommand({ type: 'undo', undoId: 'u1' }))
})

const req = (o: Partial<AnalyzeRequest> = {}): AnalyzeRequest => ({
  requestId: 'req-1', draftId: 'draft-1', revision: 1, platform: 'chatgpt', source: 'accessibility',
  text: '이 PPT 좀 줄여줘.', context: '', mode: 'review', choiceId: null, level: 1, remoteAllowed: false, ...o,
})

test('공유 인수 테스트: 가짜 분석기 응답이 규격 불변식을 지킨다', async () => {
  const m = new MockAnalyzer(0)
  const r1 = req()
  const a1 = await m.analyze(r1)
  assert.ok(isValidAnalysis(a1, r1))
  assert.equal(a1.status, 'clarify')
  assert.deepEqual(a1.choices, [{ id: 'slides', label: '슬라이드 수' }, { id: 'body', label: '장당 글자 수' }, { id: 'time', label: '발표 시간' }])

  const r2 = req({ requestId: 'req-2', choiceId: 'body' })
  const a2 = await m.analyze(r2)
  assert.ok(isValidAnalysis(a2, r2))
  assert.equal(a2.status, 'suggest')
  assert.equal(a2.skill, 'preserve')
  assert.ok(a2.rewrite?.includes('수치와 출처'))
  assert.equal(a2.usage.engine, 'mock')
  assert.equal(a2.usage.basis, 'none')

  const r3 = req({ requestId: 'req-3', mode: 'auto', text: '대학 신입생에게 보낼 동아리 환영 문자를 존댓말로 두 문장 써줘.' })
  assert.equal((await m.analyze(r3)).status, 'pass')

  const r4 = req({ requestId: 'req-4', choiceId: 'nope' })
  assert.equal((await m.analyze(r4)).status, 'clarify', '모르는 선택지면 다시 묻는다')
})

test('isValidAnalysis: ID 불일치·불변식 위반을 거부', async () => {
  const m = new MockAnalyzer(0)
  const r = req({ choiceId: 'body' })
  const a = await m.analyze(r)
  assert.equal(isValidAnalysis({ ...a, requestId: 'other' }, r), false)
  assert.equal(isValidAnalysis({ ...a, revision: 2 }, r), false)
  assert.equal(isValidAnalysis({ ...a, rewrite: null }, r), false)
  assert.equal(isValidAnalysis({ ...a, question: '왜?' }, r), false)
  assert.equal(isValidAnalysis({ ...a, extra: 1 }, r), false)
  assert.equal(isValidAnalysis({ ...a, usage: { ...a.usage, inputTokens: 5 } }, r), false)
})

test('화면 주소 비교는 드라이브 문자 대소문자만 같게 보고 나머지는 그대로 본다', () => {
  assert.equal(sameDrive('file:///c:/a/overlay.html'), sameDrive('file:///C:/a/overlay.html'))
  assert.notEqual(sameDrive('file:///c:/a/overlay.html'), sameDrive('file:///c:/A/overlay.html'))
  assert.notEqual(sameDrive('file:///c:/a/overlay.html'), sameDrive('file:///d:/a/overlay.html'))
  assert.equal(sameDrive('https://c:/a'), 'https://c:/a')
})
