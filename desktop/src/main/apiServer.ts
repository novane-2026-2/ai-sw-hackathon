// 로컬 분석 서버(3번 FastAPI)를 자식 프로세스로 띄우고 연결한다.
//  - 서버 폴더(server/ 와 engine/ 이 있는 곳): GHOST_SERVER_ROOT, 없으면 desktop 의 상위 폴더.
//  - 그 폴더의 server/.venv Python 으로 `python -m server.ghost_api` (cwd = 서버 폴더).
//  - 원격 모델 키와 GHOST_ENGINE 은 자식에게 넘기지 않는다(원격 호출·몰래 mock 방지).
//  - health 가 503 이면 엔진이 없는 것이다. 다시 띄우지 않고 "연결 안 됨"으로 둔다(통계·삭제만 쓴다).
//  - 실행마다 새 32바이트 hex 토큰을 만들어 자식 환경변수(GHOST_API_TOKEN)로만 넘긴다(인자·로그·URL 금지).
//  - 포트: GHOST_PORT 또는 47831. 사용 중이면 빈 포트를 다시 고른다.
//  - 인증된 health 와 버전 확인 뒤에만 연결. 실패하면 "연결 안 됨" — 몰래 데모로 바꾸지 않는다.
//  - 종료 시 직접 띄운 프로세스만 끝낸다.
//  - GHOST_API_EXTERNAL=1: 이미 떠 있는 개발 서버를 같은 토큰·포트(GHOST_API_TOKEN, GHOST_PORT)로 쓴다.
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import type { Failure } from '../contract'
import { ApiClient, type HealthResult } from './apiClient'
import { fail } from './validate'

export const DEFAULT_PORT = 47831
const HOST = '127.0.0.1'

export function newToken(): string {
  return randomBytes(32).toString('hex')
}

export function isPortFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const srv = net.createServer()
    srv.once('error', () => resolve(false))
    srv.listen({ port, host: HOST, exclusive: true }, () => srv.close(() => resolve(true)))
  })
}

export function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer()
    srv.once('error', reject)
    srv.listen({ port: 0, host: HOST }, () => {
      const addr = srv.address()
      const port = typeof addr === 'object' && addr ? addr.port : 0
      srv.close(() => resolve(port))
    })
  })
}

export async function choosePort(preferred: number): Promise<number> {
  return (await isPortFree(preferred)) ? preferred : freePort()
}

export function parsePort(v: string | undefined): number | null {
  if (v === undefined || v === '') return null
  const n = Number(v)
  return Number.isInteger(n) && n > 0 && n < 65536 ? n : null
}

/** <서버 폴더>/server/.venv 의 Python. GHOST_PYTHON 으로 바꿀 수 있다. */
export function defaultPython(serverRoot: string, env: NodeJS.ProcessEnv = process.env): string {
  if (env['GHOST_PYTHON']) return env['GHOST_PYTHON']
  const rootPython = path.join(serverRoot, '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python')
  if (existsSync(rootPython)) return rootPython
  const venv = path.join(serverRoot, 'server', '.venv')
  return process.platform === 'win32' ? path.join(venv, 'Scripts', 'python.exe') : path.join(venv, 'bin', 'python')
}

export function resolveServerRoot(desktopRoot: string, env: NodeJS.ProcessEnv = process.env): string {
  const v = env['GHOST_SERVER_ROOT']?.trim()
  return v ? path.resolve(v) : path.resolve(desktopRoot, '..')
}

/** 실제 서버와 엔진을 띄울 준비가 됐는지 본다. 빠진 것이 있으면 무엇을 해야 하는지 알려 준다. */
export function realServerSpec(serverRoot: string, env: NodeJS.ProcessEnv = process.env): ServerSpec | Failure {
  if (!existsSync(path.join(serverRoot, 'server', 'ghost_api', '__main__.py'))) {
    return fail('UNAVAILABLE', '분석 서버 폴더를 찾지 못했어요. GHOST_SERVER_ROOT 에 server 와 engine 이 있는 폴더를 넣어 주세요.')
  }
  if (!existsSync(path.join(serverRoot, 'engine', 'ghost_ai', 'engine.py'))) {
    return fail('UNAVAILABLE', '분석 엔진 폴더(engine)를 찾지 못했어요. GHOST_SERVER_ROOT 를 확인해 주세요.')
  }
  const command = defaultPython(serverRoot, env)
  if (!env['GHOST_PYTHON'] && !existsSync(command)) {
    return fail('UNAVAILABLE', '분석 서버용 Python 이 없어요. 저장소 루트의 .venv 를 먼저 만들어 주세요.')
  }
  return {
    command, args: ['-m', 'server.ghost_api'], cwd: serverRoot,
    env: { PYTHONDONTWRITEBYTECODE: '1' }, preferredPort: parsePort(env['GHOST_PORT']) ?? DEFAULT_PORT,
  }
}

/** 자식 서버에 넘길 환경. 원격 모델 설정과 테스트 대역 설정을 뺀다. */
export function serverEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const blocked = /^(OPENAI_.*|GHOST_LLM_.*|GHOST_EXPERIMENT_.*|GHOST_ENGINE|GHOST_ENABLE_REMOTE|GHOST_ONEWAY|GHOST_API_EXTERNAL|GHOST_API_TOKEN|GHOST_PORT)$/i
  return Object.fromEntries(Object.entries(env).filter(([k]) => !blocked.test(k)))
}

export type LlmMode = 'off' | 'local' | 'remote'

/** 프롬프트 조언용 허용 LLM 환경만 선별한다(로컬 루프백 Ollama 또는 Google AI Studio). */
export function allowedLlmEnv(env: NodeJS.ProcessEnv = process.env): { mode: LlmMode; env: NodeJS.ProcessEnv } {
  const base = (env.GHOST_LLM_BASE_URL?.trim() ?? '').replace(/\/$/, '')
  const model = env.GHOST_LLM_MODEL?.trim() ?? ''
  const key = env.GHOST_LLM_API_KEY?.trim() ?? ''
  const off = { mode: 'off' as const, env: {} }
  if (model && !/^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,179}$/.test(model)) return off
  if (model && /^http:\/\/(127\.0\.0\.1|localhost|\[::1\]):11434\/v1$/.test(base)) {
    // Explicit local review is the only route that may opt into unified coaching.
    const local: NodeJS.ProcessEnv = { GHOST_LLM_BASE_URL: base, GHOST_LLM_MODEL: model }
    if (env.GHOST_ONEWAY === '1' && !/cloud/i.test(model)) local.GHOST_ONEWAY = '1'
    return { mode: 'local', env: local }
  }
  if (env.GHOST_ENABLE_REMOTE !== '1') return off
  if (base === 'https://generativelanguage.googleapis.com/v1beta/openai' && model && /^[!-~]+$/.test(key)) {
    return { mode: 'remote', env: { GHOST_ENABLE_REMOTE: '1', GHOST_LLM_BASE_URL: base, GHOST_LLM_MODEL: model, GHOST_LLM_API_KEY: key } }
  }
  const openai = env.OPENAI_API_KEY?.trim() ?? ''
  if (!env.GHOST_LLM_BASE_URL?.trim() && !key && /^[!-~]+$/.test(openai)) {
    return { mode: 'remote', env: { GHOST_ENABLE_REMOTE: '1', OPENAI_API_KEY: openai, GHOST_LLM_MODEL: model } }
  }
  return off
}

export type ServerSpec = {
  command: string
  args: string[]
  cwd: string
  env?: NodeJS.ProcessEnv
  preferredPort?: number
  startupTimeoutMs?: number
  analyzeTimeoutMs?: number
}

/** engineError 가 있으면 서버는 떴지만 분석은 못 한다(503). 통계·이벤트·삭제는 된다. */
export type Connected = { ok: true; client: ApiClient; port: number; external: boolean; engineError: Failure | null }

/** health 결과로 연결 여부를 정한다. 503(엔진 없음)은 서버를 그대로 두고 분석만 끈다. */
function connected(h: HealthResult, client: ApiClient, port: number, external: boolean): Connected | null {
  if ('ok' in h) return { ok: true, client, port, external, engineError: null }
  return h.engineMissing ? { ok: true, client, port, external, engineError: fail(h.code, h.message, h.retryable) } : null
}

export class ApiServer {
  private child: ChildProcess | null = null
  private exited: { code: number | null } | null = null
  private stopping = false
  /** 자식이 예기치 않게 끝나면 알린다. */
  onExit: (() => void) | null = null

  get pid(): number | undefined {
    return this.child?.pid
  }

  get running(): boolean {
    return this.child !== null && this.exited === null
  }

  async start(spec: ServerSpec): Promise<Connected | Failure> {
    if (this.running) await this.stop() // 사용자가 다시 연결을 눌렀을 때: 먼저 띄운 것을 끝낸다
    if (!existsSync(spec.cwd)) return fail('UNAVAILABLE', '서버 실행 위치를 찾을 수 없습니다.')
    const port = await choosePort(spec.preferredPort ?? DEFAULT_PORT)
    const token = newToken()
    const env: NodeJS.ProcessEnv = { ...serverEnv(process.env), ...spec.env, GHOST_API_TOKEN: token, GHOST_PORT: String(port) }
    let child: ChildProcess
    try {
      child = spawn(spec.command, spec.args, { cwd: spec.cwd, env, stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true })
    } catch {
      return fail('UNAVAILABLE', '분석 서버를 실행하지 못했습니다.')
    }
    // The packaged service watches stdin for parent exit. Never pipe output to logs.
    child.stdin?.on('error', () => {})
    this.child = child
    this.exited = null
    const spawnError = new Promise<void>((resolve) => child.once('error', () => resolve()))
    child.once('exit', (code) => {
      this.exited = { code }
      if (!this.stopping) this.onExit?.()
    })
    let spawnFailed = false
    void spawnError.then(() => { spawnFailed = true; this.exited = this.exited ?? { code: null } })

    const client = new ApiClient({ baseUrl: `http://${HOST}:${port}`, token, ...(spec.analyzeTimeoutMs ? { analyzeTimeoutMs: spec.analyzeTimeoutMs } : {}) })
    const deadline = Date.now() + (spec.startupTimeoutMs ?? 20_000)
    let last: Failure = fail('UNAVAILABLE', '분석 서버가 준비되지 않았습니다.', true)
    while (Date.now() < deadline) {
      if (spawnFailed) { this.child = null; return fail('UNAVAILABLE', '분석 서버를 실행하지 못했습니다(Python 또는 실행 파일 없음).') }
      if (this.exited) { this.child = null; return fail('UNAVAILABLE', '분석 서버가 시작 중에 종료되었습니다.') }
      const h = await client.health()
      const c = connected(h, client, port, false)
      if (c) return c
      last = h as Failure
      if (last.code === 'UNAUTHORIZED' || !last.retryable) break // 다른 서버가 그 포트에 있거나 버전이 다름
      await new Promise((r) => setTimeout(r, 200))
    }
    await this.stop()
    return last.code === 'UNAVAILABLE' && last.retryable ? fail('UNAVAILABLE', '분석 서버가 시간 안에 준비되지 않았습니다.', true) : last
  }

  /** 이미 떠 있는 개발 서버에 붙는다(GHOST_API_EXTERNAL=1). 프로세스를 띄우지도 끄지도 않는다. */
  static async attach(env: NodeJS.ProcessEnv, analyzeTimeoutMs?: number): Promise<Connected | Failure> {
    const token = env['GHOST_API_TOKEN'] ?? ''
    const port = parsePort(env['GHOST_PORT']) ?? DEFAULT_PORT
    if (!/^[0-9a-f]{64}$/.test(token)) return fail('UNAUTHORIZED', 'GHOST_API_EXTERNAL=1 에는 GHOST_API_TOKEN(32바이트 hex)이 필요합니다.')
    const client = new ApiClient({ baseUrl: `http://${HOST}:${port}`, token, ...(analyzeTimeoutMs ? { analyzeTimeoutMs } : {}) })
    const h = await client.health()
    return connected(h, client, port, true) ?? (h as Failure)
  }

  /** 직접 띄운 자식만 끝낸다. */
  async stop(): Promise<void> {
    const child = this.child
    if (!child || this.exited) { this.child = null; return }
    this.stopping = true
    const done = new Promise<void>((resolve) => {
      if (this.exited) return resolve()
      child.once('exit', () => resolve())
    })
    child.stdin?.end()
    child.kill()
    const t = setTimeout(() => {
      // 그래도 남아 있으면 우리가 띄운 PID 의 프로세스 트리만 끝낸다.
      if (process.platform === 'win32' && child.pid && !this.exited) {
        spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true })
      } else if (!this.exited) child.kill('SIGKILL')
    }, 2000)
    await done
    clearTimeout(t)
    this.child = null
    this.stopping = false
  }
}
