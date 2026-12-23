// sandbox 된 preload. window.ghost 에는 getState · subscribe · command 세 가지만 공개한다.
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
