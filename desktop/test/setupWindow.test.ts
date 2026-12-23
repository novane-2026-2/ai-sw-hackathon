// Exercise the real main-process setup lifecycle with a synthetic Electron host.
// No OS installer, running Ollama server or personal userData is used.
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { modelPreferences, system, type SetupState } from '../src/main/modelSetup'
import { MODEL, type ModelStatus } from '../src/main/ollamaModel'

test('isolated first launch, IPC restrictions, remembered choices, repair and tray reset', async t => {
  const root = mkdtempSync(path.join(tmpdir(), 'ghost-model-ui-'))
  const url = 'file:///C:/ghost/ui/dist/setup.html'
  const ipc = new Map<string, (e: unknown, arg?: unknown) => unknown>()
  const windows: WindowHost[] = []
  let status: ModelStatus = 'ready'
  let probes = 0
  class WindowHost extends EventEmitter {
    destroyed = false
    shown = false
    mainFrame = { url }
    state?: SetupState
    webContents = Object.assign(new EventEmitter(), {
      mainFrame: this.mainFrame,
      send: (_channel: string, state: SetupState) => { this.state = state },
    })
    constructor(options: Electron.BrowserWindowConstructorOptions) {
      super()
      assert.equal(options.webPreferences?.sandbox, true)
      assert.equal(options.webPreferences?.nodeIntegration, false)
      assert.equal(options.webPreferences?.contextIsolation, true)
      assert.equal(path.basename(options.webPreferences?.preload ?? ''), 'modelSetup.js')
      windows.push(this)
    }
    async loadURL(value: string) { assert.equal(value, url) }
    isDestroyed() { return this.destroyed }
    isVisible() { return this.shown }
    isMinimized() { return false }
    focus() {}
    show() { this.shown = true }
    close() { this.destroyed = true; this.emit('closed') }
    event() { return { sender: this.webContents, senderFrame: this.mainFrame } }
  }
  const electron = require.resolve('electron')
  const previous = require.cache[electron]
  const mock = {
    BrowserWindow: WindowHost, app: { getPath: () => root, isPackaged: true },
    ipcMain: { handle: ipc.set.bind(ipc), removeHandler: ipc.delete.bind(ipc) },
  }
  require.cache[electron] = { exports: mock } as unknown as NodeModule
  t.after(() => {
    if (previous) require.cache[electron] = previous
    else delete require.cache[electron]
    rmSync(root, { recursive: true, force: true })
  })
  t.mock.method(system, 'checkModel', async () => { probes++; return status })
  t.mock.method(system, 'freeModelGB', async () => 15)
  const { openSetup } = require('../src/main/setupWindow') as typeof import('../src/main/setupWindow')
  const open = (startup = true) => openSetup(url, () => {}, false, startup)
  const next = () => new Promise<void>(done => setImmediate(done))
  const prefs = modelPreferences(root)
  const first = open()
  await next()
  const win = windows[0]
  assert.equal(win.state?.phase, 'ready')
  assert.equal(win.shown, true)
  assert.equal(prefs.read(), undefined)
  await open(false)
  assert.equal(windows.length, 1)
  ipc.get('setup:action')!({ ...win.event(), senderFrame: { url } }, 'skip')
  ipc.get('setup:action')!({ ...win.event(), sender: {} }, 'skip')
  assert.equal(prefs.read(), undefined)
  ipc.get('setup:action')!(win.event(), 'enable')
  assert.equal(await first, MODEL)
  assert.equal(prefs.read(), MODEL)
  assert.equal(ipc.size, 0)
  assert.equal(await open(), MODEL)
  assert.equal(windows[1].shown, false)
  status = 'missing'
  const repair = open()
  await next()
  assert.equal(windows[2].state?.phase, 'missing')
  assert.equal(windows[2].shown, true)
  ipc.get('setup:action')!(windows[2].event(), 'skip')
  assert.equal(await repair, 'basic')
  const before = probes
  assert.equal(await open(), 'basic')
  assert.equal(probes, before)
  const tray = open(false)
  await next()
  assert.equal(windows[3].state?.phase, 'missing')
  windows[3].close()
  assert.equal(await tray, undefined)
  assert.equal(prefs.read(), 'basic')
  assert.equal(ipc.size, 0)
})
