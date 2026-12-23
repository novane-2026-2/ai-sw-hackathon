// 로컬 분석 서버(3번 FastAPI)를 자식 프로세스로 띄우고 연결한다.
//  - 기본: 루트 .venv 의 Python 으로 `python -m server.ghost_api` (cwd = 저장소 루트).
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
import { ApiClient } from './apiClient'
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

/** 루트 .venv 의 Python. GHOST_PYTHON 으로 바꿀 수 있다. */
export function defaultPython(repoRoot: string, env: NodeJS.ProcessEnv = process.env): string {
  if (env['GHOST_PYTHON']) return env['GHOST_PYTHON']
  const win = path.join(repoRoot, '.venv', 'Scripts', 'python.exe')
  const posix = path.join(repoRoot, '.venv', 'bin', 'python')
  return process.platform === 'win32' ? win : posix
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

export type Connected = { ok: true; client: ApiClient; port: number; external: boolean }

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
    if (!existsSync(spec.cwd)) return fail('UNAVAILABLE', '서버 실행 위치를 찾을 수 없습니다.')
    const port = await choosePort(spec.preferredPort ?? DEFAULT_PORT)
    const token = newToken()
    const env: NodeJS.ProcessEnv = { ...process.env, ...spec.env, GHOST_API_TOKEN: token, GHOST_PORT: String(port) }
    delete env['GHOST_API_EXTERNAL']
    let child: ChildProcess
    try {
      child = spawn(spec.command, spec.args, { cwd: spec.cwd, env, stdio: ['ignore', 'ignore', 'ignore'], windowsHide: true })
    } catch {
      return fail('UNAVAILABLE', '분석 서버를 실행하지 못했습니다.')
    }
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
      if ('ok' in h) return { ok: true, client, port, external: false }
      last = h
      if (h.code === 'UNAUTHORIZED' || !h.retryable) break // 다른 서버가 그 포트에 있거나 버전이 다름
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
    return 'ok' in h ? { ok: true, client, port, external: true } : h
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
