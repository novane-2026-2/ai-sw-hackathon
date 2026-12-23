// GHOST Electron main.
//   electron . --demo            가짜 분석기(서버·UI 없이) + 실제 UIA 도우미
//   electron . --demo --fake-target   가짜 분석기 + 가짜 입력창(Chrome 없이 화면만 볼 때)
//   --smoke                      창을 띄워 브리지·창 속성을 스스로 확인하고 종료(자동 검사용)
// 유령 창: 투명·항상 위·테두리 없음·활성화되지 않음(focusable:false). 투명 영역은 클릭 통과,
// data-ghost-interactive 위에서만 마우스를 받는다. 드래그는 커서를 따라 main 이 창을 옮긴다.
// 트레이: 상태·일시정지·보이기/숨기기·원문 복사(되돌리기 실패 시)·종료. 단축키 Ctrl+Alt+G = 일시정지 전환.
//   electron . --real             실사용: 실제 도우미 + 실제 서버·엔진. 가짜 관련 옵션은 모두 무시한다
//   electron .                    위와 같지만 아래 개발용 옵션을 함께 쓸 수 있다
//   GHOST_SERVER_ROOT             server/ 와 engine/ 이 있는 폴더(기본: desktop 의 상위 폴더)
//   electron . --fake-api         실사용 경로를 desktop/test 의 가짜 서버로 시험(3번 서버가 없을 때)
//   GHOST_API_EXTERNAL=1          이미 떠 있는 개발 서버에 GHOST_API_TOKEN·GHOST_PORT 로 연결
// 서버 연결에 실패하면 "연결 안 됨"으로 표시한다. 몰래 데모로 바꾸지 않는다.
import { app, BrowserWindow, clipboard, globalShortcut, ipcMain, Menu, nativeImage, screen, shell, Tray, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import type { Failure, Snapshot } from '../contract'
import { MockAnalyzer, type Analyzer } from './analyzer'
import { allowedLlmEnv, ApiServer, DEFAULT_PORT, parsePort, realServerSpec, resolveServerRoot, type ServerSpec } from './apiServer'
import { HelperClient, resolveHelperPath } from './helperClient'
import { sameDrive } from './fileUrl'
import { clampSpritePoint, isPoint, spriteHome, type Point } from './overlayGeometry'
import { Session } from './session'
import { FakeTarget, UnavailableTarget, type TargetPort } from './target'
import { trayPng } from './trayIcon'
import { HelperUsageReader, UsageWatch } from './usageWatch'
import { fail, parseCommand } from './validate'
import { allowedHandoffLink, requestAdvice } from './advisor'
import type { ApiClient } from './apiClient'
import { isolateProvider } from '../remote'
import { modelEnvironment } from './modelSetup'
import { closeSetup, focusSetup, openSetup } from './setupWindow'

const argv = process.argv
const REAL = argv.includes('--real')
const DEMO = !REAL && argv.includes('--demo')
const SMOKE = argv.includes('--smoke')
// 개발용: 유령을 여러 위치/크기에 놓고 말풍선을 캡처한다(배치 눈으로 확인). 실사용 경로엔 영향 없음.
const CAPTURE = argv.includes('--capture')
// 자동 검사(--smoke)는 사용자의 실제 입력창을 읽지 않도록 항상 가짜 입력창을 쓴다.
const FAKE_TARGET = (!REAL && argv.includes('--fake-target')) || SMOKE
const FAKE_API = !REAL && argv.includes('--fake-api')
const EXTERNAL_API = !REAL && !SMOKE && process.env['GHOST_API_EXTERNAL'] === '1'
const externalEnv = EXTERNAL_API ? { GHOST_API_TOKEN: process.env.GHOST_API_TOKEN, GHOST_PORT: process.env.GHOST_PORT } : {}
// 자동 검사용: 서버 폴더가 없는 상황을 만든다.
const NO_SERVER = SMOKE && argv.includes('--no-server')
let llm = SMOKE || DEMO || FAKE_API ? { mode: 'off' as const, env: {} } : allowedLlmEnv(process.env)
// Explicit provider settings always take precedence over setup preferences.
const managedModel = process.platform === 'win32' && !SMOKE && !DEMO && !FAKE_API && !EXTERNAL_API &&
  llm.mode === 'off' && process.env.GHOST_ONEWAY !== '0' && (app.isPackaged || argv.includes('--setup-model'))
// Only the service gets the selected provider's credentials. UIA and renderers inherit none.
isolateProvider(process.env, false)
// 자동 검사·캡처는 사용자의 실제 기록 DB 를 열지 않고, 별도 userData 로 단일 인스턴스 잠금도 분리한다
// (실제 GHOST 가 떠 있어도 캡처가 돈다).
const smokeDataDir = (SMOKE || CAPTURE) ? mkdtempSync(path.join(os.tmpdir(), 'ghost-smoke-')) : null
if (smokeDataDir) app.setPath('userData', smokeDataDir)
const POLL_MS = 250
// 유령 그림(128px)의 화면 위치만 기억한다. 말풍선 크기·배치는 렌더러가 창(=작업 영역) 안에서 정한다.
let spritePoint: Point = { x: 0, y: 0 }
const PAUSE_SHORTCUT = 'CommandOrControl+Alt+G'
const CONNECTED_LABEL = '로컬 분석'

const desktopRoot = app.getAppPath()
// Both packaged and development builds open the team's pet. No automatic switch
// to the old box renderer if a build is missing.
const uiRoot = path.resolve(app.isPackaged ? process.resourcesPath : path.join(desktopRoot, '..'), 'ui', 'dist')
const dev = !app.isPackaged && process.env.GHOST_DEV === '1'
const pageUrl = (page: string) => dev ? 'http://127.0.0.1:5173/' + page
  : sameDrive(pathToFileURL(path.join(uiRoot, page)).href)
const overlayUrl = pageUrl('pet.html')
const preloadJs = path.join(__dirname, '..', 'preload', 'preload.js')
const helperPath = () => app.isPackaged
  ? path.join(process.resourcesPath, 'helper', 'GhostUia.exe') : resolveHelperPath(desktopRoot)
let client: ApiClient | null = null
let handoff: BrowserWindow | null = null

let overlay: BrowserWindow | null = null
let session: Session | null = null
let target: TargetPort | null = null
let helper: HelperClient | null = null
let usageWatch: UsageWatch | null = null
let pollTimer: NodeJS.Timeout | null = null
let fakeTarget: FakeTarget | null = null
let tray: Tray | null = null
let drag: { timer: NodeJS.Timeout; offset: Point; until: number } | null = null
let ignoringMouse = true
let shortcutRegistered = false
let apiServer: ApiServer | null = null
let connecting: Promise<void> | null = null
let quitting = false

// 입력창 글은 절대 넘기지 않는다. Session 은 ID·길이 같은 메타만 log 로 보낸다.
const log = (msg: string) => {
  console.log('[ghost] ' + msg)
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
  const exe = helperPath()
  if (!exe) return new UnavailableTarget('GhostUia.exe 가 없습니다. npm run build 로 도우미를 빌드하세요.')
  helper = new HelperClient(exe)
  helper.start()
  return helper
}

// 토큰 읽기는 글 읽기·쓰기와 다른 도우미 프로세스로 한다. 가짜 입력창이나 도우미가 없으면 켜지 않는다.
function makeUsageWatch(s: Session): UsageWatch | null {
  const exe = helper && !FAKE_TARGET ? helperPath() : null
  if (!exe) return null
  return new UsageWatch({
    reader: new HelperUsageReader(() => new HelperClient(exe)),
    busy: () => s.isWriting(),
    onChange: (u) => { if (overlay && !overlay.isDestroyed()) overlay.webContents.send('ghost:usage', u) },
  })
}

function makeAnalyzer(): { analyzer: Analyzer | null; connection: Snapshot['connection'] } {
  if (DEMO) return { analyzer: new MockAnalyzer(300), connection: 'demo' }
  return { analyzer: null, connection: 'offline' } // 서버가 health 를 통과한 뒤에만 붙인다
}

function serverSpec(): ServerSpec | Failure {
  const preferredPort = parsePort(process.env['GHOST_PORT']) ?? DEFAULT_PORT
  if (FAKE_API) {
    // Electron 실행 파일을 Node 로 써서 가짜 서버를 띄운다.
    return {
      command: process.execPath, args: [path.join(desktopRoot, 'dist', 'desktop', 'test', 'fakeApiServer.js')], cwd: desktopRoot,
      env: { ELECTRON_RUN_AS_NODE: '1' }, preferredPort,
    }
  }
  const spec: ServerSpec | Failure = app.isPackaged && !NO_SERVER
    ? { command: path.join(process.resourcesPath, 'service', 'ghost-service.exe'), args: [],
        cwd: process.resourcesPath, preferredPort, startupTimeoutMs: 30_000 }
    : realServerSpec(NO_SERVER ? path.join(desktopRoot, 'no-such-server') : resolveServerRoot(desktopRoot))
  if ('code' in spec) return spec
  const extraEnv: NodeJS.ProcessEnv = { ...llm.env, ...(smokeDataDir ? { GHOST_DATA_DIR: smokeDataDir } : {}) }
  return Object.keys(extraEnv).length ? { ...spec, env: { ...spec.env, ...extraEnv } } : spec
}

function connectApi(): Promise<void> {
  if (connecting) return connecting
  connecting = startApi().finally(() => { connecting = null })
  return connecting
}

async function startApi(): Promise<void> {
  if (DEMO || !session || quitting) return
  const s = session
  client = null
  s.notice(null)
  log(EXTERNAL_API ? '실행 중인 분석 서버에 연결합니다(GHOST_API_EXTERNAL=1).' : FAKE_API ? '가짜 분석 서버를 띄웁니다(--fake-api).' : '분석 서버를 띄웁니다(python -m server.ghost_api).')
  try {
    let r
    if (EXTERNAL_API) {
      r = await ApiServer.attach(externalEnv)
    } else {
      apiServer = apiServer ?? new ApiServer()
      apiServer.onExit = () => {
        log('분석 서버가 종료되었습니다. 연결 안 됨으로 표시합니다(데모로 바꾸지 않음).')
        client = null
        s.setAnalyzer(null)
        s.setHistory(null)
        s.setConnection('offline')
        s.notice({ code: 'UNAVAILABLE', message: '분석 서버가 종료되었습니다. 트레이에서 다시 연결할 수 있습니다.', retryable: true })
      }
      const spec = serverSpec()
      r = 'code' in spec ? spec : await apiServer.start(spec)
    }
    if ('ok' in r && r.engineError) {
      // 서버는 떴지만 엔진이 없다(503). 다시 띄우지 않는다. 통계·이벤트·삭제만 쓴다.
      s.setAnalyzer(null)
      s.setHistory(r.client)
      s.setConnection('offline')
      s.notice(r.engineError)
      log('분석 엔진을 불러오지 못했습니다(503). 서버를 다시 띄우지 않고 연결 안 됨으로 표시합니다.')
    } else if ('ok' in r) {
      client = r.client
      r.client.onConnection = (online) => { if (client === r.client) s.setConnection(online ? 'online' : 'offline') }
      s.setAnalyzer(r.client)
      s.setConnection('online')
      s.setHistory(r.client)
      log(`분석 서버 연결됨(127.0.0.1:${r.port}${r.external ? ', 외부' : ''}).`)
    } else {
      s.setAnalyzer(null)
      s.setHistory(null)
      s.setConnection('offline')
      s.notice(r)
      log(`분석 서버 연결 실패(${r.code}). 연결 안 됨으로 표시합니다.`)
    }
  } catch {
    s.setAnalyzer(null)
    s.setHistory(null)
    s.setConnection('offline')
    s.notice(fail('UNAVAILABLE', '분석 서버에 연결하지 못했어요. 트레이에서 다시 연결해 주세요.'))
  }
}

async function configureModel(startup: boolean): Promise<void> {
  if (!managedModel || quitting) return
  try {
    const choice = await openSetup(pageUrl('setup.html'), restrictPage, client?.petAdvisor === 'oneway', startup)
    if (quitting || !choice) return
    if (connecting) await connecting
    if (quitting) return
    llm = allowedLlmEnv(modelEnvironment(choice))
    if (!startup && session) {
      // Invalidate pending analyses before ApiServer.start replaces its own
      // child. Keep the user's overlay, input, history and tutorial in place.
      client = null
      session.setAnalyzer(null)
      session.setHistory(null)
      session.setConnection('offline')
      await connectApi()
    }
  } catch {
    log('로컬 AI 설정을 열 수 없습니다. 현재 코칭 설정을 유지합니다.')
    session?.notice(fail('UNAVAILABLE', '로컬 AI 설정을 열 수 없어요.'))
  }
}

function trusted(e: IpcMainInvokeEvent | IpcMainEvent): boolean {
  const frameUrl = (e.senderFrame?.url ?? '').split('#')[0] ?? ''
  return overlay !== null && !overlay.isDestroyed() && e.sender === overlay.webContents &&
    e.senderFrame === e.sender.mainFrame && sameDrive(frameUrl) === overlayUrl
}

function restrictPage(win: BrowserWindow, allowHandoff = false): void {
  const web = win.webContents
  web.on('will-navigate', event => event.preventDefault())
  web.on('will-attach-webview', event => event.preventDefault())
  web.setWindowOpenHandler(({ url }) => {
    if (allowHandoff && allowedHandoffLink(url)) void shell.openExternal(url).catch(() => {})
    return { action: 'deny' }
  })
  web.session.setPermissionRequestHandler((_wc, _permission, respond) => respond(false))
  web.session.setPermissionCheckHandler(() => false)
  web.session.webRequest.onBeforeRequest((request, done) => {
    const u = new URL(request.url)
    const local = ['blob:', 'data:'].includes(u.protocol) ||
      (dev && ['http:', 'ws:'].includes(u.protocol) && u.host === '127.0.0.1:5173') ||
      (!dev && u.protocol === 'file:' && sameDrive(u.href).startsWith(new URL('.', overlayUrl).href))
    done({ cancel: !local })
  })
}

async function showHandoff(): Promise<void> {
  if (handoff && !handoff.isDestroyed()) {
    if (handoff.isMinimized()) handoff.restore()
    handoff.focus()
    return
  }
  // Separate navigation, no preload, credentials, draft state or second server.
  const win = new BrowserWindow({
    width: 930, height: 810, minWidth: 420, minHeight: 520, title: 'GHOST · 새 대화로 이사',
    autoHideMenuBar: true, show: false,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false,
      devTools: !app.isPackaged, partition: 'ghost-handoff' }
  })
  handoff = win
  restrictPage(win, true)
  win.once('closed', () => { handoff = null })
  try {
    await win.loadURL(pageUrl('index.html') + '#handoff')
    if (!win.isDestroyed()) win.show()
  } catch {
    if (!win.isDestroyed()) win.destroy()
    throw new Error('handoff unavailable')
  }
}

const pointFile = () => path.join(app.getPath('userData'), 'pet-point.json')
function loadPoint(): Point {
  try {
    const p = JSON.parse(readFileSync(pointFile(), 'utf8')) as unknown
    // 다시 켰을 때 화면 밖이면 가장 가까운 모니터 안으로 옮긴다.
    if (isPoint(p)) return clampSpritePoint(p, screen.getDisplayNearestPoint(p).workArea)
  } catch { /* 처음 실행이거나 설정이 없다 */ }
  return spriteHome(screen.getPrimaryDisplay().workArea)
}
function savePoint(): void {
  try { writeFileSync(pointFile(), JSON.stringify(spritePoint)) } catch { /* 위치 저장은 선택 사항 */ }
}

// 유령을 화면의 한 지점에 놓는다. 기준은 창이 아니라 "유령 그림"이다.
//  - 유령이 있는 모니터의 작업 영역 전체를 창으로 덮는다(말풍선이 넓은 쪽으로 열릴 공간).
//  - 유령 그림만 화면 안에 있으면 어디든 갈 수 있다. 창을 옮기면 창 안의 유령 위치도 함께 보내
//    유령이 화면에서 움직이거나 튀지 않게 한다.
function placeSprite(point: Point, persist = true): void {
  if (!overlay || overlay.isDestroyed()) return
  const area = screen.getDisplayNearestPoint(point).workArea
  spritePoint = clampSpritePoint(point, area)
  const b = overlay.getBounds()
  if (b.x !== area.x || b.y !== area.y || b.width !== area.width || b.height !== area.height) {
    overlay.setBounds(area) // 유령이 있는 모니터의 작업 영역으로 맞춘다(다중 모니터·배율 대응)
  }
  overlay.webContents.send('ghostpet:event', 'anchor', { x: spritePoint.x - area.x, y: spritePoint.y - area.y })
  if (persist) savePoint()
}

function createOverlay(): BrowserWindow {
  spritePoint = loadPoint()
  const area = screen.getDisplayNearestPoint(spritePoint).workArea
  const win = new BrowserWindow({
    ...area,            // 작업 영역 전체를 덮는 투명·클릭 통과 창(유령·말풍선만 마우스를 받는다)
    frame: false,
    transparent: true,
    hasShadow: false,
    thickFrame: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    resizable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    // 핵심: 눌러도 활성화되지 않는 창(Windows WS_EX_NOACTIVATE). Chrome 입력창의 포커스를 유지해야
    // 도우미의 "같은 입력창 포커스" 확인을 통과할 수 있다. 이 확인은 풀지 않는다.
    focusable: false,
    show: false,
    backgroundColor: '#00000000',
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
  restrictPage(win)
  win.once('ready-to-show', () => win.showInactive())
  // 처음에는 전부 클릭 통과. preload 가 포인터가 버튼·캐릭터 위에 있다고 알리면 그때만 마우스를 받는다.
  win.setIgnoreMouseEvents(true, { forward: true })
  ignoringMouse = true
  win.on('closed', () => {
    overlay = null
    stopDrag()
  })
  void win.loadURL(overlayUrl).catch(() => {
    console.error('[ghost] 유령 화면이 없습니다. ui 빌드와 경로를 확인하세요.')
    app.quit()
  })
  return win
}

function setInteractive(interactive: boolean): void {
  if (!overlay || overlay.isDestroyed()) return
  if (drag && !interactive) return // 드래그 중에는 놓치지 않게 유지
  const ignore = !interactive
  if (ignore === ignoringMouse) return
  ignoringMouse = ignore
  overlay.setIgnoreMouseEvents(ignore, { forward: true })
}

// 끌기: 유령이 커서를 따라간다(창 전체는 모니터를 덮으므로 모서리까지 닿는다). 잡은 지점의
// 어긋남을 유지해 튀지 않게 한다. 끄는 동안 말풍선은 렌더러가 접으므로 방향이 깜빡이지 않는다.
function startDrag(): void {
  if (!overlay || overlay.isDestroyed() || drag) return
  const cursor = screen.getCursorScreenPoint()
  const offset = { x: spritePoint.x - cursor.x, y: spritePoint.y - cursor.y }
  const timer = setInterval(() => {
    if (!overlay || overlay.isDestroyed() || !drag || Date.now() > drag.until) return stopDrag()
    const c = screen.getCursorScreenPoint()
    placeSprite({ x: c.x + drag.offset.x, y: c.y + drag.offset.y }, false)
  }, 16)
  drag = { timer, offset, until: Date.now() + 15_000 }
}

function stopDrag(): void {
  if (!drag) return
  clearInterval(drag.timer)
  drag = null
  savePoint()
}

// 유령(pet) 화면의 키보드 이동. 유령을 x·y 만큼 옮긴다(모니터 안으로 맞춘다).
function nudgeOverlay(value: unknown): void {
  const v = value as { x?: unknown; y?: unknown } | null
  const dx = typeof v?.x === 'number' ? v.x : 0
  const dy = typeof v?.y === 'number' ? v.y : 0
  if (dx || dy) placeSprite({ x: spritePoint.x + dx, y: spritePoint.y + dy })
}

// 유령(pet) 화면의 "위치 복원": 지금 모니터의 오른쪽 아래로.
function homeOverlay(): void {
  if (!overlay || overlay.isDestroyed()) return
  placeSprite(spriteHome(screen.getDisplayNearestPoint(spritePoint).workArea))
}

function togglePause(): void {
  if (!session) return
  const s = session.getState().settings
  session.applySettings({ ...s, paused: !s.paused })
}

function toggleOverlay(): void {
  if (!overlay || overlay.isDestroyed()) {
    overlay = createOverlay()
    return
  }
  if (overlay.isVisible()) overlay.hide()
  else {
    overlay.showInactive()
    // 유령(pet) 화면이면 다시 보일 때 코칭 말풍선을 연다(창은 활성화하지 않는다).
    overlay.webContents.send('ghostpet:event', 'action', 'open')
  }
}

function updateTray(s: Snapshot): void {
  if (!tray) return
  const place = session?.place()
  const status = s.settings.paused ? '일시정지 중' : s.draft && place ? `${place} 초안 읽는 중(${s.draft.canApply ? '직접 적용 가능' : '복사만'})` : '대기 중'
  const conn = s.connection === 'demo' ? '데모(가짜 분석)' : s.connection === 'online' ? CONNECTED_LABEL : '연결 안 됨'
  tray.setToolTip(`GHOST · ${status} · ${conn}`)
  tray.setImage(nativeImage.createFromBuffer(trayPng(s.settings.paused)))
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: `GHOST · ${status}`, enabled: false },
    { label: `분석: ${conn}`, enabled: false },
    { type: 'separator' },
    { label: '일시정지', type: 'checkbox', checked: s.settings.paused, accelerator: shortcutRegistered ? PAUSE_SHORTCUT : undefined, click: togglePause },
    { label: overlay?.isVisible() === false ? '유령 보이기' : '유령 숨기기', click: () => { toggleOverlay(); updateTray(s) } },
    { label: '새 대화로 이사', click: () => void showHandoff().catch(() => session?.notice(fail('UNAVAILABLE', '이사 화면을 열 수 없어요.'))) },
    ...(managedModel ? [{ label: '로컬 AI 설정', click: () => void configureModel(false) }] : []),
    { label: '되돌리지 못한 원문 복사', enabled: session?.hasRecoverable() === true, click: () => void session?.copyRecoverable() },
    ...(DEMO ? [] : [{ label: '분석 서버 다시 연결', enabled: s.connection !== 'online' && !connecting, click: () => void connectApi() }]),
    { type: 'separator' },
    { label: '종료', click: () => app.quit() },
  ]))
}

function createTray(): void {
  tray = new Tray(nativeImage.createFromBuffer(trayPng(false)))
  tray.on('click', () => toggleOverlay())
  if (session) updateTray(session.getState())
}

function registerIpc(): void {
  // 내부 IPC(공용 브리지 아님): 클릭 통과 판정과 드래그.
  ipcMain.on('ghost:pointer', (e, interactive: unknown) => {
    if (trusted(e) && typeof interactive === 'boolean') setInteractive(interactive)
  })
  ipcMain.on('ghost:drag', (e, phase: unknown) => {
    if (!trusted(e)) return
    if (phase === 'start') startDrag()
    else if (phase === 'end') stopDrag()
  })
  // 유령(pet) 화면 전용 호스트 메시지. 끌기·키보드 이동·위치 복원·종료만 처리한다.
  // "hit"(클릭 통과 판정)은 preload 가 다루므로 여기로 오지 않는다.
  ipcMain.on('ghostpet:send', (e, event: unknown, value: unknown) => {
    if (!trusted(e)) return
    if (event === 'start') startDrag()
    else if (event === 'stop') stopDrag()
    else if (event === 'step') nudgeOverlay(value)
    else if (event === 'ready') placeSprite(spritePoint, false) // 유령 위치(anchor)를 화면에 알린다
    else if (event === 'home') homeOverlay()
    else if (event === 'menu') tray?.popUpContextMenu()
    else if (event === 'quit') app.quit()
    // 'move' 는 둘 일이 없다(끌기는 커서를 따라 간다).
  })
  ipcMain.handle('ghostpet:advisor', e => trusted(e) ? client?.petAdvisor ?? null : null)
  ipcMain.handle('ghostpet:profile', e => trusted(e) ? client?.profile ?? {} : {})
  ipcMain.handle('ghostpet:handoff', e => {
    if (!trusted(e) || !overlay?.isVisible()) throw new Error('untrusted')
    return showHandoff()
  })
  ipcMain.handle('ghostpet:advise', (e, value: unknown) => {
    if (!trusted(e) || !session || !overlay?.isVisible()) return fail('UNAUTHORIZED', '승인을 확인할 수 없어요.')
    return requestAdvice(value, client?.advisor ?? null, session)
  })
  ipcMain.handle('ghost:getState', (e) => {
    if (!trusted(e) || !session) throw new Error('untrusted')
    e.sender.send('ghost:place', session.place())
    e.sender.send('ghost:usage', usageWatch?.current() ?? null)
    return session.getState()
  })
  ipcMain.handle('ghost:command', async (e, raw: unknown) => {
    if (!trusted(e) || !session) return fail('UNAUTHORIZED', '허용되지 않은 화면입니다.')
    const cmd = parseCommand(raw)
    if (!cmd) return fail('BAD_REQUEST', '잘못된 명령입니다.')
    if ('remote' in cmd && cmd.remote) return fail('BAD_REQUEST', '초안 확인이 필요해요.')
    return session.command(cmd)
  })
}

function hwndOf(win: BrowserWindow): number {
  const h = win.getNativeWindowHandle()
  return h.length >= 8 ? Number(h.readBigUInt64LE(0)) : h.readUInt32LE(0)
}

// 실제 마우스를 창에 보내 손잡이를 끌어 본다(가짜 PointerEvent 가 아니라 webContents.sendInputEvent).
// 유령을 네 모서리에 두어 손잡이가 네 모서리(tl·tr·bl·br)에 오게 하고, 각 모서리에서 유령 반대쪽으로
// 끌어 커지는지, 반대로 끌어 작아지는지 재어 폭·높이가 모두 바뀌는지 본다. "더 커질 공간이 없는 경우"와
// "고장(공간이 있는데 안 바뀜)"은 각 위치의 상한(--bubble-w/h)과 비교해 구분한다.
async function resizeProbe(win: BrowserWindow): Promise<Record<string, unknown>> {
  const area = screen.getPrimaryDisplay().workArea
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
  const open = async (): Promise<void> => { win.webContents.send('ghostpet:event', 'action', 'open'); await wait(250) }
  const probe = (): Promise<Record<string, number | string>> => win.webContents.executeJavaScript(`(() => {
    const rr = document.getElementById('resizer');
    const r = rr.getBoundingClientRect();
    const p = document.getElementById('panel').getBoundingClientRect();
    const hx = Math.round(r.left + r.width / 2), hy = Math.round(r.top + r.height / 2);
    const el = document.elementFromPoint(hx, hy);
    // 손잡이가 실제로 모서리에서 눌리는지(버튼에 안 가렸는지), 몇 px 인지, 말풍선 크기.
    return { corner: rr.dataset.corner, hx, hy, size: Math.round(Math.min(r.width, r.height)),
      onHandle: (el === rr || rr.contains(el)) ? 1 : 0,
      hitId: String(el ? (el.id || el.closest('[id]')?.id || el.tagName) : 'none'),
      w: Math.round(p.width), h: Math.round(p.height) };
  })()`)
  const b = win.getBounds()
  const drag = async (hx: number, hy: number, dx: number, dy: number): Promise<void> => {
    const steps = 10
    const send = (type: 'mouseDown' | 'mouseUp' | 'mouseMove', x: number, y: number): void =>
      win.webContents.sendInputEvent({ type, x, y, button: 'left', clickCount: 1, globalX: b.x + x, globalY: b.y + y })
    send('mouseDown', hx, hy)
    for (let i = 1; i <= steps; i++) send('mouseMove', Math.round(hx + (dx * i) / steps), Math.round(hy + (dy * i) / steps))
    send('mouseUp', Math.round(hx + dx), Math.round(hy + dy))
    await wait(160)
  }
  const MAG = 360
  // 유령 위치 → 손잡이가 올 모서리(유령에서 먼 쪽). 모서리에서 90px 안쪽에 둔다.
  const spots: Array<[string, Point]> = [
    ['tl', { x: area.x + area.width - 90, y: area.y + area.height - 90 }],
    ['tr', { x: area.x + 90, y: area.y + area.height - 90 }],
    ['bl', { x: area.x + area.width - 90, y: area.y + 90 }],
    ['br', { x: area.x + 90, y: area.y + 90 }],
  ]
  const results: Record<string, unknown> = {}
  for (const [want, p] of spots) {
    placeSprite(p, false)
    await wait(220)
    await open()
    setInteractive(true)
    await wait(60)
    const sx = want.includes('r') ? 1 : -1, sy = want.includes('b') ? 1 : -1 // 유령에서 먼(커지는) 방향
    const start = await probe()
    await drag(start.hx as number, start.hy as number, -sx * MAG, -sy * MAG) // 유령 쪽으로: 작게
    const small = await probe()
    await drag(small.hx as number, small.hy as number, sx * MAG, sy * MAG)    // 유령 반대로: 크게
    const big = await probe()
    results[want] = { start, small, big,
      widthChanged: (big.w as number) > (small.w as number),
      heightChanged: (big.h as number) > (small.h as number) }
  }
  // 내용이 짧은 화면(설정)도 선택한 높이를 따른다 — 내용 높이로 쪼그라들지 않는지 본다.
  placeSprite(spots[0][1], false)
  await wait(200)
  await open()
  results['short'] = await win.webContents.executeJavaScript(`(async () => {
    document.getElementById('prefs').click();
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    const p = document.getElementById('panel').getBoundingClientRect();
    const cs = getComputedStyle(document.documentElement);
    return { settingsShown: !document.getElementById('settingsPage').hidden,
      panelH: Math.round(p.height), capH: parseInt(cs.getPropertyValue('--bubble-h')) || 0 };
  })()`)
  return results
}

async function runSmoke(win: BrowserWindow): Promise<number> {
  // 이미 다 불러왔으면(서버 연결을 먼저 기다린 경우) 기다리지 않는다.
  if (win.webContents.isLoading()) await new Promise<void>((resolve) => win.webContents.once('did-finish-load', () => resolve()))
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
    const exe = helperPath()
    if (exe) helper = new HelperClient(exe)
  }
  if (helper) checks['windowStyle'] = await helper.windowStyle(hwndOf(win))
  // 서버 연결에 실패한 실사용 경로: 연결 안 됨이고 데모로 바뀌지 않았는지 확인하고 끝낸다.
  const conn = session?.getState().connection
  checks['connection'] = conn
  if (!DEMO && conn !== 'online') {
    checks['offline'] = await win.webContents.executeJavaScript(`(async () => {
      const g = window.ghost
      const s = await g.getState()
      const d = s.draft
      const r = d ? await g.command({ type: 'review', draftId: d.draftId, revision: d.revision, choiceId: null, remote: false }) : null
      return { connection: s.connection, error: s.error && s.error.code, review: r && r.code, label: document.getElementById('lamp').className }
    })()`)
    const off = checks['offline'] as Record<string, unknown>
    const ok = off['connection'] === 'offline' && off['review'] === 'UNAVAILABLE' && off['error'] === 'UNAVAILABLE' && off['label'] === 'offline'
    console.log('[ghost-smoke] ' + JSON.stringify(checks))
    console.log(ok ? '[ghost-smoke] OK (연결 안 됨, 데모로 바꾸지 않음)' : '[ghost-smoke] FAIL')
    return ok ? 0 : 1
  }
  // window.ghost 만으로 흐름 끝까지: 분석 → body 선택 → Allow → 되돌리기 (가짜 입력창)
  checks['flow'] = await win.webContents.executeJavaScript(`(async () => {
    const g = window.ghost
    const wait = (pred) => new Promise((res, rej) => {
      const t = setTimeout(() => { off(); rej(new Error('timeout')) }, 4000)
      const off = g.subscribe((s) => { if (pred(s)) { clearTimeout(t); off(); res(s) } })
      g.getState().then((s) => { if (pred(s)) { clearTimeout(t); off(); res(s) } })
    })
    const paint = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    let s = await wait((s) => s.draft !== null)
    if (document.getElementById('editorPage').hidden) document.getElementById('pet').click()
    await paint()
    const d = s.draft
    await g.command({ type: 'review', draftId: d.draftId, revision: d.revision, choiceId: null, remote: false })
    s = await wait((s) => s.analysis && s.analysis.status === 'clarify')
    await g.command({ type: 'review', draftId: d.draftId, revision: d.revision, choiceId: 'body', remote: false })
    s = await wait((s) => s.analysis && s.analysis.status === 'suggest')
    // 모델 추천: 버튼을 눌러 묻고, 돌아오면 같은 제안이 그대로 있어야 한다.
    await paint()
    const before = s.analysis.suggestionId
    document.getElementById('askModel').click()
    s = await wait((s) => s.draft && s.draft.source === 'manual' && s.analysis)
    await paint()
    const ask = { status: s.analysis.status, skill: s.analysis.skill,
      shown: !!s.analysis.tip && document.getElementById('reply').textContent.includes(s.analysis.tip),
      applyHidden: !document.getElementById('apply') }
    document.getElementById('askBack').click()
    s = await wait((s) => s.draft && s.draft.source !== 'manual')
    await paint()
    ask.sameSuggestion = s.analysis !== null && s.analysis.suggestionId === before
    const a = s.analysis
    const applyLabel = document.getElementById('apply').textContent
    const forged = await g.command({ type: 'apply', suggestionId: a.suggestionId, draftId: a.draftId, revision: a.revision, text: 'x' })
    await g.command({ type: 'apply', suggestionId: a.suggestionId, draftId: a.draftId, revision: a.revision })
    s = await wait((s) => s.undoId !== null && !s.busy)
    await paint()
    const appliedMessage = document.getElementById('reply').textContent.includes('제안을 썼어')
    const second = await g.command({ type: 'apply', suggestionId: a.suggestionId, draftId: a.draftId, revision: a.revision })
    const appliedText = s.draft.text
    if (s.connection !== 'demo') s = await wait((s) => s.stats.applied === 1)
    await g.command({ type: 'undo', undoId: s.undoId })
    s = await wait((s) => s.undoId === null && !s.busy && s.stats.undone === 1)
    return { forged: forged.code, second: second.code, appliedText, appliedMessage, applyLabel, ask, engine: a.usage.engine, model: a.usage.model, stats: s.stats, restored: s.draft.text }
  })()`)
  // 클릭 통과: 처음엔 통과 → 카드 위 포인터면 받음 → 투명 모서리면 다시 통과. 일시정지 왕복.
  const readStyle = async (): Promise<Record<string, unknown>> => (helper ? await helper.windowStyle(hwndOf(win)) : {})
  // 실제 마우스가 유령 창 위에 있으면 합성 이벤트와 섞인다. 커서에서 먼 구석으로 옮겨 재고,
  // 재는 동안 커서가 창 위로 들어왔을 때만 다시 잰다(그 밖의 실패는 그대로 실패다).
  const cursorInside = (): boolean => {
    const c = screen.getCursorScreenPoint()
    const b = win.getBounds()
    return c.x >= b.x - 2 && c.x <= b.x + b.width + 2 && c.y >= b.y - 2 && c.y <= b.y + b.height + 2
  }
  for (let attempt = 1; attempt <= 5; attempt++) {
    const area = screen.getPrimaryDisplay().workArea
    // 창은 작업 영역 전체. 유령을 가운데에 두어 왼쪽 위 모서리(1,1)는 투명하게 둔다.
    placeSprite({ x: area.x + Math.round(area.width / 2), y: area.y + Math.round(area.height / 2) }, false)
    let touched = false
    const watch = setInterval(() => { touched ||= cursorInside() }, 5)
    setInteractive(false)
    await new Promise((r) => setTimeout(r, 200))
    checks['styleInitial'] = await readStyle()
    await win.webContents.executeJavaScript(`(() => {
      const r = document.getElementById('pet').getBoundingClientRect()
      window.dispatchEvent(new MouseEvent('mousemove', { clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }))
    })()`)
    await new Promise((r) => setTimeout(r, 200))
    checks['styleOverCard'] = await readStyle()
    await win.webContents.executeJavaScript(`window.dispatchEvent(new MouseEvent('mousemove', { clientX: 1, clientY: 1 }))`)
    await new Promise((r) => setTimeout(r, 200))
    checks['styleOverTransparent'] = await readStyle()
    clearInterval(watch)
    checks['mouseAttempts'] = attempt
    if (!touched) break
  }
  checks['pause'] = await win.webContents.executeJavaScript(`(async () => {
    const g = window.ghost
    const s0 = await g.getState()
    await g.command({ type: 'settings', settings: { ...s0.settings, paused: true } })
    const s1 = await g.getState()
    await g.command({ type: 'settings', settings: { ...s1.settings, paused: false } })
    return { mascot: s1.mascot, draftCleared: s1.draft === null }
  })()`)
  checks['tray'] = tray !== null
  // 실제 마우스로 손잡이를 끌어 네 모서리에서 크기가 바뀌는지 확인한다.
  checks['resize'] = await resizeProbe(win)
  const resize = checks['resize'] as Record<string, Record<string, unknown>>
  const corner = (c: Record<string, unknown>): boolean => {
    if (!c) return false
    const start = c['start'] as Record<string, unknown>
    return start?.['onHandle'] === 1 && (start?.['size'] as number) >= 32
      && c['widthChanged'] === true && c['heightChanged'] === true
  }
  const short = resize['short'] as unknown as Record<string, unknown>
  const resizeOk = ['tl', 'tr', 'bl', 'br'].every((k) => corner(resize[k]))
    && short?.['settingsShown'] === true
    && Math.abs((short?.['panelH'] as number) - (short?.['capH'] as number)) <= 2 // 짧은 내용도 선택한 높이를 채운다
  checks['resizeOk'] = resizeOk
  const pause = checks['pause'] as Record<string, unknown>
  const si = checks['styleInitial'] as Record<string, unknown>
  const sc = checks['styleOverCard'] as Record<string, unknown>
  const st = checks['styleOverTransparent'] as Record<string, unknown>
  const clickOk = helper === null || (
    si['clickThrough'] === true && si['layered'] === true
    && sc['clickThrough'] === false && st['clickThrough'] === true
    && [si, sc, st].every((x) => x['noActivate'] === true && x['foreground'] === false && x['topmost'] === true))
  checks['clickOk'] = clickOk
  const pauseOk = pause['mascot'] === 'sleep' && pause['draftCleared'] === true
  const flow = checks['flow'] as Record<string, unknown>
  const ask = flow['ask'] as Record<string, unknown>
  const askOk = ask['status'] === 'tip' && ask['skill'] === 'model' && ask['shown'] === true && ask['applyHidden'] === true && ask['sameSuggestion'] === true
  const flowOk = askOk && flow['forged'] === 'BAD_REQUEST' && flow['second'] === 'STALE'
    && typeof flow['appliedText'] === 'string' && (flow['appliedText'] as string).startsWith('슬라이드 수와 순서를 유지')
    && flow['appliedMessage'] === true && flow['applyLabel'] === 'Allow · ChatGPT에 적용'
    && (!REAL || flow['engine'] === 'local')
    && flow['restored'] === '이 PPT 좀 줄여줘.' && fakeTarget?.textOf('fake-1') === '이 PPT 좀 줄여줘.'
  checks['flowOk'] = flowOk
  const style = checks['windowStyle'] as Record<string, unknown> | undefined
  const ok = flowOk && clickOk && pauseOk && resizeOk && checks['tray'] === true && checks['bridgeKeys'] === 'command,getState,subscribe'
    && checks['requireHidden'] === true && checks['stateSeq'] === true && checks['rendered'] === true
    && checks['focusable'] === false && checks['focusedAfterShow'] === false
    && (style === undefined || (style['ok'] === true && style['noActivate'] === true && style['foreground'] === false))
  if (!resizeOk) console.log('[ghost-smoke] resize ' + JSON.stringify(checks['resize']))
  console.log('[ghost-smoke] ' + JSON.stringify({ flowOk, askOk, clickOk, pauseOk, resizeOk, connection: conn }))
  console.log(ok ? '[ghost-smoke] OK' : '[ghost-smoke] FAIL')
  return ok ? 0 : 1
}

// 개발용 캡처: 유령을 네 모서리·가운데에 놓고 말풍선을 열어 저장하고, 크기도 바꿔 본다.
async function captureRun(win: BrowserWindow): Promise<void> {
  const dir = process.env['GHOST_CAPTURE_DIR'] || path.join(os.tmpdir(), 'ghost-capture')
  mkdirSync(dir, { recursive: true })
  const delay = (ms: number) => new Promise((r) => setTimeout(r, ms))
  if (win.webContents.isLoading()) await new Promise<void>((r) => win.webContents.once('did-finish-load', () => r()))
  await delay(700)
  const area = screen.getPrimaryDisplay().workArea
  const H = 72
  const spots: Record<string, Point> = {
    'top-left': { x: area.x + H, y: area.y + H },
    'top-right': { x: area.x + area.width - H, y: area.y + H },
    'bottom-left': { x: area.x + H, y: area.y + area.height - H },
    'bottom-right': { x: area.x + area.width - H, y: area.y + area.height - H },
    center: { x: area.x + Math.round(area.width / 2), y: area.y + Math.round(area.height / 2) },
  }
  const open = async () => { win.webContents.send('ghostpet:event', 'action', 'open'); await delay(450) }
  const shot = async (name: string) => {
    writeFileSync(path.join(dir, name + '.png'), (await win.webContents.capturePage()).toPNG())
    console.log('[ghost-capture] ' + name)
  }
  // 실제 손잡이를 끌어 크기를 바꾼다(유령은 그대로, 말풍선만) — 가짜 이벤트가 아니라 sendInputEvent.
  const drag = async (dx: number, dy: number) => {
    setInteractive(true)
    const h = await win.webContents.executeJavaScript(`(() => {
      const b = document.getElementById('resizer').getBoundingClientRect();
      return { x: Math.round(b.left + b.width / 2), y: Math.round(b.top + b.height / 2) };
    })()`)
    const b = win.getBounds()
    const send = (type: 'mouseDown' | 'mouseUp' | 'mouseMove', x: number, y: number): void =>
      win.webContents.sendInputEvent({ type, x, y, button: 'left', clickCount: 1, globalX: b.x + x, globalY: b.y + y })
    send('mouseDown', h.x, h.y)
    for (let i = 1; i <= 10; i++) send('mouseMove', Math.round(h.x + (dx * i) / 10), Math.round(h.y + (dy * i) / 10))
    send('mouseUp', h.x + dx, h.y + dy)
    await delay(400)
  }
  for (const [name, p] of Object.entries(spots)) { placeSprite(p, false); await delay(300); await open(); await shot(name) }
  // 가운데(위로 열림, 손잡이 오른쪽 위): 밖으로 끌어 크게.
  placeSprite(spots['center']!, false); await delay(300); await open(); await drag(150, -150); await shot('center-large')
  // 왼쪽 위(아래로 열림, 손잡이 오른쪽 아래): 안으로 끌어 작게.
  placeSprite(spots['top-left']!, false); await delay(300); await open(); await drag(-120, -120); await shot('top-left-small')
  console.log('[ghost-capture] saved to ' + dir)
}

async function stopServer(): Promise<void> {
  const srv = apiServer
  apiServer = null
  if (srv) await srv.stop() // 직접 띄운 프로세스만 끝낸다(외부 서버는 건드리지 않음)
}

function shutdown(): void {
  closeSetup()
  if (pollTimer) clearInterval(pollTimer)
  pollTimer = null
  stopDrag()
  if (shortcutRegistered) globalShortcut.unregister(PAUSE_SHORTCUT)
  shortcutRegistered = false
  tray?.destroy()
  tray = null
  usageWatch?.dispose()
  usageWatch = null
  target?.dispose()
  target = null
  helper?.dispose()
  helper = null
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.whenReady().then(async () => {
    await configureModel(true)
    if (quitting) return
    target = makeTarget()
    const { analyzer, connection } = makeAnalyzer()
    session = new Session({ target, analyzer, connection, clipboard, log, allowAdvise: !DEMO && !SMOKE && !FAKE_API })
    registerIpc()
    overlay = createOverlay()
    usageWatch = makeUsageWatch(session)
    let lastAdvisor: ApiClient['petAdvisor'] | undefined
    let lastProfile: ApiClient['profile'] | undefined
    session.subscribe((s) => {
      // 새 초안이면 상태보다 먼저 "읽는 중"을 보낸다. 유령이 먼저 권할 수 없는 때(졸업·말풍선 끔)에는 읽지 않는다.
      usageWatch?.update(session?.usageDraft() ?? null, !s.settings.paused && s.settings.showHints && s.stats.level < 5)
      if (overlay && !overlay.isDestroyed()) {
        overlay.webContents.send('ghost:place', session?.place() ?? null) // 상태보다 먼저 보낸다
        overlay.webContents.send('ghost:state', s)
        const advisor = s.connection === 'online' ? client?.petAdvisor ?? null : null
        if (advisor !== lastAdvisor) {
          lastAdvisor = advisor
          overlay.webContents.send('ghostpet:event', 'advisor', advisor)
        }
        if (lastProfile !== client?.profile) {
          lastProfile = client?.profile
          overlay.webContents.send('ghostpet:event', 'profile', lastProfile ?? {})
        }
      }
      updateTray(s)
    })
    shortcutRegistered = globalShortcut.register(PAUSE_SHORTCUT, togglePause)
    if (!shortcutRegistered) log('일시정지 단축키를 등록하지 못했습니다(다른 앱이 사용 중). 트레이 메뉴를 쓰세요.')
    createTray()
    pollTimer = setInterval(() => void session?.poll(), POLL_MS)
    if (!DEMO) {
      if (SMOKE) await connectApi()
      else void connectApi()
    }
    if (CAPTURE) {
      try { await captureRun(overlay) } catch (e) { console.log('[ghost-capture] FAIL ' + String(e)) }
      shutdown(); await stopServer(); app.exit(0)
    }
    if (SMOKE) {
      // 자동 검사는 멈추지 말고 실패로 끝낸다.
      const limit = setTimeout(() => { console.log('[ghost-smoke] FAIL (60초 시간 초과)'); void stopServer().finally(() => app.exit(1)) }, 60_000)
      let code = await runSmoke(overlay)
      clearTimeout(limit)
      const pid = apiServer?.pid
      shutdown()
      await stopServer()
      if (pid !== undefined) {
        let alive = true
        try { process.kill(pid, 0) } catch { alive = false }
        console.log(`[ghost-smoke] 직접 띄운 분석 서버 종료: ${alive ? '아니오' : '예'}`)
        if (alive) code = 1
      }
      app.exit(code)
    }
  }).catch(() => {
    console.error('[ghost] 시작 실패')
    void stopServer().finally(() => app.exit(1))
  })
  app.on('second-instance', () => {
    if (focusSetup() || !session) return
    if (!overlay || !overlay.isVisible()) toggleOverlay()
    else overlay.webContents.send('ghostpet:event', 'action', 'open')
  })
  app.on('before-quit', (e) => {
    if (quitting) return
    quitting = true
    shutdown()
    if (apiServer) {
      e.preventDefault()
      void stopServer().finally(() => app.exit(0))
    }
  })
  if (smokeDataDir) {
    process.on('exit', () => {
      try { rmSync(smokeDataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }) } catch { /* 임시 폴더라 남아도 된다 */ }
    })
  }
  // 유령 창을 숨기거나 닫아도 트레이에 남는다. 종료는 트레이 메뉴에서.
  app.on('window-all-closed', () => { /* 트레이 유지 */ })
}
