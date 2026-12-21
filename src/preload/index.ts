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
  },
  hosts: {
    list: () => ipcRenderer.invoke(IpcChannels.hostsList),
    upsert: (input) => ipcRenderer.invoke(IpcChannels.hostsUpsert, input),
    duplicate: (id) => ipcRenderer.invoke(IpcChannels.hostsDuplicate, { id }),
    delete: (id) => ipcRenderer.invoke(IpcChannels.hostsDelete, { id }),
    move: (id, groupId) => ipcRenderer.invoke(IpcChannels.hostsMove, { id, groupId })
  },
  groups: {
    list: () => ipcRenderer.invoke(IpcChannels.groupsList),
    create: (name, color = null) => ipcRenderer.invoke(IpcChannels.groupsCreate, { name, color }),
    rename: (id, name) => ipcRenderer.invoke(IpcChannels.groupsRename, { id, name }),
    delete: (id) => ipcRenderer.invoke(IpcChannels.groupsDelete, { id })
  },
  keys: {
    list: () => ipcRenderer.invoke(IpcChannels.keysList)
  }
}

contextBridge.exposeInMainWorld('api', api)
