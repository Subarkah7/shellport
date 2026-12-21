import { contextBridge, ipcRenderer } from 'electron'
import { IpcChannels } from '../shared/channels'
import type { ShellportApi } from '../shared/ipc'

// Hanya API bertipe yang diekspos; renderer tidak pernah mendapat ipcRenderer mentah.
const api: ShellportApi = {
  app: {
    info: () => ipcRenderer.invoke(IpcChannels.appInfo)
  }
}

contextBridge.exposeInMainWorld('api', api)
