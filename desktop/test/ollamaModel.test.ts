import assert from 'node:assert/strict'
import { EventEmitter, once } from 'node:events'
import http from 'node:http'
import { Readable } from 'node:stream'
import { test, type TestContext } from 'node:test'
import { checkModel, MODEL, pullModel, type ModelProgress } from '../src/main/ollamaModel'

const model = { name: 'qwen3.5:9b', model: 'qwen3.5:9b', size: 6_600_000_000, digest: '56671c2ab938' }
const tags = (...models: unknown[]) => JSON.stringify({ models })
const success = '{"status":"success"}'
type Reply = { chunks: string[]; status?: number } | string | null

// No requests reach a real daemon or model registry.
function stub(t: TestContext, ...queue: Reply[]) {
  const calls: Array<{ options: http.RequestOptions; body?: string }> = []
  t.mock.method(http, 'request', (options: http.RequestOptions, receive: (body: Readable) => void) => {
    const req = new EventEmitter()
    return Object.assign(req, {
      end(body?: string) {
        calls.push({ options, body })
        const reply = queue.shift()
        if (!reply) return req.emit('error', new Error('connection unavailable'))
        const { chunks, status = 200 } = typeof reply === 'string' ? { chunks: [reply] } : reply
        const stream = Readable.from(chunks.map(s => Buffer.from(s)), { objectMode: false })
        receive(Object.assign(stream, { statusCode: status }))
      },
    })
  })
  return calls
}

test('detect only the exact local Qwen tag, without pinning one manifest version', async t => {
  const calls = stub(t, tags(), tags({ name: 'qwen3.5:9b-cloud' }, { name: 'qwen3.5:9b-q8' }),
    tags(model), tags({ ...model, digest: 'another-version' }))
  assert.equal(MODEL, 'qwen3.5:9b')
  assert.equal(await checkModel(), 'missing')
  assert.equal(await checkModel(), 'missing')
  assert.equal(await checkModel(), 'ready')
  assert.equal(await checkModel(), 'ready')
  for (const { options, body } of calls) {
    assert.equal(options.hostname, '127.0.0.1')
    assert.equal(options.port, 11434)
    assert.equal(options.agent, false)
    assert.equal(options.method, 'GET')
    assert.equal(options.path, '/api/tags')
    assert.equal(body, undefined)
    assert.deepEqual(options.headers, {})
  }
})

test('refuse cloud aliases, ambiguous entries, bad responses and redirects', async t => {
  const blocked = [
    tags({ ...model, remote_host: 'remote' }), tags({ ...model, remote_model: 'other' }),
    tags({ ...model, model: 'remote:cloud' }), tags({ ...model, size: 0 }),
    '{}', 'not JSON', { chunks: [tags(model)], status: 302 },
  ]
  const calls = stub(t, ...blocked, null)
  for (const _ of blocked) assert.equal(await checkModel(), 'invalid')
  assert.equal(await checkModel(), 'offline')
  assert.equal(calls.length, blocked.length + 1)
})

test('stream a fixed pull and recheck tags, accumulating bytes once per layer', async t => {
  const layer = (digest: string, total: number, completed: number) =>
    JSON.stringify({ status: 'pulling', digest, total, completed }) + '\r\n'
  const calls = stub(t, { chunks: [
    '{"status":"pulling mani', 'fest"}\n' + layer('a', 6_000_000_000, 123),
    layer('a', 6_000_000_000, 123) + layer('a', 6_000_000_000, 90),
    layer('b', 500, 500), layer('a', 6_000_000_000, 6_000_000_000),
    '{"status":"verifying sha256 digest"}\n\n{"status":"writing manifest"}\n', success,
  ] }, tags(model))
  const progress: ModelProgress[] = []
  await pullModel(p => progress.push(p), new AbortController().signal)
  assert.deepEqual(progress, [
    { completed: 123, total: 6_000_000_000, verifying: false },
    { completed: 623, total: 6_000_000_500, verifying: false },
    { completed: 6_000_000_500, total: 6_000_000_500, verifying: false },
    { completed: 6_000_000_500, total: 6_000_000_500, verifying: true },
  ])
  assert.deepEqual(calls.map(c => [c.options.method, c.options.path]), [['POST', '/api/pull'], ['GET', '/api/tags']])
  assert.equal(calls[0].options.hostname, '127.0.0.1')
  assert.equal(calls[0].options.port, 11434)
  assert.deepEqual(calls[0].options.headers, { 'Content-Type': 'application/json' })
  assert.deepEqual(JSON.parse(calls[0].body!), { model: MODEL, stream: true })
})

test('reject incomplete or malformed streams, redact errors and distinguish disk failures', async t => {
  const invalid = [
    '{"status":"pulling manifest"}', '{"error":"private-path"}', '{"status":', 'a'.repeat(65537),
    { status: 307, chunks: [success] }, success + '\n{"error":"failed"}',
  ]
  stub(t, ...invalid, '{"error":"no space left on device: private-path"}',
    { status: 500, chunks: ['{"error":"There is not enough space on the disk."}'] },
    success, tags())
  const pull = () => pullModel(() => {}, new AbortController().signal)
  for (const _ of invalid) await assert.rejects(pull(), { message: 'failed' })
  await assert.rejects(pull(), { message: 'disk' })
  await assert.rejects(pull(), { message: 'disk' })
  await assert.rejects(pull(), { message: 'verification' })
})

test('already cancelled setup never contacts Ollama', async t => {
  const calls = stub(t)
  const signal = AbortSignal.abort()
  assert.equal(await checkModel(signal), 'offline')
  await assert.rejects(pullModel(() => {}, signal), { message: 'cancelled' })
  assert.equal(calls.length, 0)
})

test('cancelling a stalled pull closes the real HTTP stream on a loopback fixture', async t => {
  const server = http.createServer((req, res) => {
    req.resume()
    res.write('{"status":"pulling","digest":"layer","total":100,"completed":1}\n')
  })
  t.after(() => { server.closeAllConnections(); server.close() })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  const original = http.request
  t.mock.method(http, 'request', (options: http.RequestOptions, callback: (r: http.IncomingMessage) => void) =>
    original({ ...options, port: address.port }, callback))
  const controller = new AbortController()
  const progress = new EventEmitter()
  const received = once(progress, 'progress', { signal: AbortSignal.timeout(3000) })
  const pulling = pullModel(() => progress.emit('progress'), controller.signal)
  await received
  controller.abort()
  await assert.rejects(pulling, { message: 'cancelled' })
})
