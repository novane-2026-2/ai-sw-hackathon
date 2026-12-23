// Windows UIA 도우미(GhostUia.exe serve)를 자식 프로세스로 띄우고 표준 입출력 JSON 한 줄씩 주고받는다.
//  - 입력창 글은 명령줄 인자로 넘기지 않는다(stdin 으로만).
//  - 비ASCII 는 \uXXXX 로 보내 코드페이지 문제를 없앤다.
//  - 도우미의 stderr 는 버린다. 입력창 글·응답 본문을 로그에 쓰지 않는다.
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { existsSync } from 'node:fs'
import path from 'node:path'
import readline from 'node:readline'
import { isPlaceId, type Attachments, type CaptureResult, type TargetFailCode, type TargetFailure, type TargetPort, type UndoResult, type WriteResult } from './target'
import type { UsageRead } from './usageWatch'

const FAIL_CODES: ReadonlySet<string> = new Set<TargetFailCode>([
  'NOT_TARGET', 'READ_FAILED', 'TARGET_CHANGED', 'STALE', 'COPY_ONLY', 'WRITE_FAILED', 'UNAVAILABLE', 'BAD_REQUEST', 'INTERNAL',
])

export function asciiJson(value: unknown): string {
  return JSON.stringify(value).replace(/[\u007f-\uffff]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'))
}

/** 빌드된 도우미 위치. GHOST_UIA_HELPER 로 바꿀 수 있다. 없으면 null. */
export function resolveHelperPath(desktopRoot: string, env: NodeJS.ProcessEnv = process.env): string | null {
  const override = env['GHOST_UIA_HELPER']
  if (override) return existsSync(override) ? override : null
  for (const cfg of ['Release', 'Debug']) {
    const p = path.join(desktopRoot, 'uia-helper', 'bin', cfg, 'net10.0-windows', 'GhostUia.exe')
    if (existsSync(p)) return p
  }
  return null
}

type Pending = { resolve: (v: Record<string, unknown>) => void; timer: NodeJS.Timeout }

export type HelperOptions = { captureTimeoutMs?: number; writeTimeoutMs?: number; usageTimeoutMs?: number }
export type UsageReply = { ok: true; usage: UsageRead } | TargetFailure

export class HelperClient implements TargetPort {
  private proc: ChildProcessWithoutNullStreams | null = null
  private pending = new Map<number, Pending>()
  private nextId = 1
  private dead: string | null = null
  private readonly captureTimeoutMs: number
  private readonly writeTimeoutMs: number
  private readonly usageTimeoutMs: number

  constructor(private readonly command: string, private readonly args: string[] = ['serve'], opts: HelperOptions = {}) {
    this.captureTimeoutMs = opts.captureTimeoutMs ?? 2000
    this.writeTimeoutMs = opts.writeTimeoutMs ?? 5000
    this.usageTimeoutMs = opts.usageTimeoutMs ?? 8000
  }

  start(): void {
    if (this.proc) return
    const proc = spawn(this.command, this.args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
    this.proc = proc
    proc.stderr.resume() // 버린다
    proc.stdin.on('error', () => this.markDead('도우미 입력이 닫혔습니다.'))
    proc.on('error', () => this.markDead('도우미를 실행하지 못했습니다.'))
    proc.on('exit', () => this.markDead('도우미가 종료되었습니다.'))
    const rl = readline.createInterface({ input: proc.stdout })
    rl.on('line', (line) => this.onLine(line))
  }

  get alive(): boolean {
    return this.proc !== null && this.dead === null
  }

  private markDead(reason: string): void {
    if (this.dead === null) this.dead = reason
    for (const [id, p] of this.pending) {
      clearTimeout(p.timer)
      p.resolve({ ok: false, code: 'UNAVAILABLE', message: this.dead })
      this.pending.delete(id)
    }
  }

  private onLine(line: string): void {
    let msg: unknown
    try {
      msg = JSON.parse(line)
    } catch {
      return
    }
    if (typeof msg !== 'object' || msg === null) return
    const rec = msg as Record<string, unknown>
    const id = rec['id']
    if (typeof id !== 'number') return
    const p = this.pending.get(id)
    if (!p) return // 시간 초과 뒤 늦게 온 응답은 버린다
    clearTimeout(p.timer)
    this.pending.delete(id)
    p.resolve(rec)
  }

  request(op: string, payload: Record<string, unknown>, timeoutMs: number): Promise<Record<string, unknown>> {
    if (!this.proc) this.start()
    if (this.dead !== null || !this.proc) return Promise.resolve({ ok: false, code: 'UNAVAILABLE', message: this.dead ?? '도우미 없음' })
    const id = this.nextId++
    const proc = this.proc
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        resolve({ ok: false, code: 'UNAVAILABLE', message: '도우미 응답 시간이 초과되었습니다.', timeout: true })
      }, timeoutMs)
      this.pending.set(id, { resolve, timer })
      proc.stdin.write(asciiJson({ ...payload, id, op }) + '\n')
    })
  }

  async ping(): Promise<boolean> {
    const r = await this.request('ping', {}, this.captureTimeoutMs)
    return r['ok'] === true
  }

  async windowStyle(hwnd: number): Promise<Record<string, unknown>> {
    return this.request('windowStyle', { hwnd }, this.captureTimeoutMs)
  }

  async capture(): Promise<CaptureResult> {
    const r = await this.request('capture', {}, this.captureTimeoutMs)
    if (r['ok'] !== true) return toFailure(r)
    const { targetId, target: place, platform, text, empty, placeholder, canApply, composing } = r
    if (typeof targetId !== 'string' || !isPlaceId(place) || (platform !== 'chatgpt' && platform !== 'claude') || typeof text !== 'string' || typeof empty !== 'boolean'
      || typeof placeholder !== 'boolean' || typeof canApply !== 'boolean'
      || !(composing === null || typeof composing === 'boolean')) {
      return { ok: false, code: 'INTERNAL', message: '도우미 응답 형식이 잘못되었습니다.' }
    }
    return { ok: true, targetId, place, platform, text, empty, placeholder, canApply, composing, attachments: toAttachments(r['attachments']) }
  }

  async write(targetId: string, expect: string, to: string): Promise<WriteResult> {
    const r = await this.request('write', { targetId, expect, to }, this.writeTimeoutMs)
    if (r['ok'] !== true) return toFailure(r)
    const { matched, text, undoId } = r
    if (typeof matched !== 'boolean' || !(text === null || typeof text === 'string') || typeof undoId !== 'string') {
      return { ok: false, code: 'INTERNAL', message: '도우미 응답 형식이 잘못되었습니다.' }
    }
    return { ok: true, matched, text, undoId }
  }

  async undo(undoId: string): Promise<UndoResult> {
    const r = await this.request('undo', { undoId }, this.writeTimeoutMs)
    if (r['ok'] !== true) return toFailure(r)
    const { matched, text } = r
    if (typeof matched !== 'boolean' || !(text === null || typeof text === 'string')) {
      return { ok: false, code: 'INTERNAL', message: '도우미 응답 형식이 잘못되었습니다.' }
    }
    return { ok: true, matched, text }
  }

  /** Claude 앱에 보이는 /context 결과의 숫자와 상태. 도우미는 요청을 하나씩 처리하므로 글 읽기·쓰기용 도우미에는 부르지 않는다. */
  async usage(salt: string): Promise<UsageReply> {
    const r = await this.request('usage', { salt }, this.usageTimeoutMs)
    return r['ok'] === true ? toUsage(r) : toFailure(r)
  }

  release(targetId: string): void {
    if (this.alive) void this.request('release', { targetId }, this.captureTimeoutMs)
  }

  /** now: 기다리지 않고 바로 끝낸다(읽기만 하는 도우미용). */
  dispose(now = false): void {
    const proc = this.proc
    this.markDead('도우미를 종료했습니다.')
    if (proc) {
      proc.stdin.end() // stdin 을 닫으면 도우미가 스스로 끝난다
      if (now) { proc.kill(); return }
      const t = setTimeout(() => { if (proc.exitCode === null) proc.kill() }, 1000)
      t.unref()
    }
  }
}

/** 형식이 다르면 모름(null)으로 본다. 수만 옮겨 담아 다른 값이 섞여 들어오지 않게 한다. */
function toAttachments(v: unknown): Attachments | null {
  if (typeof v !== 'object' || v === null) return null
  const { image, pdf, other } = v as Record<string, unknown>
  const isCount = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 0
  return isCount(image) && isCount(pdf) && isCount(other) ? { image, pdf, other } : null
}

/** 숫자와 상태만 옮긴다. 읽었다고 하면서 숫자가 이상하면 모름으로 본다. */
function toUsage(r: Record<string, unknown>): UsageReply {
  const count = (v: unknown): number | null => (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : null)
  const conversation = count(r['conversation'])
  const none = { used: null, max: null, messages: null, conversation }
  if (r['status'] === 'notfound') return { ok: true, usage: { state: 'notfound', ...none } }
  const used = count(r['used']), max = count(r['max']), messages = count(r['messages'])
  const age = r['age']
  if (r['status'] !== 'found' || used === null || !max || messages === null || messages > used || (age !== 'latest' && age !== 'earlier')) {
    return { ok: true, usage: { state: 'unknown', ...none } }
  }
  return { ok: true, usage: { state: age, used, max, messages, conversation } }
}

function toFailure(r: Record<string, unknown>): TargetFailure {
  const code = typeof r['code'] === 'string' && FAIL_CODES.has(r['code']) ? (r['code'] as TargetFailCode) : 'INTERNAL'
  const message = typeof r['message'] === 'string' ? r['message'] : '도우미 오류'
  return { ok: false, code, message }
}
