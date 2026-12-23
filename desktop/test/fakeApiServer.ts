// 시험용 가짜 분석 서버(3번 FastAPI 대역). 명세서의 경로·인증·실패 형식을 흉내 낸다.
// 환경변수: GHOST_PORT, GHOST_API_TOKEN(필수), FAKE_API_MODE, FAKE_API_READY_MS
//   FAKE_API_MODE = normal | slow | wrong-version | bad-analysis | error-503 | exit-on-analyze | exit-now | never-listen
// 받은 글·토큰은 출력하지 않는다. 받은 요청의 경로만 GET /__requests 로 돌려준다(토큰이 URL 에 없는지 확인용).
import http from 'node:http'
import { MockAnalyzer } from '../src/main/analyzer'
import type { AnalyzeRequest } from '../src/contract'

const port = Number(process.env['GHOST_PORT'])
const token = process.env['GHOST_API_TOKEN'] ?? ''
const mode = process.env['FAKE_API_MODE'] ?? 'normal'
const readyMs = Number(process.env['FAKE_API_READY_MS'] ?? '0')
const mock = new MockAnalyzer(0)
const seenPaths: string[] = []

if (mode === 'exit-now') process.exit(4)

function send(res: http.ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json' })
  res.end(JSON.stringify(body))
}

const server = http.createServer((req, res) => {
  seenPaths.push(req.url ?? '')
  if (req.url === '/__requests') return send(res, 200, seenPaths)
  if (req.headers['authorization'] !== `Bearer ${token}`) {
    return send(res, 401, { code: 'UNAUTHORIZED', message: 'unauthorized', retryable: false })
  }
  if (req.method === 'GET' && req.url === '/v1/health') {
    return send(res, 200, { ok: true, version: mode === 'wrong-version' ? '0.9.0' : '1.0.0' })
  }
  if (req.method === 'POST' && req.url === '/v1/analyze') {
    let raw = ''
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
