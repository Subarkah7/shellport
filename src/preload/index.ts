import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import { IpcChannels, IpcEvents, SESSION_ID_RE, sessionChannels } from '../shared/channels'
import type { ShellportApi } from '../shared/ipc'
import type { HostKeyPrompt, SessionStatus } from '../shared/session'
import type { UiCommand } from '../shared/settings'
import type { VaultStatus } from '../shared/vault'

/** Berlangganan event main → renderer; mengembalikan fungsi unsubscribe. */
function subscribe<T>(channel: string, listener: (payload: T) => void): () => void {
  const handler = (_e: IpcRendererEvent, payload: T): void => listener(payload)
  ipcRenderer.on(channel, handler)
  return () => {
    ipcRenderer.removeListener(channel, handler)
  }
}

/** Id sesi dipakai sebagai bagian nama kanal, jadi wajib UUID. */
function sessionId(id: string): string {
  if (!SESSION_ID_RE.test(id)) throw new Error('Invalid session id')
  return id
}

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
    onChanged: (listener) => subscribe<VaultStatus>(IpcEvents.vaultChanged, listener)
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
    list: () => ipcRenderer.invoke(IpcChannels.keysList),
    pickFile: () => ipcRenderer.invoke(IpcChannels.keysPickFile),
    import: (input) => ipcRenderer.invoke(IpcChannels.keysImport, input),
    generate: (input) => ipcRenderer.invoke(IpcChannels.keysGenerate, input),
    rename: (id, label) => ipcRenderer.invoke(IpcChannels.keysRename, { id, label }),
    usage: (id) => ipcRenderer.invoke(IpcChannels.keysUsage, { id }),
    delete: (id) => ipcRenderer.invoke(IpcChannels.keysDelete, { id })
  },
  session: {
    open: (input) => ipcRenderer.invoke(IpcChannels.sessionOpen, input),
    write: (id, data) => ipcRenderer.send(sessionChannels.write(sessionId(id)), data),
    resize: (id, cols, rows) =>
      ipcRenderer.invoke(IpcChannels.sessionResize, { sessionId: id, cols, rows }),
    close: (id) => ipcRenderer.invoke(IpcChannels.sessionClose, { sessionId: id }),
    onData: (id, listener) => subscribe<Uint8Array>(sessionChannels.data(sessionId(id)), listener),
    onStatus: (id, listener) =>
      subscribe<SessionStatus>(sessionChannels.status(sessionId(id)), listener)
  },
  hostkey: {
    onVerify: (listener) => subscribe<HostKeyPrompt>(IpcEvents.hostkeyVerify, listener),
    respond: (requestId, accept) =>
      ipcRenderer.invoke(IpcChannels.hostkeyRespond, { requestId, accept })
  },
  settings: {
    get: () => ipcRenderer.invoke(IpcChannels.settingsGet),
    update: (patch) => ipcRenderer.invoke(IpcChannels.settingsUpdate, patch)
  },
  ui: {
    onCommand: (listener) => subscribe<UiCommand>(IpcEvents.uiCommand, listener)
  }
}

contextBridge.exposeInMainWorld('api', api)
