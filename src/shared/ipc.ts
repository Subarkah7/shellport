import { z } from 'zod'
import type {
  AccountLoginInput,
  AccountLoginResult,
  AccountLogoutInput,
  AccountRecoverInput,
  AccountRegisterInput,
  AccountSummary,
  ConflictSummary,
  DeviceSummary,
  Entitlements
} from './account'
import type { ForwardInput, ForwardStatus, ForwardSummary } from './forwards'
import type { GroupSummary, HostInput, HostSummary } from './hosts'
import type { ImportCommitInput, ImportPreview, ImportSummary } from './import'
import type {
  GenerateKeyInput,
  ImportKeyInput,
  KeyImportResult,
  KeySummary,
  KeyUsage,
  PickKeyFileResult
} from './keys'
import type { HostKeyPrompt, OpenSessionInput, SessionStatus } from './session'
import type { AppSettings, UiCommand, UpdateSettingsInput } from './settings'
import type { FileEntry, FsResult, SftpStatus, TransferInfo } from './sftp'
import type { SnippetInput, SnippetSummary } from './snippets'
import type { InstallUpdateResult, UpdateState } from './update'
import type {
  ExportVaultInput,
  VaultExportResult,
  VaultImportPick,
  VaultImportPreview
} from './vault-transfer'
import type {
  ChangePasswordInput,
  RecoverVaultInput,
  RecoveryKeyDraft,
  SetupVaultInput,
  UnlockResult,
  UnlockVaultInput,
  VaultInfo,
  VaultStatus
} from './vault'

/**
 * Kontrak IPC bersama antara main, preload, dan renderer.
 * Setiap kanal punya skema Zod untuk input (divalidasi di main) dan tipe output.
 */

export { IpcChannels, IpcEvents, type IpcChannel } from './channels'

export const AppInfoSchema = z.object({
  name: z.string(),
  version: z.string(),
  platform: z.string(),
  arch: z.string(),
  /** Versi OS (mis. "15.2.0") untuk info bug report. */
  osVersion: z.string(),
  versions: z.object({
    electron: z.string(),
    chrome: z.string(),
    node: z.string()
  })
})
export type AppInfo = z.infer<typeof AppInfoSchema>

/** Hasil operasi yang bisa gagal karena validasi; `error` aman ditampilkan ke pengguna. */
export type Result<T> = { ok: true; value: T } | { ok: false; error: string }

/** API yang diekspos preload ke renderer sebagai `window.api`. */
export interface ShellportApi {
  app: {
    info: () => Promise<AppInfo>
  }
  account: {
    summary: () => Promise<AccountSummary>
    /** Daftar akun; mengembalikan recovery key akun untuk dikonfirmasi. */
    register: (input: AccountRegisterInput) => Promise<Result<RecoveryKeyDraft>>
    resendVerification: () => Promise<Result<null>>
    /** Masuk & tautkan vault (atau buat vault baru dari akun di perangkat baru). */
    login: (input: AccountLoginInput) => Promise<Result<AccountLoginResult>>
    recover: (input: AccountRecoverInput) => Promise<Result<null>>
    confirmRecovery: (group: string) => Promise<Result<null>>
    saveRecovery: () => Promise<Result<string | null>>
    rotateRecovery: (password: string) => Promise<Result<RecoveryKeyDraft>>
    changePassword: (input: ChangePasswordInput) => Promise<Result<null>>
    devices: () => Promise<Result<DeviceSummary[]>>
    revokeDevice: (id: string) => Promise<Result<null>>
    entitlements: () => Promise<Result<Entitlements>>
    conflicts: () => Promise<ConflictSummary[]>
    restoreConflict: (id: number) => Promise<Result<null>>
    syncNow: () => Promise<void>
    logout: (input: AccountLogoutInput) => Promise<Result<null>>
    onStatus: (listener: (s: AccountSummary) => void) => () => void
    onDataChanged: (listener: () => void) => () => void
  }
  update: {
    state: () => Promise<UpdateState>
    check: () => Promise<UpdateState>
    /** Restart & pasang. Tanpa `force`, ditolak bila ada sesi/transfer/tunnel aktif. */
    install: (force: boolean) => Promise<InstallUpdateResult>
    setAutoCheck: (enabled: boolean) => Promise<UpdateState>
    /** Buka halaman release (URL ditentukan main). */
    openRelease: () => Promise<void>
    onChanged: (listener: (state: UpdateState) => void) => () => void
  }
  vault: {
    status: () => Promise<VaultStatus>
    setup: (input: SetupVaultInput) => Promise<void>
    unlock: (input: UnlockVaultInput) => Promise<UnlockResult>
    lock: () => Promise<void>
    /** Versi vault & status recovery key. null = belum di-setup. */
    info: () => Promise<VaultInfo | null>
    changePassword: (input: ChangePasswordInput) => Promise<Result<null>>
    /** Buka vault terkunci dengan recovery key sekaligus set master password baru. */
    recover: (input: RecoverVaultInput) => Promise<Result<null>>
    recovery: {
      /** Buat (atau ambil draft yang sama) recovery key baru; belum dipasang ke vault. */
      begin: () => Promise<RecoveryKeyDraft>
      /** Simpan draft ke file lewat dialog di main. value null = dibatalkan. */
      save: () => Promise<Result<string | null>>
      /** Konfirmasi dengan mengetik ulang satu grup → recovery key dipasang. */
      confirm: (group: string) => Promise<Result<null>>
      cancel: () => Promise<void>
    }
    /** Berlangganan perubahan status (mis. auto-lock). Mengembalikan fungsi unsubscribe. */
    onChanged: (listener: (status: VaultStatus) => void) => () => void
    /** Export seluruh vault ke file terenkripsi (dialog simpan di main). */
    exportToFile: (input: ExportVaultInput) => Promise<VaultExportResult>
    /** Pilih file export (dialog di main). Isi file tidak dikirim ke renderer. */
    pickImportFile: () => Promise<VaultImportPick>
    readImport: (fileToken: string, password: string) => Promise<Result<VaultImportPreview>>
    applyImport: (
      token: string,
      applySettings: boolean
    ) => Promise<Result<VaultImportPreview['counts']>>
  }
  hosts: {
    list: () => Promise<HostSummary[]>
    upsert: (input: HostInput) => Promise<Result<HostSummary>>
    duplicate: (id: string) => Promise<HostSummary>
    delete: (id: string) => Promise<void>
    move: (id: string, groupId: string | null) => Promise<void>
  }
  groups: {
    list: () => Promise<GroupSummary[]>
    create: (name: string, color?: string | null) => Promise<GroupSummary>
    rename: (id: string, name: string) => Promise<void>
    delete: (id: string) => Promise<void>
  }
  keys: {
    list: () => Promise<KeySummary[]>
    /** Dialog pilih file di main; isi file tidak dikirim ke renderer. */
    pickFile: () => Promise<PickKeyFileResult>
    import: (input: ImportKeyInput) => Promise<KeyImportResult>
    generate: (input: GenerateKeyInput) => Promise<KeySummary>
    rename: (id: string, label: string) => Promise<void>
    usage: (id: string) => Promise<KeyUsage[]>
    delete: (id: string) => Promise<void>
  }
  session: {
    /** Berlangganan `onData`/`onStatus` dulu, baru panggil `open`. */
    open: (input: OpenSessionInput) => Promise<void>
    write: (sessionId: string, data: string) => void
    resize: (sessionId: string, cols: number, rows: number) => Promise<void>
    close: (sessionId: string) => Promise<void>
    onData: (sessionId: string, listener: (chunk: Uint8Array) => void) => () => void
    onStatus: (sessionId: string, listener: (status: SessionStatus) => void) => () => void
  }
  hostkey: {
    onVerify: (listener: (prompt: HostKeyPrompt) => void) => () => void
    respond: (requestId: string, accept: boolean) => Promise<void>
  }
  settings: {
    get: () => Promise<AppSettings>
    update: (patch: UpdateSettingsInput) => Promise<AppSettings>
  }
  ui: {
    onCommand: (listener: (command: UiCommand) => void) => () => void
  }
  sftp: {
    /** Berlangganan onStatus/onTransfer dulu, baru open. @returns direktori home remote. */
    open: (sftpId: string, hostId: string, password?: string) => Promise<FsResult<string>>
    close: (sftpId: string) => Promise<void>
    list: (sftpId: string, path: string) => Promise<FsResult<FileEntry[]>>
    mkdir: (sftpId: string, dir: string, name: string) => Promise<FsResult<string>>
    rename: (sftpId: string, path: string, newName: string) => Promise<FsResult<string>>
    delete: (sftpId: string, paths: string[]) => Promise<FsResult<null>>
    upload: (sftpId: string, localPaths: string[], remoteDir: string) => Promise<FsResult<number>>
    download: (sftpId: string, remotePaths: string[], localDir: string) => Promise<FsResult<number>>
    cancel: (transferId: string) => Promise<void>
    clearFinished: (sftpId: string) => Promise<void>
    onStatus: (sftpId: string, listener: (status: SftpStatus) => void) => () => void
    onTransfer: (sftpId: string, listener: (info: TransferInfo) => void) => () => void
  }
  forwards: {
    list: () => Promise<ForwardSummary[]>
    upsert: (input: ForwardInput) => Promise<Result<string>>
    delete: (id: string) => Promise<void>
    start: (id: string, password?: string) => Promise<Result<null>>
    stop: (id: string) => Promise<void>
    onStatus: (listener: (e: { id: string; status: ForwardStatus }) => void) => () => void
  }
  import: {
    /** Dialog pilih file di main. null = dibatalkan. */
    pickFile: (kind: 'ssh-config' | 'csv') => Promise<string | null>
    /** Tanpa path = ~/.ssh/config. */
    previewSshConfig: (path?: string) => Promise<FsResult<ImportPreview>>
    previewCsv: (path: string) => Promise<FsResult<ImportPreview>>
    commit: (input: ImportCommitInput) => Promise<Result<ImportSummary>>
  }
  snippets: {
    list: () => Promise<SnippetSummary[]>
    upsert: (input: SnippetInput) => Promise<Result<SnippetSummary>>
    delete: (id: string) => Promise<void>
  }
  local: {
    home: () => Promise<string>
    list: (path: string) => Promise<FsResult<FileEntry[]>>
    mkdir: (dir: string, name: string) => Promise<FsResult<string>>
    rename: (path: string, newName: string) => Promise<FsResult<string>>
    /** Pindahkan ke Trash/Recycle Bin. */
    trash: (paths: string[]) => Promise<FsResult<null>>
    /** Path asli dari File yang di-drop dari file explorer OS. */
    pathForFile: (file: File) => string
  }
}
