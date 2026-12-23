import assert from 'node:assert/strict'
import { ChildProcess, type SpawnOptions } from 'node:child_process'
import { test } from 'node:test'
import { windowsOllama } from '../src/main/ollamaWindows'

const user = 'C:\\Users\\합성 계정'
const local = user + '\\AppData\\Local'
const cli = local + '\\Programs\\Ollama\\ollama.exe'
const app = 'C:\\Program Files\\Ollama\\ollama app.exe'

function fixture(files: string[] = []) {
  const env: NodeJS.ProcessEnv = {
    USERPROFILE: user, LOCALAPPDATA: local, ProgramFiles: 'C:\\Program Files', SystemRoot: 'C:\\Windows',
    GHOST_API_TOKEN: 'fixture', GHOST_LLM_API_KEY: 'fixture', OPENAI_API_KEY: 'fixture', Other_KEY: 'fixture',
    ELECTRON_RUN_AS_NODE: '1', OLLAMA_HOST: '0.0.0.0', OLLAMA_ORIGINS: '*', PATH: 'C:\\untrusted',
  }
  const calls: { file: string; args: string[]; options: SpawnOptions }[] = []
  const child = new ChildProcess()
  const host: Parameters<typeof windowsOllama>[0] = {
    platform: 'win32', env,
    isFile: async file => files.includes(file),
    launch(file, args, options) {
      calls.push({ file, args, options })
      queueMicrotask(() => child.emit('spawn'))
      return child
    },
    space: async () => ({ bavail: 1_600_000, bsize: 4096 }),
  }
  return { env, host, calls, child, os: windowsOllama(host) }
}

test('Ollama 앱을 CLI보다 먼저 찾고 로컬 전용으로 실행한다', async () => {
  const { os, env, calls } = fixture([cli, app])
  env.OLLAMA_MODELS = 'D:\\models'
  assert.equal(await os.findOllama(), app)
  await os.startOllama(app)
  assert.equal(calls.length, 1)
  const { file, args, options } = calls[0]
  assert.equal(file, app)
  assert.deepEqual(args, ['hidden'])
  assert.equal(options.shell, false)
  assert.equal(options.windowsHide, true)
  assert.equal(options.detached, true)
  assert.equal(options.stdio, 'ignore')
  assert.equal(options.env!.OLLAMA_HOST, '127.0.0.1:11434')
  assert.equal(options.env!.OLLAMA_NO_CLOUD, '1')
  assert.equal(options.env!.OLLAMA_MODELS, 'D:\\models')
  assert.equal(options.env!.PATH, 'C:\\Windows\\System32;C:\\Windows')
  for (const name of ['GHOST_API_TOKEN', 'GHOST_LLM_API_KEY', 'OPENAI_API_KEY', 'Other_KEY', 'OLLAMA_ORIGINS', 'ELECTRON_RUN_AS_NODE']) {
    assert.equal(options.env![name], undefined)
  }
  assert.equal(env.OLLAMA_HOST, '0.0.0.0')
})

test('기본 폴더의 CLI만 있으면 serve로 실행하고 다른 경로를 거부한다', async () => {
  const { os, calls } = fixture([cli, 'C:\\untrusted\\ollama.exe'])
  assert.equal(await os.findOllama(), cli)
  await assert.rejects(os.startOllama('C:\\untrusted\\ollama.exe'))
  await os.startOllama(cli)
  assert.deepEqual(calls.map(c => [c.file, c.args]), [[cli, ['serve']]])
})

test('PATH, 상대 경로 및 네트워크 경로를 실행 파일 검색에 쓰지 않는다', async () => {
  const { host, os, calls, env } = fixture()
  env.LOCALAPPDATA = '..\\user'
  env.ProgramFiles = '\\\\other\\share'
  host.isFile = async () => assert.fail()
  assert.equal(await os.findOllama(), null)
  await assert.rejects(os.startOllama('ollama.exe'))
  await assert.rejects(os.installOllama(), /unavailable/)
  host.platform = 'darwin'
  env.LOCALAPPDATA = local
  await assert.rejects(os.installOllama(), /unavailable/)
  assert.equal(await os.findOllama(), null)
  assert.equal(calls.length, 0)
})

test('WinGet 고정 패키지를 대화형으로 설치하고 비정상 종료를 전달한다', async () => {
  const { calls, child, os } = fixture()
  let failed = false
  await os.installOllama(() => { failed = true })
  assert.equal(calls[0].file, local + '\\Microsoft\\WindowsApps\\winget.exe')
  assert.deepEqual(calls[0].args, [
    'install', '--id', 'Ollama.Ollama', '--exact', '--source', 'winget',
    '--scope', 'user', '--interactive', '--no-upgrade',
  ])
  assert.equal(failed, false)
  child.emit('exit', 1)
  assert.equal(failed, true)
})

test('WinGet 별칭이 없으면 설치가 시작되지 않으며 경로를 노출하지 않는다', async () => {
  const { host, child, os } = fixture()
  host.launch = () => {
    queueMicrotask(() => child.emit('error', new Error('ENOENT ' + local)))
    return child
  }
  await assert.rejects(os.installOllama(), { message: 'unavailable' })
})

test('모델 디렉터리 생성 전에는 상위 경로의 여유 공간을 GB로 계산한다', async () => {
  const { os, host, env } = fixture()
  const paths: string[] = []
  host.space = async folder => {
    paths.push(folder)
    if (folder !== user) throw Object.assign(new Error(), { code: 'ENOENT' })
    return { bavail: 1_600_000, bsize: 4096 }
  }
  assert.equal(await os.freeModelGB(), 6.5)
  assert.deepEqual(paths, [user + '\\.ollama\\models', user + '\\.ollama', user])
  env.OLLAMA_MODELS = 'D:\\models'
  host.space = async folder => ({ bavail: folder === env.OLLAMA_MODELS ? 9 : 0, bsize: 1e9 })
  assert.equal(await os.freeModelGB(), 9)
  host.space = async () => { throw Object.assign(new Error(), { code: 'EACCES' }) }
  assert.equal(await os.freeModelGB(), undefined)
})
