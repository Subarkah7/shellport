import { app, shell, BrowserWindow, powerMonitor } from 'electron'
import { join } from 'path'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import icon from '../../resources/icon.png?asset'
import { IpcEvents } from '../shared/channels'
import { openDatabase, type DbHandle } from './db/client'
import { HostsRepo } from './db/hosts-repo'
import { getSetting, setSetting, SettingKeys } from './db/settings'
import { registerIpc } from './ipc'
import { initLog, logError, logInfo } from './log'
import { clearPickedKeyFiles } from './ipc/keys'
import { clearVaultTransfer } from './ipc/vault-transfer'
import { clearRecoveryDraft } from './ipc/vault'
import { SessionBridge } from './ipc/session'
import { SftpBridge } from './ipc/sftp'
import { SftpManager } from './sftp/sftp-manager'
import { ForwardsRepo } from './db/forwards-repo'
import { SnippetsRepo } from './db/snippets-repo'
import { ForwardManager } from './forward/forward-manager'
import { broadcastForwardStatus } from './ipc/forwards'
import { ImportService } from './import/import-service'
import { homedir, hostname, userInfo } from 'node:os'
import { KeysRepo } from './keys/keys-repo'
import { HostKeyVerifier, KnownHostsRepo } from './ssh/hostkey'
import { SessionManager } from './ssh/session-manager'
import { defaultAgent, resolveTarget } from './ssh/target'
import { buildAppMenu } from './menu'
import { AutoLock, DEFAULT_AUTO_LOCK_MINUTES } from './vault/auto-lock'
import { Vault } from './vault/vault'
import { resolveUpdateMode } from './update/policy'
import { UpdateService, type UpdaterLike } from './update/update-service'
import { AccountService } from './account/account-service'

let dbHandle: DbHandle | null = null

// Error tak tertangani: catat (disensor) dan biarkan app tetap berjalan.
process.on('uncaughtException', (err) => logError('uncaughtException', err))
process.on('unhandledRejection', (reason) => logError('unhandledRejection', reason))

// Override folder data (dipakai test E2E agar tidak menyentuh data asli pengguna).
if (process.env['SHELLPORT_USER_DATA']) {
  app.setPath('userData', process.env['SHELLPORT_USER_DATA'])
}

function createWindow(): void {
  const mainWindow = new BrowserWindow({
    width: 1200,
    height: 780,
    minWidth: 800,
    minHeight: 500,
    show: false,
    title: 'Shellport',
    autoHideMenuBar: true,
    ...(process.platform === 'linux' ? { icon } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })

  mainWindow.on('ready-to-show', () => {
    mainWindow.show()
  })

  // Link eksternal dibuka di browser sistem, bukan di jendela app.
  mainWindow.webContents.setWindowOpenHandler((details) => {
    if (/^https?:\/\//.test(details.url)) void shell.openExternal(details.url)
    return { action: 'deny' }
  })

  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    void mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    void mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

void app.whenReady().then(() => {
  electronApp.setAppUserModelId('com.shellport.app')

  // F12 membuka DevTools saat dev; Cmd/Ctrl+R diabaikan di production.
  app.on('browser-window-created', (_, window) => {
    optimizer.watchWindowShortcuts(window)
  })

  initLog(app.getPath('userData'))
  logInfo(
    'app',
    `start ${app.getVersion()} (Electron ${process.versions.electron}, ${process.platform}-${process.arch})`
  )

  dbHandle = openDatabase(
    join(app.getPath('userData'), 'shellport.db'),
    join(app.getAppPath(), 'drizzle')
  )
  const { db } = dbHandle
  const vault = new Vault(db)

  // Beri tahu semua jendela saat status vault berubah (unlock, lock manual, auto-lock).
  vault.onChange((status) => {
    for (const win of BrowserWindow.getAllWindows()) {
      win.webContents.send(IpcEvents.vaultChanged, status)
    }
  })

  const autoLock = new AutoLock({
    getIdleSeconds: () => powerMonitor.getSystemIdleTime(),
    getTimeoutMinutes: () => getSetting(db, SettingKeys.autoLockMinutes, DEFAULT_AUTO_LOCK_MINUTES),
    isUnlocked: () => vault.isUnlocked(),
    lock: () => vault.lock()
  })
  autoLock.start()
  powerMonitor.on('suspend', () => vault.lock())
  powerMonitor.on('lock-screen', () => vault.lock())

  const hostsRepo = new HostsRepo(db, vault)
  const sessions = new SessionBridge()
  const hostKeys = new HostKeyVerifier(new KnownHostsRepo(db), sessions.promptHostKey)
  sessions.attach(
    new SessionManager({
      events: { data: sessions.sendData, status: sessions.sendStatus },
      resolveTarget: (hostId, password) => resolveTarget(db, vault, hostId, password),
      verifyHostKey: (sessionId, host, port, key) => hostKeys.verify(sessionId, host, port, key),
      onConnected: (hostId) => hostsRepo.touchConnected(hostId)
    })
  )
  const sftp = new SftpBridge(sessions)
  sftp.attach(
    new SftpManager({
      events: { status: sftp.sendStatus, transfer: sftp.sendTransfer },
      resolveTarget: (hostId, password) => resolveTarget(db, vault, hostId, password),
      verifyHostKey: (id, host, port, key) => hostKeys.verify(id, host, port, key)
    })
  )
  const forwards = new ForwardManager({
    onStatus: broadcastForwardStatus,
    resolveTarget: (hostId, password) => resolveTarget(db, vault, hostId, password),
    verifyHostKey: (id, host, port, key) => hostKeys.verify(id, host, port, key)
  })
  // Vault terkunci → semua sesi SSH ditutup (kredensial tidak boleh dipakai lagi).
  vault.onChange((status) => {
    if (status !== 'unlocked') {
      sessions.closeAll()
      sftp.closeAll()
      forwards.stopAll()
      clearPickedKeyFiles()
      importer.clear()
      clearVaultTransfer()
      clearRecoveryDraft()
    }
  })

  buildAppMenu({ lockNow: () => vault.lock() }, { dev: is.dev })
  const keysRepo = new KeysRepo(db, vault)
  const forwardsRepo = new ForwardsRepo(db)
  const importer = new ImportService(hostsRepo, keysRepo, forwardsRepo, {
    home: homedir(),
    localUser: userInfo().username,
    hasAgent: !!defaultAgent()
  })

  const updates = createUpdateService({
    getAutoCheck: () => getSetting(db, SettingKeys.updateAutoCheck, true),
    saveAutoCheck: (enabled) => setSetting(db, SettingKeys.updateAutoCheck, enabled),
    getActivity: () => ({
      sessions: sessions.activeCount(),
      transfers: sftp.activeTransferCount(),
      tunnels: forwards.runningCount()
    })
  })

  const broadcast = (channel: string, payload?: unknown): void => {
    for (const win of BrowserWindow.getAllWindows()) win.webContents.send(channel, payload)
  }
  const account = new AccountService({
    db,
    vault,
    device: { name: hostname(), platform: process.platform },
    defaultServerUrl: process.env['SHELLPORT_SYNC_URL'] ?? '',
    onStatus: (summary) => broadcast(IpcEvents.accountStatus, summary),
    onDataChanged: () => broadcast(IpcEvents.syncDataChanged),
    log: (m) => logInfo('sync', m),
    logError: (m, err) => logError(m, err)
  })
  // Sync hanya berjalan selama vault terbuka (butuh kunci data).
  vault.onChange((status) => (status === 'unlocked' ? account.start() : account.stop()))
  app.on('browser-window-focus', () => account.onFocus())

  registerIpc({
    account,
    updates,
    db,
    vault,
    hostsRepo,
    keysRepo,
    sessions,
    sftp,
    forwardsRepo,
    forwards,
    snippetsRepo: new SnippetsRepo(db),
    importer
  })
  createWindow()
  updates.start()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })

  app.on('will-quit', () => {
    sessions.closeAll()
    sftp.closeAll()
    forwards.stopAll()
    autoLock.stop()
    updates.stop()
    account.stop()
    vault.lock()
    dbHandle?.close()
  })
})

/**
 * Auto-update (M9). `SHELLPORT_UPDATE_FEED=<url>` memakai feed generic (test),
 * `SHELLPORT_UPDATE_FEED=off` mematikan update.
 */
function createUpdateService(
  deps: Pick<
    ConstructorParameters<typeof UpdateService>[0],
    'getAutoCheck' | 'saveAutoCheck' | 'getActivity'
  >
): UpdateService {
  const feed = process.env['SHELLPORT_UPDATE_FEED']
  const mode = resolveUpdateMode({
    platform: process.platform,
    isPackaged: app.isPackaged,
    isAppImage: !!process.env['APPIMAGE'],
    feedOverride: feed
  })
  let updater: UpdaterLike | null = null
  if (mode !== 'disabled') {
    // Dimuat hanya bila dipakai; electron-updater membaca app-update.yml dari resources.
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- lazy load modul CJS
    const { autoUpdater } = require('electron-updater') as typeof import('electron-updater')
    autoUpdater.logger = {
      info: (m: unknown) => logInfo('update', String(m)),
      warn: (m: unknown) => logInfo('update', `warn: ${String(m)}`),
      error: (m: unknown) => logError('update', m)
    }
    if (feed) {
      autoUpdater.forceDevUpdateConfig = true
      autoUpdater.setFeedURL({ provider: 'generic', url: feed })
    }
    updater = autoUpdater
  }
  return new UpdateService({
    ...deps,
    updater,
    mode,
    currentVersion: app.getVersion(),
    onChange: (state) => {
      for (const win of BrowserWindow.getAllWindows()) {
        win.webContents.send(IpcEvents.updateChanged, state)
      }
    },
    logInfo: (m) => logInfo('update', m),
    logError: (m, err) => logError(m, err)
  })
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
