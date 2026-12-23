// 시험용 가짜 도우미 프로세스: GhostUia serve 와 같은 줄 단위 JSON 규약을 흉내 낸다.
import readline from 'node:readline'

let text = '한글 👻\n둘째 줄'
const rl = readline.createInterface({ input: process.stdin })
const out = (o: unknown) => process.stdout.write(JSON.stringify(o).replace(/[\u007f-\uffff]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0')) + '\n')
rl.on('line', (line) => {
  const m = JSON.parse(line) as Record<string, unknown>
  const id = m['id']
  switch (m['op']) {
    case 'ping': return out({ id, ok: true, version: '3' })
    case 'echo': return out({ id, ok: true, text: m['text'], codePoints: [...String(m['text'])].length })
    case 'capture': return out({ id, ok: true, targetId: 't1', target: 'claude-app', platform: 'claude', text, empty: false, placeholder: false, canApply: true, composing: null })
    case 'write':
      if (m['targetId'] !== 't1') return out({ id, ok: false, code: 'TARGET_CHANGED', message: 'x' })
      if (m['expect'] !== text) return out({ id, ok: false, code: 'STALE', message: 'x' })
      text = String(m['to'])
      return out({ id, ok: true, matched: true, text, undoId: 'u1' })
    case 'usage': return out({ id, ok: true, status: 'found', age: 'latest', used: 323400, max: 1000000, messages: 150800, conversation: 7, text: '비밀' })
    case 'hang': return // 응답하지 않음
    case 'garbage': process.stdout.write('not json\n'); return out({ id, ok: true })
    case 'exit': process.exit(3)
    default: return out({ id, ok: false, code: 'BAD_REQUEST', message: 'unknown' })
  }
})
