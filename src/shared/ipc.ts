import { z } from 'zod'
import type { GroupSummary, HostInput, HostSummary } from './hosts'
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
import type { SetupVaultInput, UnlockResult, UnlockVaultInput, VaultStatus } from './vault'

/**
 * Kontrak IPC bersama antara main, preload, dan renderer.
 * Setiap kanal punya skema Zod untuk input (divalidasi di main) dan tipe output.
 */

export { IpcChannels, IpcEvents, type IpcChannel } from './channels'

export const AppInfoSchema = z.object({
  name: z.string(),
  version: z.string(),
  platform: z.string(),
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
  vault: {
    status: () => Promise<VaultStatus>
    setup: (input: SetupVaultInput) => Promise<void>
    unlock: (input: UnlockVaultInput) => Promise<UnlockResult>
    lock: () => Promise<void>
    /** Berlangganan perubahan status (mis. auto-lock). Mengembalikan fungsi unsubscribe. */
    onChanged: (listener: (status: VaultStatus) => void) => () => void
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
}
