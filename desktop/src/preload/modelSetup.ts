import { contextBridge, ipcRenderer } from 'electron'
import type { SetupState } from '../main/modelSetup'

// No pet, clipboard, draft or API bridge is attached to the installer window.
contextBridge.exposeInMainWorld('ghostSetup', {
  getState: () => ipcRenderer.invoke('setup:state'),
  action: (name: string) => ipcRenderer.invoke('setup:action', name),
  subscribe: (listener: (state: SetupState) => void) => {
    const receive = (_event: unknown, state: SetupState) => listener(state)
    ipcRenderer.on('setup:changed', receive)
    return () => ipcRenderer.removeListener('setup:changed', receive)
  },
})
