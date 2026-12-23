import { strict as assert } from 'node:assert'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { ModelSetup, modelEnvironment, modelPreferences, type ModelChoice, type SetupState, type system } from '../src/main/modelSetup'
import { allowedLlmEnv } from '../src/main/apiServer'
import { MODEL, type ModelStatus } from '../src/main/ollamaModel'

function fixture(sequence: ModelStatus[], overrides: Partial<typeof system> = {}) {
  const states: SetupState[] = []
  const calls: string[] = []
  const choices: (ModelChoice | undefined)[] = []
  const setup = new ModelSetup(false, {
    update: s => states.push(s),
    website: async () => { calls.push('website') },
    finish: choice => { choices.push(choice) },
  }, {
    checkModel: async () => sequence.shift() ?? 'offline',
    startOllama: async exe => { calls.push('start:' + exe) },
    findOllama: async () => null,
    freeModelGB: async () => 20.3,
    installOllama: async () => { calls.push('install') },
    pullModel: async progress => {
      calls.push('pull')
      progress({ completed: 500, total: 1000, verifying: false })
      progress({ completed: 1000, total: 1000, verifying: true })
    },
    wait: async (_ms, signal) => { signal.throwIfAborted() },
    ...overrides,
  })
  return { setup, states, calls, choices }
}

test('neither prerequisite present: separate install, download and activation consent', async () => {
  const { setup, states, calls, choices } = fixture(['offline', 'offline', 'missing', 'missing', 'ready'])
  await setup.check()
  assert.equal(setup.snapshot().phase, 'install')
  for (const name of ['enable', 'pull', 'website', { action: 'install' }]) await setup.action(name)
  assert.deepEqual(calls, [])
  await Promise.all([setup.action('install'), setup.action('install')])
  assert.deepEqual(calls, ['install'])
  assert.equal(setup.snapshot().phase, 'missing')
  assert.equal(setup.snapshot().freeGB, 20.3)
  await Promise.all([setup.action('pull'), setup.action('pull')])
  assert.deepEqual(calls, ['install', 'pull'])
  assert.equal(setup.snapshot().phase, 'ready')
  assert.ok(states.some(s => s.completed === 500))
  assert.ok(states.some(s => s.verifying))
  assert.deepEqual(choices, [])
  await setup.action('enable')
  await setup.action('skip')
  assert.deepEqual(choices, [MODEL])
})

test('running or stopped Ollama with model does not install or pull anything', async () => {
  for (const stopped of [false, true]) {
    const { setup, calls, choices } = fixture(stopped ? ['offline', 'ready', 'ready'] : ['ready', 'ready'],
      { findOllama: async () => 'local.exe' })
    await setup.check()
    assert.equal(setup.snapshot().phase, 'ready')
    await setup.action('pull')
    await setup.action('enable')
    assert.deepEqual(calls, stopped ? ['start:local.exe'] : [])
    assert.deepEqual(choices, [MODEL])
  }
})

test('another process installed the model in the meantime, or removed it before enabling', async () => {
  const { setup, calls, choices } = fixture(['missing', 'ready', 'missing'])
  await setup.check()
  await setup.action('pull')
  await setup.action('enable')
  assert.equal(setup.snapshot().phase, 'missing')
  assert.deepEqual(calls, [])
  assert.deepEqual(choices, [])
})

test('WinGet unavailable opens official site, then rechecks. Invalid daemon is never overwritten', async () => {
  const { setup, calls } = fixture(['offline', 'invalid', 'missing'],
    { installOllama: async () => { throw Error() } })
  await setup.check()
  await setup.action('install')
  assert.deepEqual(calls, ['website'])
  assert.equal(setup.snapshot().reason, 'invalid')
  await setup.action('pull')
  await setup.action('retry')
  assert.equal(setup.snapshot().phase, 'missing')
  assert.deepEqual(calls, ['website'])
})

test('closed setup and cancelled pulls suppress late progress and never activate', async () => {
  for (const choice of ['cancel', 'close']) {
    let stopped = false
    const { setup, choices } = fixture(['missing', 'missing', 'missing'], {
      pullModel: async (progress, signal) => {
        await new Promise<void>(done => signal.addEventListener('abort', () => { stopped = true; done() }))
        progress({ completed: 999, total: 1000, verifying: true })
      },
    })
    await setup.check()
    const download = setup.action('pull')
    await new Promise(resolve => setImmediate(resolve))
    await setup.action(choice)
    await download
    assert.equal(stopped, true)
    assert.equal(setup.snapshot().completed, undefined)
    if (choice === 'cancel') assert.equal(setup.snapshot().phase, 'missing')
    assert.ok(!choices.includes(MODEL))
  }
})

test('disk or network failure permits basic coaching without another download', async () => {
  for (const error of ['disk', 'timeout']) {
    const { setup, choices } = fixture(['missing', 'missing'], {
      pullModel: async () => { throw new Error(error) },
    })
    await setup.check()
    await setup.action('pull')
    assert.equal(setup.snapshot().reason, error === 'disk' ? 'disk' : 'download')
    await setup.action('skip')
    assert.deepEqual(choices, ['basic'])
  }
})

test('local selection persists without endpoint or secrets and only opts in to the local model', () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'ghost-setup-'))
  try {
    const file = path.join(root, 'local-model.json')
    const prefs = modelPreferences(root)
    assert.equal(prefs.read(), undefined)
    writeFileSync(file, '{"version":1,"choice":"remote:cloud"}')
    assert.equal(prefs.read(), undefined)
    prefs.write(MODEL)
    assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { version: 1, choice: 'qwen3.5:9b' })
    assert.deepEqual(allowedLlmEnv(modelEnvironment(prefs.read()!)), {
      mode: 'local', env: { GHOST_LLM_BASE_URL: 'http://127.0.0.1:11434/v1', GHOST_LLM_MODEL: 'qwen3.5:9b', GHOST_ONEWAY: '1' },
    })
    prefs.write('basic')
    assert.deepEqual(allowedLlmEnv(modelEnvironment(prefs.read()!)), { mode: 'off', env: {} })
  } finally { rmSync(root, { recursive: true, force: true }) }
})
