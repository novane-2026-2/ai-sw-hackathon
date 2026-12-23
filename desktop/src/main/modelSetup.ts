import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { checkModel, MODEL, pullModel, type ModelProgress, type ModelStatus } from './ollamaModel'
import { findOllama, freeModelGB, installOllama, startOllama } from './ollamaWindows'

export type ModelChoice = 'basic' | typeof MODEL
type Phase = 'checking' | 'install' | 'starting' | 'waiting' | 'missing' | 'pulling' | 'ready' | 'error'
type Reason = 'disk' | 'download' | 'connection' | 'invalid' | 'start' | 'install' | 'save'
export type SetupState = Partial<ModelProgress> & {
  seq: number; phase: Phase; active: boolean; freeGB?: number; reason?: Reason
}

// Persist a choice, never an endpoint, a model supplied by a page or a credential.
export function modelPreferences(folder: string) {
  const file = join(folder, 'local-model.json')
  return {
    read(): ModelChoice | undefined {
      try {
        const value = JSON.parse(readFileSync(file, 'utf8'))
        if (value.version === 1 && (value.choice === MODEL || value.choice === 'basic')) return value.choice
      } catch { /* First launch, unreadable or invalid preference. */ }
      return undefined
    },
    write(choice: ModelChoice) {
      writeFileSync(file + '.tmp', JSON.stringify({ version: 1, choice }))
      renameSync(file + '.tmp', file)
    },
  }
}

export function modelEnvironment(choice: ModelChoice): NodeJS.ProcessEnv {
  return choice === MODEL ? {
    GHOST_ONEWAY: '1', GHOST_LLM_MODEL: MODEL, GHOST_LLM_BASE_URL: 'http://127.0.0.1:11434/v1',
  } : {}
}

export const system = {
  checkModel, pullModel, findOllama, freeModelGB, installOllama, startOllama,
  wait: (ms: number, signal: AbortSignal) => sleep(ms, undefined, { signal }),
}

// One controller per setup window. An abort also invalidates late output from
// a previous check, a running WinGet process or a cancelled pull.
export class ModelSetup {
  private stop = new AbortController()
  private closed = false
  private state: SetupState
  constructor(active: boolean, private readonly events: {
    update: (state: SetupState) => void
    website: () => Promise<void>
    finish: (choice?: ModelChoice) => void
  }, private readonly host = system) {
    this.state = { seq: 0, phase: 'checking', active }
  }

  snapshot(): SetupState { return { ...this.state } }

  private next(phase: Phase, extra: Partial<ModelProgress> & { reason?: Reason; freeGB?: number } = {}) {
    if (this.closed) return
    this.state = { seq: this.state.seq + 1, active: this.state.active, phase, ...extra }
    this.events.update(this.snapshot())
  }

  private begin(phase: Phase) {
    this.stop.abort()
    this.stop = new AbortController()
    this.next(phase)
    return this.stop.signal
  }

  close() {
    this.closed = true
    this.stop.abort()
  }

  private finish(choice?: ModelChoice) {
    try {
      this.events.finish(choice)
      this.close()
    } catch {
      this.stop.abort()
      this.next('error', { reason: 'save' })
    }
  }

  private async display(status: ModelStatus, signal: AbortSignal) {
    const freeGB = status === 'missing' ? await this.host.freeModelGB() : undefined
    if (signal.aborted) return
    if (status === 'ready') this.next('ready')
    else if (status === 'missing') this.next('missing', { freeGB })
    else this.next('error', { reason: status === 'invalid' ? 'invalid' : 'connection' })
  }

  private async poll(signal: AbortSignal, installing: boolean) {
    // A GUI installer may wait for the person to finish its own wizard.
    for (let i = 0; i < (installing ? 600 : 15); i++) {
      await this.host.wait(installing ? 1500 : 750, signal)
      const status = await this.host.checkModel(signal)
      if (signal.aborted) return
      if (status !== 'offline') return this.display(status, signal)
    }
    this.next('error', { reason: installing ? 'install' : 'start' })
  }

  async check() {
    const signal = this.begin('checking')
    try {
      const status = await this.host.checkModel(signal)
      if (signal.aborted) return
      if (status !== 'offline') return await this.display(status, signal)
      const exe = await this.host.findOllama()
      if (signal.aborted) return
      if (!exe) return this.next('install')
      this.next('starting')
      await this.host.startOllama(exe)
      if (!signal.aborted) await this.poll(signal, false)
    } catch {
      if (!signal.aborted) this.next('error', { reason: 'start' })
    }
  }

  private async install(web: boolean) {
    const signal = this.begin('waiting')
    const failed = () => {
      if (signal.aborted) return
      this.stop.abort()
      this.next('error', { reason: 'install' })
    }
    try {
      if (web) await this.events.website()
      else {
        try { await this.host.installOllama(failed) }
        catch { if (!signal.aborted) await this.events.website() }
      }
      if (!signal.aborted) await this.poll(signal, true)
    } catch { failed() }
  }

  private async download() {
    const signal = this.begin('pulling')
    try {
      // Another app may have installed the model since the prompt was shown.
      const status = await this.host.checkModel(signal)
      if (signal.aborted) return
      if (status !== 'missing') return await this.display(status, signal)
      await this.host.pullModel(p => {
        if (!signal.aborted) this.next('pulling', p)
      }, signal)
      if (!signal.aborted) this.next('ready')
    } catch (e) {
      if (!signal.aborted) this.next('error', { reason: e instanceof Error && e.message === 'disk' ? 'disk' : 'download' })
    }
  }

  async action(name: unknown) {
    if (this.closed) return
    const { phase, reason } = this.state
    if (name === 'close') return this.finish()
    if (name === 'skip') return this.finish('basic')
    if (name === 'retry' && ['waiting', 'install', 'error', 'missing'].includes(phase)) return this.check()
    if (name === 'install' && phase === 'install') return this.install(false)
    if (name === 'website' && (phase === 'waiting' || reason === 'install')) return this.install(true)
    if (name === 'cancel' && phase === 'pulling') return this.check()
    if (name === 'pull' && phase === 'missing') return this.download()
    if (name === 'enable' && phase === 'ready') {
      const signal = this.begin('checking')
      const status = await this.host.checkModel(signal)
      if (signal.aborted) return
      if (status === 'ready') this.finish(MODEL)
      else await this.display(status, signal)
    }
  }
}
