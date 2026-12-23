// 시험용 가짜 분석 서버(3번 FastAPI 대역). 명세서의 경로·인증·실패 형식을 흉내 낸다.
// 환경변수: GHOST_PORT, GHOST_API_TOKEN(필수), FAKE_API_MODE, FAKE_API_READY_MS
//   FAKE_API_MODE = normal | slow | wrong-version | bad-analysis | error-503 | no-engine(health 503) | events-503-once | exit-on-analyze | exit-now | never-listen
//   GET /__events 는 받은 이벤트 본문, GET /__aborted 는 분석 도중 끊긴 연결 수(시험 확인용).
// 받은 글·토큰은 출력하지 않는다. 받은 요청의 경로만 GET /__requests 로 돌려준다(토큰이 URL 에 없는지 확인용).
import http from 'node:http'
import { MockAnalyzer } from '../src/main/analyzer'
import type { AnalyzeRequest, GhostEvent, Stats } from '../src/contract'

const port = Number(process.env['GHOST_PORT'])
const token = process.env['GHOST_API_TOKEN'] ?? ''
const mode = process.env['FAKE_API_MODE'] ?? 'normal'
const readyMs = Number(process.env['FAKE_API_READY_MS'] ?? '0')
const mock = new MockAnalyzer(0)
const seenPaths: string[] = []
const eventBodies: unknown[] = []
let events = new Map<string, GhostEvent>()
let analyzed = 0
let aborted = 0
let eventCalls = 0

function stats(): Stats {
  const n = (k: GhostEvent['kind']) => [...events.values()].filter((e) => e.kind === k).length
  return {
    analyzed, applied: n('applied'), copied: n('copied'), kept: n('kept'), undone: n('undone'), independent: n('independent'),
    retries: n('retry'), completed: n('completed'), measuredCoachTokens: 0, estimatedCoachTokens: 0, level: 3,
  }
}

if (mode === 'exit-now') process.exit(4)

function send(res: http.ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json' })
  res.end(JSON.stringify(body))
}

const server = http.createServer((req, res) => {
  seenPaths.push(req.url ?? '')
  if (req.url === '/__requests') return send(res, 200, seenPaths)
  if (req.url === '/__events') return send(res, 200, eventBodies)
  if (req.url === '/__aborted') return send(res, 200, aborted)
  if (req.headers['authorization'] !== `Bearer ${token}`) {
    return send(res, 401, { code: 'UNAUTHORIZED', message: 'unauthorized', retryable: false })
  }
  if (req.headers['origin'] !== undefined) return send(res, 401, { code: 'UNAUTHORIZED', message: 'origin', retryable: false })
  if (req.method === 'GET' && req.url === '/v1/stats') return send(res, 200, stats())
  if (req.method === 'DELETE' && req.url === '/v1/history') {
    events = new Map()
    analyzed = 0
    return send(res, 200, { ok: true })
  }
  if (req.method === 'POST' && req.url === '/v1/events') {
    let raw = ''
    req.setEncoding('utf8')
    req.on('data', (c: string) => { raw += c })
    req.on('end', () => {
      const e = JSON.parse(raw) as GhostEvent
      eventBodies.push(e)
      if (mode === 'events-503-once' && ++eventCalls === 1) return send(res, 503, { code: 'UNAVAILABLE', message: 'x', retryable: true })
      events.set(e.eventId, e)
      send(res, 200, { ok: true })
    })
    return
  }
  if (req.method === 'GET' && req.url === '/v1/health') {
    if (mode === 'no-engine') return send(res, 503, { code: 'UNAVAILABLE', message: '엔진 내부 상세(노출 금지)', retryable: true })
    return send(res, 200, { ok: true, version: mode === 'wrong-version' ? '0.9.0' : '1.0.0' })
  }
  if (req.method === 'POST' && req.url === '/v1/analyze') {
    let raw = ''
    res.on('close', () => { if (!res.writableEnded) aborted++ })
    req.setEncoding('utf8')
    req.on('data', (c: string) => { raw += c })
    req.on('end', () => {
      if (mode === 'exit-on-analyze') process.exit(5)
      let body: AnalyzeRequest
      try {
        body = JSON.parse(raw) as AnalyzeRequest
      } catch {
        return send(res, 400, { code: 'BAD_REQUEST', message: 'bad', retryable: false })
      }
      if (mode === 'error-503') return send(res, 503, { code: 'UNAVAILABLE', message: '엔진 내부 상세(노출 금지)', retryable: true })
      void mock.analyze(body).then((a) => {
        const out = mode === 'bad-analysis' ? { ...a, requestId: 'someone-else' } : a
        analyzed++
        if (mode === 'slow') setTimeout(() => send(res, 200, out), 12_000)
        else send(res, 200, out)
      })
    })
    return
  }
  send(res, 400, { code: 'BAD_REQUEST', message: 'unknown route', retryable: false })
})

if (mode !== 'never-listen') {
  setTimeout(() => server.listen(port, '127.0.0.1'), readyMs)
}
// never-listen: 아무것도 하지 않고 떠 있기만 한다.
setInterval(() => {}, 1 << 30)
