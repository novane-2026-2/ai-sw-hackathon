import { app, BrowserWindow, ipcMain, shell, type IpcMainInvokeEvent } from 'electron'
import path from 'node:path'
import { sameDrive } from './fileUrl'
import { ModelSetup, modelPreferences, type ModelChoice } from './modelSetup'
import { MODEL } from './ollamaModel'

let current: BrowserWindow | null = null

export function focusSetup() {
  if (!current || current.isDestroyed()) return false
  if (current.isMinimized()) current.restore()
  current.show()
  current.focus()
  return true
}

export function closeSetup() { current?.destroy() }

// Startup runs before capture and the Python service. On subsequent starts, a
// remembered basic choice avoids even the loopback probe. A missing local model
// is never silently pulled again.
export async function openSetup(
  url: string, restrict: (win: BrowserWindow) => void, active: boolean, startup = false,
): Promise<ModelChoice | undefined> {
  if (focusSetup()) return
  const preferences = modelPreferences(app.getPath('userData'))
  const saved = startup ? preferences.read() : undefined
  if (saved === 'basic') return saved
  const win = new BrowserWindow({
    title: 'GHOST · 로컬 AI 설정', width: 510, height: 570, useContentSize: true,
    minWidth: 400, minHeight: 440, show: false, autoHideMenuBar: true, backgroundColor: '#f8f7ff',
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'modelSetup.js'),
      sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false,
      devTools: !app.isPackaged, partition: 'ghost-setup',
    },
  })
  current = win
  restrict(win)
  const trusted = (event: IpcMainInvokeEvent) => !win.isDestroyed() && event.sender === win.webContents &&
    event.senderFrame === event.sender.mainFrame && sameDrive(event.senderFrame?.url ?? '') === url

  return new Promise(resolve => {
    let result: ModelChoice | undefined
    let restoring = saved === MODEL
    const setup = new ModelSetup(active, {
      website: () => shell.openExternal('https://ollama.com/download/windows'),
      update: state => {
        if (win.isDestroyed()) return
        if (restoring && state.phase === 'ready') {
          result = MODEL
          win.close()
          return
        }
        if (state.phase !== 'checking' && state.phase !== 'starting') restoring = false
        if (!win.isVisible() && state.phase !== 'checking') win.show()
        win.webContents.send('setup:changed', state)
      },
      finish: choice => {
        if (choice) preferences.write(choice)
        result = choice
        win.close()
      },
    })
    ipcMain.handle('setup:state', event => trusted(event) ? setup.snapshot() : null)
    ipcMain.handle('setup:action', (event, name: unknown) => {
      if (trusted(event) && win.isVisible()) void setup.action(name)
    })
    win.once('closed', () => {
      setup.close()
      current = null
      ipcMain.removeHandler('setup:state')
      ipcMain.removeHandler('setup:action')
      resolve(result)
    })
    win.webContents.once('render-process-gone', () => { if (!win.isDestroyed()) win.destroy() })
    void win.loadURL(url).then(() => {
      if (win.isDestroyed()) return
      if (!restoring) win.show()
      void setup.check()
    }).catch(() => { if (!win.isDestroyed()) win.destroy() })
  })
}
