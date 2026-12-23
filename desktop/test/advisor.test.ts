import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AnalyzeRequest } from '../src/contract'
import { allowedHandoffLink, requestAdvice } from '../src/main/advisor'
import { MockAnalyzer } from '../src/main/analyzer'
import { ApiClient } from '../src/main/apiClient'
import { allowedLlmEnv, serverEnv } from '../src/main/apiServer'
import { Session } from '../src/main/session'
import { FakeTarget } from '../src/main/target'
import { PPT } from './helpers'

async function fixture() {
  const target = new FakeTarget()
  target.addField({ id: 'a', text: PPT, canApply: true, place: 'claude-web' })
  target.addField({ id: 'b', text: PPT, canApply: true, place: 'claude-web' })
  target.focus('a')
  const calls: AnalyzeRequest[] = []
  const mock = new MockAnalyzer(0)
  const session = new Session({
    target, connection: 'online', allowAdvise: true,
    analyzer: {
      analyze: mock.analyze.bind(mock),
      advise(req, signal) { calls.push(req); return mock.analyze(req, signal) },
    },
    clipboard: { writeText: () => assert.fail('unexpected clipboard write') },
  })
  await session.poll()
  const { draftId, revision, text } = session.getState().draft!
  return { session, target, calls, approval: { draftId, revision, text, target: 'ollama' } }
}

test('only one confirmed draft reaches advise, with no context or automatic write', async () => {
  const { session, calls, target, approval } = await fixture()
  const [first, duplicate] = await Promise.all([
    requestAdvice(approval, 'ollama', session), requestAdvice(approval, 'ollama', session),
  ])
  assert.deepEqual(first, { ok: true })
  assert.ok('code' in duplicate && duplicate.code === 'STALE')
  await session.settle()
  assert.equal(calls.length, 1)
  const r = calls[0]!
  assert.deepEqual([r.mode, r.platform, r.remoteAllowed, r.context, r.choiceId, r.text],
    ['review', 'claude', true, '', null, PPT])
  assert.equal(target.writes, 0)
})

test('re-read the active field at confirmation even before the next poll', async () => {
  const { session, calls, target, approval } = await fixture()
  for (const change of [
    () => target.focus('b'),
    () => { target.focus('a'); target.type('a', '새 초안') },
    () => { target.type('a', PPT); target.composing = true },
    () => { target.composing = false; target.available = false },
  ]) {
    change()
    const receipt = await requestAdvice(approval, 'ollama', session)
    assert.ok('code' in receipt && receipt.code === 'STALE')
  }
  assert.equal(calls.length, 0)
})

test('remote flag, stale versions and changed providers cannot grant permission', async () => {
  const { session, calls, approval } = await fixture()
  for (const override of [{ target: 'google' }, { revision: 10 }, { text: '' }, { context: 'extra' }]) {
    const r = await requestAdvice({ ...approval, ...override }, 'ollama', session)
    assert.ok('code' in r && r.code === 'STALE')
  }
  const r = await session.command({ type: 'review', draftId: approval.draftId,
    revision: approval.revision, choiceId: null, remote: true })
  assert.ok('code' in r && r.code === 'BAD_REQUEST')
  assert.equal(calls.length, 0)
})

test('provider selection requires an exact destination and remote opt-in', () => {
  const local = { GHOST_LLM_BASE_URL: 'http://127.0.0.1:11434/v1', GHOST_LLM_MODEL: 'local:3b' }
  assert.deepEqual(allowedLlmEnv({ ...local, OPENAI_API_KEY: 'unused', GHOST_LLM_API_KEY: 'unused' }),
    { mode: 'local', env: local })
  const google = { ...local, GHOST_LLM_BASE_URL: 'https://generativelanguage.googleapis.com/v1beta/openai',
    GHOST_LLM_API_KEY: 'test-only' }
  assert.equal(allowedLlmEnv(google).mode, 'off')
  assert.equal(allowedLlmEnv({ ...google, GHOST_ENABLE_REMOTE: '1' }).mode, 'remote')
  for (const base of ['http://localhost.invalid:11434/v1', google.GHOST_LLM_BASE_URL + '/other']) {
    assert.equal(allowedLlmEnv({ ...google, GHOST_LLM_BASE_URL: base, GHOST_ENABLE_REMOTE: '1' }).mode, 'off')
  }
  assert.ok(allowedHandoffLink('https://claude.ai/new') && allowedHandoffLink('https://chatgpt.com/'))
  assert.ok(!allowedHandoffLink('https://claude.ai/new?draft=example') && !allowedHandoffLink('https://chatgpt.com.invalid/'))
})

test('one-way flag is forwarded exclusively to a configured local service', () => {
  const local = { GHOST_LLM_BASE_URL: 'http://localhost:11434/v1', GHOST_LLM_MODEL: 'local:3b' }
  const unified = { ...local, GHOST_ONEWAY: '1' }
  assert.equal(allowedLlmEnv({ ...unified, GHOST_LLM_MODEL: 'hosted:cloud' }).env.GHOST_ONEWAY, undefined)
  assert.deepEqual(allowedLlmEnv({ ...unified, GHOST_ENABLE_REMOTE: '1', OPENAI_API_KEY: 'unused' }),
    { mode: 'local', env: unified })
  assert.deepEqual(serverEnv({ ...unified, ghost_oneway: '1', HOME: 'ok' }), { HOME: 'ok' })
  assert.deepEqual(allowedLlmEnv({ ...local, GHOST_ONEWAY: 'true' }), { mode: 'local', env: local })
  const remote = { GHOST_ENABLE_REMOTE: '1', GHOST_ONEWAY: '1' }
  for (const settings of [remote, { ...remote, OPENAI_API_KEY: 'test' }, {
    ...remote, GHOST_LLM_BASE_URL: 'https://generativelanguage.googleapis.com/v1beta/openai',
    GHOST_LLM_MODEL: 'demo', GHOST_LLM_API_KEY: 'test',
  }]) assert.equal(allowedLlmEnv(settings).env.GHOST_ONEWAY, undefined)
})

test('unified local review and follow-up use analyze, without permission, retries, or an automatic write', async () => {
  const requests: AnalyzeRequest[] = []
  const mock = new MockAnalyzer(0)
  let label = 'ollama', enabled = '1'
  const client = new ApiClient({
    token: 'a'.repeat(64), baseUrl: 'http://127.0.0.1:47831',
    fetchImpl: async (url, init) => {
      if (init?.method === 'GET') return Response.json({ ok: true, version: '1.0.0' },
        { headers: { 'X-Ghost-Advisor': label, 'X-Ghost-Oneway': enabled } })
      assert.equal(new URL(String(url)).pathname, '/v1/analyze')
      const req = JSON.parse(String(init?.body)) as AnalyzeRequest
      requests.push(req)
      return Response.json(await mock.analyze(req))
    },
  })
  assert.deepEqual(await client.health(), { ok: true })
  assert.equal(client.petAdvisor, 'oneway')
  const target = new FakeTarget()
  target.addField({ id: 'a', text: PPT, canApply: true, place: 'chatgpt-web' })
  target.focus('a')
  const session = new Session({ target, connection: 'online', allowAdvise: true, analyzer: client,
    clipboard: { writeText: () => assert.fail('unexpected clipboard write') } })
  await session.poll()
  const { draftId, revision } = session.getState().draft!
  for (const choiceId of [null, 'body']) {
    assert.deepEqual(await session.command({ type: 'review', draftId, revision, choiceId, remote: false }), { ok: true })
    await session.settle()
    assert.equal(session.getState().analysis?.status, choiceId ? 'suggest' : 'clarify')
  }
  assert.deepEqual(requests.map(r => [r.mode, r.choiceId, r.remoteAllowed]), [['review', null, false], ['review', 'body', false]])
  await assert.rejects(client.analyze(requests[0]!, AbortSignal.abort()))
  assert.equal(requests.length, 2)
  assert.equal(target.writes, 0)
  for (const [provider, flag, expected] of [['google','1','google'], ['ollama','0','ollama'], ['unknown','1',null]] as const) {
    label = provider
    enabled = flag
    await client.health()
    assert.equal(client.petAdvisor, expected)
  }
})

test('authenticated health enables only explicit POST /v1/advise requests', async () => {
  const paths: string[] = []
  const token = 'a'.repeat(64)
  const mock = new MockAnalyzer(0)
  const client = new ApiClient({ token, baseUrl: 'http://127.0.0.1:47831',
    fetchImpl: async (url, init) => {
      assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer ' + token)
      paths.push(init?.method + ' ' + new URL(String(url)).pathname)
      if (init?.method === 'GET') return Response.json({ ok: true, version: '1.0.0' },
        { headers: { 'X-Ghost-Advisor': 'ollama' } })
      return Response.json(await mock.analyze(JSON.parse(String(init?.body))))
    },
  })
  const req: AnalyzeRequest = { requestId: 'request-1', draftId: 'draft-1', revision: 1,
    mode: 'review', platform: 'claude', source: 'accessibility', text: PPT,
    level: 1, context: '', choiceId: null, remoteAllowed: true }
  await assert.rejects(client.advise(req))
  assert.deepEqual(await client.health(), { ok: true })
  assert.equal(client.advisor, 'ollama')
  await assert.rejects(client.advise({ ...req, remoteAllowed: false }))
  await assert.rejects(client.advise({ ...req, mode: 'auto' }))
  await assert.rejects(client.advise(req, AbortSignal.abort()))
  assert.equal((await client.advise(req)).requestId, req.requestId)
  assert.deepEqual(paths, ['GET /v1/health', 'POST /v1/advise'])
})
