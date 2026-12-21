import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import { IpcChannels, IpcEvents } from '../shared/channels'
import type { ShellportApi } from '../shared/ipc'
import type { VaultStatus } from '../shared/vault'

// Hanya API bertipe yang diekspos; renderer tidak pernah mendapat ipcRenderer mentah.
const api: ShellportApi = {
  app: {
    info: () => ipcRenderer.invoke(IpcChannels.appInfo)
  },
  vault: {
    status: () => ipcRenderer.invoke(IpcChannels.vaultStatus),
    setup: (input) => ipcRenderer.invoke(IpcChannels.vaultSetup, input),
    unlock: (input) => ipcRenderer.invoke(IpcChannels.vaultUnlock, input),
    lock: () => ipcRenderer.invoke(IpcChannels.vaultLock),
    onChanged: (listener) => {
      const handler = (_e: IpcRendererEvent, status: VaultStatus): void => listener(status)
      ipcRenderer.on(IpcEvents.vaultChanged, handler)
      return () => {
        ipcRenderer.removeListener(IpcEvents.vaultChanged, handler)
      }
    }
  }
}

contextBridge.exposeInMainWorld('api', api)
