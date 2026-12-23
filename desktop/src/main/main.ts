// GHOST Electron main.
//   electron . --demo            가짜 분석기(서버·UI 없이) + 실제 UIA 도우미
//   electron . --demo --fake-target   가짜 분석기 + 가짜 입력창(Chrome 없이 화면만 볼 때)
//   --smoke                      창을 띄워 브리지·창 속성을 스스로 확인하고 종료(자동 검사용)
// 실사용 경로(FastAPI)는 아직 없다. --demo 가 아니면 "연결 안 됨"으로 표시하고 몰래 데모로 바꾸지 않는다.
import { app, BrowserWindow, clipboard, ipcMain, screen, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import type { Snapshot } from '../contract'
import { MockAnalyzer, type Analyzer } from './analyzer'
import { HelperClient, resolveHelperPath } from './helperClient'
import { Session } from './session'
import { FakeTarget, UnavailableTarget, type TargetPort } from './target'
import { fail, parseCommand } from './validate'

const argv = process.argv
const DEMO = argv.includes('--demo')
const SMOKE = argv.includes('--smoke')
// 자동 검사(--smoke)는 사용자의 실제 입력창을 읽지 않도록 항상 가짜 입력창을 쓴다.
const FAKE_TARGET = argv.includes('--fake-target') || SMOKE
const POLL_MS = 250

const desktopRoot = app.getAppPath()
const overlayHtml = path.join(desktopRoot, 'dist', 'ui', 'renderer', 'overlay.html')
const overlayUrl = pathToFileURL(overlayHtml).href
const preloadJs = path.join(desktopRoot, 'dist', 'src', 'preload', 'preload.js')

let overlay: BrowserWindow | null = null
let session: Session | null = null
let target: TargetPort | null = null
let helper: HelperClient | null = null
let pollTimer: NodeJS.Timeout | null = null
let fakeTarget: FakeTarget | null = null

// 입력창 글은 절대 넘기지 않는다. Session 은 ID·길이 같은 메타만 log 로 보낸다.
const log = (msg: string) => {
  if (DEMO || SMOKE) console.log('[ghost] ' + msg)
}

function makeTarget(): TargetPort {
  if (FAKE_TARGET) {
    const fake = new FakeTarget()
    fake.addField({ id: 'fake-1', text: '이 PPT 좀 줄여줘.', canApply: true, placeholder: '무엇이든 요청하세요' })
    fake.focus('fake-1')
    fakeTarget = fake
    log('가짜 입력창 사용(--fake-target). 실제 Chrome 은 건드리지 않습니다.')
    return fake
  }
  if (process.platform !== 'win32') return new UnavailableTarget('Windows 전용 도우미입니다. 이 OS 는 아직 지원하지 않습니다.')
  const exe = resolveHelperPath(desktopRoot)
  if (!exe) return new UnavailableTarget('GhostUia.exe 가 없습니다. npm run build 로 도우미를 빌드하세요.')
  helper = new HelperClient(exe)
  helper.start()
  return helper
}

function makeAnalyzer(): { analyzer: Analyzer | null; connection: Snapshot['connection'] } {
  if (DEMO) return { analyzer: new MockAnalyzer(300), connection: 'demo' }
  return { analyzer: null, connection: 'offline' }
}

function trusted(e: IpcMainInvokeEvent | IpcMainEvent): boolean {
  return overlay !== null && e.sender === overlay.webContents && e.senderFrame?.url === overlayUrl
}

function createOverlay(): BrowserWindow {
  const area = screen.getPrimaryDisplay().workArea
  const width = 360
  const height = 520
  const win = new BrowserWindow({
    width, height,
    x: area.x + area.width - width - 24,
    y: area.y + area.height - height - 24,
    frame: false,
    resizable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    // 핵심: 눌러도 활성화되지 않는 창(Windows WS_EX_NOACTIVATE). Chrome 입력창의 포커스를 유지해야
    // 도우미의 "같은 입력창 포커스" 확인을 통과할 수 있다. 이 확인은 풀지 않는다.
    focusable: false,
    show: false,
    backgroundColor: '#fffdf7',
    webPreferences: {
      preload: preloadJs,
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      spellcheck: false,
    },
  })
  win.setAlwaysOnTop(true, 'floating')
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (e) => e.preventDefault())
  win.once('ready-to-show', () => win.showInactive())
  void win.loadFile(overlayHtml)
  return win
}

function registerIpc(): void {
  ipcMain.handle('ghost:getState', (e) => {
    if (!trusted(e) || !session) throw new Error('untrusted')
    return session.getState()
  })
  ipcMain.handle('ghost:command', async (e, raw: unknown) => {
    if (!trusted(e) || !session) return fail('UNAUTHORIZED', '허용되지 않은 화면입니다.')
    const cmd = parseCommand(raw)
    if (!cmd) return fail('BAD_REQUEST', '잘못된 명령입니다.')
    return session.command(cmd)
  })
}

async function runSmoke(win: BrowserWindow): Promise<number> {
  await new Promise<void>((resolve) => win.webContents.once('did-finish-load', () => resolve()))
  await new Promise((r) => setTimeout(r, 300))
  const checks: Record<string, unknown> = {}
  checks['bridgeKeys'] = await win.webContents.executeJavaScript('Object.keys(window.ghost ?? {}).sort().join(",")')
  checks['requireHidden'] = await win.webContents.executeJavaScript('typeof require === "undefined" && typeof process === "undefined"')
  checks['stateSeq'] = await win.webContents.executeJavaScript('window.ghost.getState().then(s => typeof s.seq === "number")')
  checks['rendered'] = await win.webContents.executeJavaScript('document.getElementById("status")?.textContent?.length > 0')
  checks['focusable'] = win.isFocusable()
  checks['focusedAfterShow'] = win.isFocused()
  if (!helper && process.platform === 'win32') {
    // 창 속성 확인에만 도우미를 쓴다(입력창은 읽지 않음).
    const exe = resolveHelperPath(desktopRoot)
    if (exe) helper = new HelperClient(exe)
  }
  if (helper) {
    const hwnd = win.getNativeWindowHandle()
    const n = hwnd.length >= 8 ? Number(hwnd.readBigUInt64LE(0)) : hwnd.readUInt32LE(0)
    checks['windowStyle'] = await helper.windowStyle(n)
  }
  // window.ghost 만으로 흐름 끝까지: 분석 → body 선택 → Allow → 되돌리기 (가짜 입력창)
  checks['flow'] = await win.webContents.executeJavaScript(`(async () => {
    const g = window.ghost
    const wait = (pred) => new Promise((res, rej) => {
      const t = setTimeout(() => { off(); rej(new Error('timeout')) }, 4000)
      const off = g.subscribe((s) => { if (pred(s)) { clearTimeout(t); off(); res(s) } })
      g.getState().then((s) => { if (pred(s)) { clearTimeout(t); off(); res(s) } })
    })
    let s = await wait((s) => s.draft !== null)
    const d = s.draft
    await g.command({ type: 'review', draftId: d.draftId, revision: d.revision, choiceId: null, remote: false })
    s = await wait((s) => s.analysis && s.analysis.status === 'clarify')
    await g.command({ type: 'review', draftId: d.draftId, revision: d.revision, choiceId: 'body', remote: false })
    s = await wait((s) => s.analysis && s.analysis.status === 'suggest')
    const a = s.analysis
    const forged = await g.command({ type: 'apply', suggestionId: a.suggestionId, draftId: a.draftId, revision: a.revision, text: 'x' })
    await g.command({ type: 'apply', suggestionId: a.suggestionId, draftId: a.draftId, revision: a.revision })
    s = await wait((s) => s.undoId !== null && !s.busy)
    const second = await g.command({ type: 'apply', suggestionId: a.suggestionId, draftId: a.draftId, revision: a.revision })
    const appliedText = s.draft.text
    await g.command({ type: 'undo', undoId: s.undoId })
    s = await wait((s) => s.undoId === null && !s.busy && s.stats.undone === 1)
    return { forged: forged.code, second: second.code, appliedText, restored: s.draft.text }
  })()`)
  const flow = checks['flow'] as Record<string, unknown>
  const flowOk = flow['forged'] === 'BAD_REQUEST' && flow['second'] === 'STALE'
    && typeof flow['appliedText'] === 'string' && (flow['appliedText'] as string).startsWith('슬라이드 수와 순서를 유지')
    && flow['restored'] === '이 PPT 좀 줄여줘.' && fakeTarget?.textOf('fake-1') === '이 PPT 좀 줄여줘.'
  checks['flowOk'] = flowOk
  const style = checks['windowStyle'] as Record<string, unknown> | undefined
  const ok = flowOk && checks['bridgeKeys'] === 'command,getState,subscribe'
    && checks['requireHidden'] === true && checks['stateSeq'] === true && checks['rendered'] === true
    && checks['focusable'] === false && checks['focusedAfterShow'] === false
    && (style === undefined || (style['ok'] === true && style['noActivate'] === true && style['foreground'] === false))
  console.log('[ghost-smoke] ' + JSON.stringify(checks))
  console.log(ok ? '[ghost-smoke] OK' : '[ghost-smoke] FAIL')
  return ok ? 0 : 1
}

function shutdown(): void {
  if (pollTimer) clearInterval(pollTimer)
  pollTimer = null
  target?.dispose()
  target = null
  helper?.dispose()
  helper = null
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.whenReady().then(async () => {
    target = makeTarget()
    const { analyzer, connection } = makeAnalyzer()
    session = new Session({ target, analyzer, connection, clipboard, log })
    registerIpc()
    overlay = createOverlay()
    session.subscribe((s) => {
      if (overlay && !overlay.isDestroyed()) overlay.webContents.send('ghost:state', s)
    })
    pollTimer = setInterval(() => void session?.poll(), POLL_MS)
    if (!DEMO) log('실사용 분석 서버 연결은 아직 없습니다(연결 안 됨으로 표시).')
    if (SMOKE) {
      const code = await runSmoke(overlay)
      shutdown()
      app.exit(code)
    }
  }).catch(() => {
    console.error('[ghost] 시작 실패')
    app.exit(1)
  })
  app.on('before-quit', shutdown)
  app.on('window-all-closed', () => app.quit())
}
