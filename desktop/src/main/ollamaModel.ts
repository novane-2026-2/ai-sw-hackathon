import http from 'node:http'

export const MODEL = 'qwen3.5:9b'
export type ModelStatus = 'ready' | 'missing' | 'offline' | 'invalid'
export type ModelProgress = { completed: number; total: number; verifying: boolean }

// No caller-supplied host, credentials, proxy, model name or redirects. The
// Ollama daemon, not Electron, downloads and validates the weights.
function request(pull: boolean, signal: AbortSignal): Promise<http.IncomingMessage> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted()
    const req = http.request({
      hostname: '127.0.0.1', port: 11434, agent: false, signal,
      path: pull ? '/api/pull' : '/api/tags', method: pull ? 'POST' : 'GET',
      headers: pull ? { 'Content-Type': 'application/json' } : {},
    }, resolve)
    req.on('error', reject)
    req.end(pull ? JSON.stringify({ model: MODEL, stream: true }) : undefined)
  })
}

export async function checkModel(signal?: AbortSignal): Promise<ModelStatus> {
  const deadline = AbortSignal.timeout(2_000)
  const stop = signal ? AbortSignal.any([signal, deadline]) : deadline
  let response: http.IncomingMessage | undefined
  try {
    response = await request(false, stop)
    if (response.statusCode !== 200) return 'invalid'
    let body = ''
    for await (const chunk of response.setEncoding('utf8')) {
      body += chunk
      if (body.length > 4 * 1024 * 1024) return 'invalid'
    }
    stop.throwIfAborted()
    const list = JSON.parse(body)?.models
    if (!Array.isArray(list)) return 'invalid'
    let found = false
    for (const row of list) {
      if (typeof (row?.name ?? row?.model) !== 'string') return 'invalid'
      if (row.name !== MODEL && row.model !== MODEL) continue
      // A local tag may point to a remote Ollama model. Never select it or
      // silently overwrite a conflicting alias by treating it as absent.
      if ((row.name ?? MODEL) !== MODEL || (row.model ?? MODEL) !== MODEL ||
          row.remote_host || row.remote_model || !Number.isSafeInteger(row.size) || row.size <= 0) return 'invalid'
      found = true
    }
    return found ? 'ready' : 'missing'
  } catch {
    return response && !stop.aborted ? 'invalid' : 'offline'
  } finally {
    response?.destroy()
  }
}

function diskFull(message: unknown): boolean {
  return typeof message === 'string' &&
    /no space left|not enough (?:disk )?space|disk (?:is )?full|insufficient disk space|ENOSPC|디스크.{0,30}공간.{0,10}부족/i.test(message)
}

/** Ollama emits NDJSON, including in-band errors even after HTTP 200. */
export async function pullModel(onProgress: (p: ModelProgress) => void, signal: AbortSignal): Promise<void> {
  const idle = new AbortController()
  const stop = AbortSignal.any([signal, idle.signal])
  const timer = setTimeout(() => idle.abort(), 120_000)
  const layers = new Map<string, { done: number; size: number }>()
  let completed = 0, total = 0, verifying = false, success = false
  let failure = 'failed'
  let response: http.IncomingMessage | undefined

  function readLine(line: string): void {
    if (line.length > 65536 || success) throw new Error()
    const row = JSON.parse(line)
    if (row?.error) {
      if (diskFull(row.error)) failure = 'disk'
      throw new Error()
    }
    if (response?.statusCode !== 200 || typeof row?.status !== 'string') throw new Error()
    success = row.status === 'success'
    if (success || /^(verifying|writing manifest)/.test(row.status)) {
      if (!verifying) onProgress({ completed, total, verifying: true })
      verifying = true
      return
    }
    // Each digest has its own cumulative counter, repeated on retries.
    if (typeof row.digest !== 'string' || !row.digest || !row.total) return
    const prev = layers.get(row.digest) ?? { done: 0, size: 0 }
    const size = row.total, count = row.completed ?? 0
    if (!Number.isSafeInteger(size) || !Number.isSafeInteger(count) || count < 0 || count > size ||
        (prev.size && size !== prev.size)) throw new Error()
    const done = Math.max(count, prev.done)
    if (prev.size === size && done === prev.done) return
    total += size - prev.size
    completed += done - prev.done
    layers.set(row.digest, { done, size })
    if (!Number.isSafeInteger(total) || layers.size > 256) throw new Error()
    onProgress({ completed, total, verifying })
  }

  try {
    response = await request(true, stop)
    let pending = ''
    for await (const chunk of response.setEncoding('utf8')) {
      stop.throwIfAborted()
      timer.refresh()
      const lines = (pending + chunk).split('\n')
      pending = lines.pop()!
      if (pending.length > 65536) throw new Error()
      for (const line of lines) {
        if (line.trim()) readLine(line)
        stop.throwIfAborted()
      }
    }
    if (pending.trim()) readLine(pending)
    if (!success) throw new Error()
    failure = 'verification'
    if (await checkModel(stop) !== 'ready') throw new Error()
    stop.throwIfAborted()
  } catch {
    // Never surface a daemon-provided message, local path or connection error.
    throw new Error(signal.aborted ? 'cancelled' : idle.signal.aborted ? 'timeout' : failure)
  } finally {
    clearTimeout(timer)
    response?.destroy()
  }
}
