// sandbox 된 preload. window.ghost 에는 getState · subscribe · command 세 가지만 공개한다.
// 포인터 판정·드래그는 내부 IPC 이며 window 에 노출하지 않는다(공용 브리지에 임의 IPC 를 더하지 않음).
import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type { Command, GhostBridge, Receipt, Snapshot } from '../contract'

const bridge: GhostBridge = {
  getState: () => ipcRenderer.invoke('ghost:getState') as Promise<Snapshot>,
  subscribe: (listener: (state: Snapshot) => void) => {
    if (typeof listener !== 'function') throw new TypeError('listener must be a function')
    const handler = (_e: IpcRendererEvent, state: Snapshot) => listener(state)
    ipcRenderer.on('ghost:state', handler)
    return () => {
      ipcRenderer.removeListener('ghost:state', handler)
    }
  },
  command: (cmd: Command) => ipcRenderer.invoke('ghost:command', cmd) as Promise<Receipt>,
}

contextBridge.exposeInMainWorld('ghost', Object.freeze(bridge))

// ---- window.ghostPet: 유령(pet) 화면 전용 호스트 브리지 --------------------
// pet.mjs 가 쓰는 send/listen. 공용 브리지(window.ghost)는 그대로 둔다.
// "hit"(마우스를 받을 사각형들)은 창을 옮기는 게 아니라 클릭 통과 판정이라 여기서 바로 처리한다.
type Rect = { x: number; y: number; width: number; height: number }
let hitRects: Rect[] = []
// Capture before page handlers and consume the confirmation in the same click.
// A programmatic click, keyboard shortcut in another window or generic command
// must never grant the renderer authority to send a later draft.
type Approval = { draftId: string; revision: number; text: string; target: string }
let approval: Approval | null = null
window.addEventListener('click', event => {
  approval = null
  const button = document.getElementById('adviseConfirmOk')
  const preview = document.getElementById('remotePreview')
  if (!event.isTrusted || !(button instanceof HTMLButtonElement) || button.disabled ||
      !(event.target instanceof Node) || !button.contains(event.target) ||
      !button.getClientRects().length || !preview?.getClientRects().length) return
  const { draftId, revision, target } = preview.dataset
  if (!draftId || !revision || !target || !preview.textContent) return
  approval = { draftId, revision: Number(revision), text: preview.textContent, target }
  setTimeout(() => { approval = null }, 0)
}, true)
const petHost = {
  advisor: () => ipcRenderer.invoke('ghostpet:advisor'),
  profile: () => ipcRenderer.invoke('ghostpet:profile'),
  handoff: () => ipcRenderer.invoke('ghostpet:handoff'),
  advise: (value: Approval): Promise<Receipt> => {
    const saved = approval
    approval = null
    if (!saved || !value || value.draftId !== saved.draftId || value.text !== saved.text ||
        value.revision !== saved.revision || value.target !== saved.target) {
      return Promise.resolve({ code: 'PERMISSION_DENIED', message: '이번 초안을 확인한 뒤 승인해 주세요.', retryable: false })
    }
    return ipcRenderer.invoke('ghostpet:advise', saved)
  },
  send: (event: unknown, value?: unknown) => {
    if (event === 'hit') {
      hitRects = Array.isArray(value) ? (value as Rect[]) : []
      return
    }
    if (typeof event === 'string') ipcRenderer.send('ghostpet:send', event, value)
  },
  listen: (listener: (event: string, value: unknown) => void) => {
    if (typeof listener !== 'function') throw new TypeError('listener must be a function')
    const handler = (_e: IpcRendererEvent, event: string, value: unknown) => listener(event, value)
    ipcRenderer.on('ghostpet:event', handler)
    return () => ipcRenderer.removeListener('ghostpet:event', handler)
  },
}
contextBridge.exposeInMainWorld('ghostPet', Object.freeze(petHost))

// ---- 내부: 적용 위치 이름 ---------------------------------------------------
// 규격의 Snapshot 에는 앱과 웹을 가르는 값이 없다. 이름만 <html data-ghost-place="Claude 앱"> 로 알려 준다.
// main 이 상태보다 먼저 보내므로 화면이 상태를 그릴 때는 항상 그 상태의 위치다.
ipcRenderer.on('ghost:place', (_e: IpcRendererEvent, place: unknown) => {
  if (typeof place === 'string') document.documentElement.dataset['ghostPlace'] = place
  else delete document.documentElement.dataset['ghostPlace']
})

// ---- 내부: 토큰 사용량 ------------------------------------------------------
// 위와 같은 별도 통로다(규격과 window.ghost 는 그대로). 숫자·상태·초안 번호만 <html data-ghost-usage="{...}"> 로 알려 준다.
ipcRenderer.on('ghost:usage', (_e: IpcRendererEvent, value: unknown) => {
  if (typeof value !== 'object' || value === null) {
    delete document.documentElement.dataset['ghostUsage']
    return
  }
  const { draftId, state, used, max, messages, conversation } = value as Record<string, unknown>
  document.documentElement.dataset['ghostUsage'] = JSON.stringify({ draftId, state, used, max, messages, conversation })
})

// ---- 내부: 클릭 통과 판정과 드래그 -----------------------------------------
// 투명 영역은 클릭을 통과시키고, data-ghost-interactive 요소 위에서만 마우스를 받는다.
// 드래그는 OS 제목 표시줄 끌기(-webkit-app-region: drag)를 쓰지 않는다. 그 방식은 창을 활성화해
// Chrome 입력창의 포커스를 뺏을 수 있어서, main 이 커서를 따라 창을 옮긴다(data-ghost-drag).
let lastInteractive: boolean | null = null
function report(interactive: boolean): void {
  if (interactive === lastInteractive) return
  lastInteractive = interactive
  ipcRenderer.send('ghost:pointer', interactive)
}
window.addEventListener('mousemove', (e) => {
  const el = document.elementFromPoint(e.clientX, e.clientY)
  const overEl = el !== null && el.closest('[data-ghost-interactive]') !== null
  // 유령(pet) 화면은 data-ghost-interactive 대신 hit 사각형으로 받을 영역을 알려 준다.
  const overHit = hitRects.some((r) => e.clientX >= r.x && e.clientX <= r.x + r.width && e.clientY >= r.y && e.clientY <= r.y + r.height)
  report(overEl || overHit)
}, { passive: true })
document.addEventListener('mouseleave', () => report(false))
window.addEventListener('mousedown', (e) => {
  if (e.button !== 0) return
  const t = e.target
  if (t instanceof Element && t.closest('[data-ghost-drag]') && !t.closest('button')) {
    e.preventDefault()
    ipcRenderer.send('ghost:drag', 'start')
  }
})
window.addEventListener('mouseup', () => ipcRenderer.send('ghost:drag', 'end'))
window.addEventListener('blur', () => ipcRenderer.send('ghost:drag', 'end'))
