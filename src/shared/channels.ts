/**
 * Nama kanal IPC. File ini TIDAK boleh mengimpor paket npm apa pun karena
 * dipakai oleh preload yang berjalan di sandbox (hanya `electron` yang tersedia).
 */
export const IpcChannels = {
  appInfo: 'app:info',
  vaultStatus: 'vault:status',
  vaultSetup: 'vault:setup',
  vaultUnlock: 'vault:unlock',
  vaultLock: 'vault:lock',
  vaultInfo: 'vault:info',
  vaultChangePassword: 'vault:changepassword',
  vaultRecover: 'vault:recover',
  vaultRecoveryBegin: 'vault:recoverybegin',
  vaultRecoverySave: 'vault:recoverysave',
  vaultRecoveryConfirm: 'vault:recoveryconfirm',
  vaultRecoveryCancel: 'vault:recoverycancel',
  vaultExport: 'vault:export',
  vaultImportPick: 'vault:importpick',
  vaultImportRead: 'vault:importread',
  vaultImportApply: 'vault:importapply',
  hostsList: 'hosts:list',
  hostsUpsert: 'hosts:upsert',
  hostsDuplicate: 'hosts:duplicate',
  hostsDelete: 'hosts:delete',
  hostsMove: 'hosts:move',
  groupsList: 'groups:list',
  groupsCreate: 'groups:create',
  groupsRename: 'groups:rename',
  groupsDelete: 'groups:delete',
  keysList: 'keys:list',
  keysPickFile: 'keys:pickfile',
  keysImport: 'keys:import',
  keysGenerate: 'keys:generate',
  keysRename: 'keys:rename',
  keysUsage: 'keys:usage',
  keysDelete: 'keys:delete',
  sessionOpen: 'session:open',
  sessionResize: 'session:resize',
  sessionClose: 'session:close',
  hostkeyRespond: 'hostkey:respond',
  sftpOpen: 'sftp:open',
  sftpClose: 'sftp:close',
  sftpList: 'sftp:list',
  sftpMkdir: 'sftp:mkdir',
  sftpRename: 'sftp:rename',
  sftpDelete: 'sftp:delete',
  sftpUpload: 'sftp:upload',
  sftpDownload: 'sftp:download',
  sftpCancel: 'sftp:cancel',
  sftpClear: 'sftp:clear',
  localHome: 'local:home',
  localList: 'local:list',
  localMkdir: 'local:mkdir',
  localRename: 'local:rename',
  localTrash: 'local:trash',
  forwardList: 'forward:list',
  forwardUpsert: 'forward:upsert',
  forwardDelete: 'forward:delete',
  forwardStart: 'forward:start',
  forwardStop: 'forward:stop',
  snippetsList: 'snippets:list',
  snippetsUpsert: 'snippets:upsert',
  snippetsDelete: 'snippets:delete',
  importPick: 'import:pick',
  importSshConfig: 'import:sshconfig',
  importCsv: 'import:csv',
  importCommit: 'import:commit',
  settingsGet: 'settings:get',
  settingsUpdate: 'settings:update',
  updateState: 'update:state',
  updateCheck: 'update:check',
  updateInstall: 'update:install',
  updateSetAutoCheck: 'update:setautocheck',
  updateOpenRelease: 'update:openrelease',
  accountSummary: 'account:summary',
  accountRegister: 'account:register',
  accountResend: 'account:resend',
  accountLogin: 'account:login',
  accountRecover: 'account:recover',
  accountConfirmRecovery: 'account:confirmrecovery',
  accountSaveRecovery: 'account:saverecovery',
  accountRotateRecovery: 'account:rotaterecovery',
  accountChangePassword: 'account:changepassword',
  accountDevices: 'account:devices',
  accountRevokeDevice: 'account:revokedevice',
  accountEntitlements: 'account:entitlements',
  accountConflicts: 'account:conflicts',
  accountRestoreConflict: 'account:restoreconflict',
  accountSyncNow: 'account:syncnow',
  accountLogout: 'account:logout'
} as const

export type IpcChannel = (typeof IpcChannels)[keyof typeof IpcChannels]

/** Event main → renderer. */
export const IpcEvents = {
  vaultChanged: 'vault:changed',
  hostkeyVerify: 'hostkey:verify',
  /** Status tunnel (dikirim ke semua jendela). */
  forwardStatus: 'forward:status',
  /** Perintah dari menu aplikasi (accelerator) → renderer. */
  uiCommand: 'ui:command',
  /** Status auto-update (dikirim ke semua jendela). */
  updateChanged: 'update:changed',
  /** Status akun & sync (AccountSummary). */
  accountStatus: 'account:status',
  /** Data lokal berubah karena sync → muat ulang daftar. */
  syncDataChanged: 'sync:datachanged'
} as const

/** Validasi format id sesi (UUID) sebelum dipakai sebagai nama kanal. */
export const SESSION_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Kanal per koneksi SFTP (main → renderer). */
export const sftpChannels = {
  status: (id: string) => `sftp:status:${id}`,
  progress: (id: string) => `sftp:progress:${id}`
}

/** Kanal per sesi (lihat docs/PLAN.md › Arsitektur). */
export const sessionChannels = {
  /** main → renderer, Uint8Array */
  data: (id: string) => `session:data:${id}`,
  /** main → renderer, SessionStatus */
  status: (id: string) => `session:status:${id}`,
  /** renderer → main (send), string */
  write: (id: string) => `session:write:${id}`
}
