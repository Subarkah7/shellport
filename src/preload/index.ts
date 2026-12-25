import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron'
import {
  IpcChannels,
  IpcEvents,
  SESSION_ID_RE,
  sessionChannels,
  sftpChannels
} from '../shared/channels'
import type { ShellportApi } from '../shared/ipc'
import type { HostKeyPrompt, SessionStatus } from '../shared/session'
import type { ForwardStatus } from '../shared/forwards'
import type { UiCommand } from '../shared/settings'
import type { UpdateState } from '../shared/update'
import type { AccountSummary } from '../shared/account'
import type { SftpStatus, TransferInfo } from '../shared/sftp'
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
  account: {
    summary: () => ipcRenderer.invoke(IpcChannels.accountSummary),
    register: (input) => ipcRenderer.invoke(IpcChannels.accountRegister, input),
    resendVerification: () => ipcRenderer.invoke(IpcChannels.accountResend),
    login: (input) => ipcRenderer.invoke(IpcChannels.accountLogin, input),
    recover: (input) => ipcRenderer.invoke(IpcChannels.accountRecover, input),
    confirmRecovery: (group) => ipcRenderer.invoke(IpcChannels.accountConfirmRecovery, { group }),
    saveRecovery: () => ipcRenderer.invoke(IpcChannels.accountSaveRecovery),
    rotateRecovery: (password) =>
      ipcRenderer.invoke(IpcChannels.accountRotateRecovery, { password }),
    changePassword: (input) => ipcRenderer.invoke(IpcChannels.accountChangePassword, input),
    devices: () => ipcRenderer.invoke(IpcChannels.accountDevices),
    revokeDevice: (id) => ipcRenderer.invoke(IpcChannels.accountRevokeDevice, { id }),
    entitlements: () => ipcRenderer.invoke(IpcChannels.accountEntitlements),
    conflicts: () => ipcRenderer.invoke(IpcChannels.accountConflicts),
    restoreConflict: (id) => ipcRenderer.invoke(IpcChannels.accountRestoreConflict, { id }),
    syncNow: () => ipcRenderer.invoke(IpcChannels.accountSyncNow),
    logout: (input) => ipcRenderer.invoke(IpcChannels.accountLogout, input),
    onStatus: (listener) => subscribe<AccountSummary>(IpcEvents.accountStatus, listener),
    onDataChanged: (listener) => subscribe<void>(IpcEvents.syncDataChanged, () => listener())
  },
  update: {
    state: () => ipcRenderer.invoke(IpcChannels.updateState),
    check: () => ipcRenderer.invoke(IpcChannels.updateCheck),
    install: (force) => ipcRenderer.invoke(IpcChannels.updateInstall, { force }),
    setAutoCheck: (enabled) => ipcRenderer.invoke(IpcChannels.updateSetAutoCheck, { enabled }),
    openRelease: () => ipcRenderer.invoke(IpcChannels.updateOpenRelease),
    onChanged: (listener) => subscribe<UpdateState>(IpcEvents.updateChanged, listener)
  },
  vault: {
    status: () => ipcRenderer.invoke(IpcChannels.vaultStatus),
    setup: (input) => ipcRenderer.invoke(IpcChannels.vaultSetup, input),
    unlock: (input) => ipcRenderer.invoke(IpcChannels.vaultUnlock, input),
    lock: () => ipcRenderer.invoke(IpcChannels.vaultLock),
    info: () => ipcRenderer.invoke(IpcChannels.vaultInfo),
    changePassword: (input) => ipcRenderer.invoke(IpcChannels.vaultChangePassword, input),
    recover: (input) => ipcRenderer.invoke(IpcChannels.vaultRecover, input),
    recovery: {
      begin: () => ipcRenderer.invoke(IpcChannels.vaultRecoveryBegin),
      save: () => ipcRenderer.invoke(IpcChannels.vaultRecoverySave),
      confirm: (group) => ipcRenderer.invoke(IpcChannels.vaultRecoveryConfirm, { group }),
      cancel: () => ipcRenderer.invoke(IpcChannels.vaultRecoveryCancel)
    },
    onChanged: (listener) => subscribe<VaultStatus>(IpcEvents.vaultChanged, listener),
    exportToFile: (input) => ipcRenderer.invoke(IpcChannels.vaultExport, input),
    pickImportFile: () => ipcRenderer.invoke(IpcChannels.vaultImportPick),
    readImport: (fileToken, password) =>
      ipcRenderer.invoke(IpcChannels.vaultImportRead, { fileToken, password }),
    applyImport: (token, applySettings) =>
      ipcRenderer.invoke(IpcChannels.vaultImportApply, { token, applySettings })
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
  },
  sftp: {
    open: (sftpId, hostId, password) =>
      ipcRenderer.invoke(IpcChannels.sftpOpen, { sftpId, hostId, password }),
    close: (sftpId) => ipcRenderer.invoke(IpcChannels.sftpClose, { sftpId }),
    list: (sftpId, path) => ipcRenderer.invoke(IpcChannels.sftpList, { sftpId, path }),
    mkdir: (sftpId, dir, name) => ipcRenderer.invoke(IpcChannels.sftpMkdir, { sftpId, dir, name }),
    rename: (sftpId, path, newName) =>
      ipcRenderer.invoke(IpcChannels.sftpRename, { sftpId, path, newName }),
    delete: (sftpId, paths) => ipcRenderer.invoke(IpcChannels.sftpDelete, { sftpId, paths }),
    upload: (sftpId, localPaths, remoteDir) =>
      ipcRenderer.invoke(IpcChannels.sftpUpload, { sftpId, localPaths, remoteDir }),
    download: (sftpId, remotePaths, localDir) =>
      ipcRenderer.invoke(IpcChannels.sftpDownload, { sftpId, remotePaths, localDir }),
    cancel: (transferId) => ipcRenderer.invoke(IpcChannels.sftpCancel, { transferId }),
    clearFinished: (sftpId) => ipcRenderer.invoke(IpcChannels.sftpClear, { sftpId }),
    onStatus: (id, listener) => subscribe<SftpStatus>(sftpChannels.status(sessionId(id)), listener),
    onTransfer: (id, listener) =>
      subscribe<TransferInfo>(sftpChannels.progress(sessionId(id)), listener)
  },
  forwards: {
    list: () => ipcRenderer.invoke(IpcChannels.forwardList),
    upsert: (input) => ipcRenderer.invoke(IpcChannels.forwardUpsert, input),
    delete: (id) => ipcRenderer.invoke(IpcChannels.forwardDelete, { id }),
    start: (id, password) => ipcRenderer.invoke(IpcChannels.forwardStart, { id, password }),
    stop: (id) => ipcRenderer.invoke(IpcChannels.forwardStop, { id }),
    onStatus: (listener) =>
      subscribe<{ id: string; status: ForwardStatus }>(IpcEvents.forwardStatus, listener)
  },
  import: {
    pickFile: (kind) => ipcRenderer.invoke(IpcChannels.importPick, { kind }),
    previewSshConfig: (path) => ipcRenderer.invoke(IpcChannels.importSshConfig, { path }),
    previewCsv: (path) => ipcRenderer.invoke(IpcChannels.importCsv, { path }),
    commit: (input) => ipcRenderer.invoke(IpcChannels.importCommit, input)
  },
  snippets: {
    list: () => ipcRenderer.invoke(IpcChannels.snippetsList),
    upsert: (input) => ipcRenderer.invoke(IpcChannels.snippetsUpsert, input),
    delete: (id) => ipcRenderer.invoke(IpcChannels.snippetsDelete, { id })
  },
  local: {
    home: () => ipcRenderer.invoke(IpcChannels.localHome),
    list: (path) => ipcRenderer.invoke(IpcChannels.localList, { path }),
    mkdir: (dir, name) => ipcRenderer.invoke(IpcChannels.localMkdir, { dir, name }),
    rename: (path, newName) => ipcRenderer.invoke(IpcChannels.localRename, { path, newName }),
    trash: (paths) => ipcRenderer.invoke(IpcChannels.localTrash, { paths }),
    pathForFile: (file) => webUtils.getPathForFile(file)
  }
}

contextBridge.exposeInMainWorld('api', api)
