import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process'
import { lstat, statfs } from 'node:fs/promises'
import { win32 as path } from 'node:path'

// Only the main process chooses the executables. Never search cwd or PATH for a
// program to start. Custom installations can be started by the user and probed
// by the same loopback API as a default install.
interface Host {
  platform: NodeJS.Platform
  env: NodeJS.ProcessEnv
  isFile: (file: string) => Promise<boolean>
  space: (folder: string) => Promise<{ bavail: number; bsize: number }>
  launch: (file: string, args: string[], options: SpawnOptions) => Pick<ChildProcess, 'once' | 'unref'>
}

function localPath(value: string | undefined): value is string {
  return !!value && /^[A-Z]:[\\/]/i.test(value) && !value.split(/[\\/]/).includes('..')
}

// No provider keys, API tokens, inherited Electron flags or custom server
// addresses. This affects only the processes GHOST starts, never the user's
// environment or an existing Ollama server.
function childEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const safe: NodeJS.ProcessEnv = {}
  for (const name of [
    'SystemRoot', 'SystemDrive', 'windir', 'ComSpec', 'TEMP', 'TMP', 'APPDATA', 'LOCALAPPDATA',
    'USERPROFILE', 'USERNAME', 'HOMEDRIVE', 'HOMEPATH', 'ProgramData', 'ProgramFiles',
    'ProgramFiles(x86)', 'ProgramW6432', 'PUBLIC', 'PROCESSOR_ARCHITECTURE', 'NUMBER_OF_PROCESSORS',
    'OLLAMA_MODELS', 'CUDA_VISIBLE_DEVICES', 'ROCR_VISIBLE_DEVICES', 'HIP_VISIBLE_DEVICES',
  ]) {
    if (env[name] !== undefined) safe[name] = env[name]
  }
  if (localPath(safe.SystemRoot)) safe.PATH = [path.join(safe.SystemRoot, 'System32'), safe.SystemRoot].join(';')
  safe.OLLAMA_HOST = '127.0.0.1:11434'
  safe.OLLAMA_NO_CLOUD = '1'
  return safe
}

export function windowsOllama(host: Host) {
  const { env } = host
  async function findOllama(): Promise<string | null> {
    if (host.platform !== 'win32') return null
    const dirs = new Set<string>()
    if (localPath(env.LOCALAPPDATA)) dirs.add(path.join(env.LOCALAPPDATA, 'Programs', 'Ollama'))
    for (const base of [env.ProgramFiles, env.ProgramW6432]) {
      if (localPath(base)) dirs.add(path.join(base, 'Ollama'))
    }
    for (const name of ['ollama app.exe', 'ollama.exe']) {
      for (const dir of dirs) {
        const file = path.join(dir, name)
        if (await host.isFile(file)) return file
      }
    }
    return null
  }

  // The installer is interactive and can outlive this window. Successful
  // process creation is not proof of installation; /api/tags determines that.
  function launch(file: string, args: string[], onFailure?: () => void): Promise<void> {
    return new Promise((resolve, reject) => {
      const child = host.launch(file, args, {
        cwd: path.dirname(file), env: childEnv(env), shell: false, windowsHide: true,
        detached: true, stdio: 'ignore',
      })
      child.once('error', reject)
      child.once('spawn', () => {
        child.unref()
        resolve()
      })
      if (onFailure) child.once('exit', code => { if (code !== 0) onFailure() })
    })
  }

  async function startOllama(exe: string): Promise<void> {
    if (!exe || exe !== await findOllama()) throw new Error('unavailable')
    await launch(exe, [path.basename(exe) === 'ollama app.exe' ? 'hidden' : 'serve'])
  }

  async function installOllama(onFailure?: () => void): Promise<void> {
    if (host.platform !== 'win32' || !localPath(env.LOCALAPPDATA)) throw new Error('unavailable')
    // WinGet's app execution alias is a reparse point, not a regular file.
    const winget = path.join(env.LOCALAPPDATA, 'Microsoft', 'WindowsApps', 'winget.exe')
    try {
      await launch(winget, [
        'install', '--id', 'Ollama.Ollama', '--exact', '--source', 'winget',
        '--scope', 'user', '--interactive', '--no-upgrade',
      ], onFailure)
    } catch {
      throw new Error('unavailable')
    }
  }

  async function freeModelGB(): Promise<number | undefined> {
    if (host.platform !== 'win32') return
    let folder = env.OLLAMA_MODELS || (localPath(env.USERPROFILE) ? path.join(env.USERPROFILE, '.ollama', 'models') : '')
    if (!localPath(folder)) return
    // Before the first pull the model directory may not exist yet.
    for (;;) {
      try {
        const { bavail, bsize } = await host.space(folder)
        const bytes = bavail * bsize
        return Number.isFinite(bytes) && bytes >= 0 ? Math.floor(bytes / 1e8) / 10 : undefined
      } catch (error) {
        const parent = path.dirname(folder)
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT' || parent === folder) return
        folder = parent
      }
    }
  }

  return { findOllama, startOllama, installOllama, freeModelGB }
}

export const { findOllama, startOllama, installOllama, freeModelGB } = windowsOllama({
  platform: process.platform,
  env: process.env,
  isFile: file => lstat(file).then(info => info.isFile(), () => false),
  space: folder => statfs(folder),
  launch: spawn,
})
