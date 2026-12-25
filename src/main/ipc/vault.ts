import { randomInt } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { app, BrowserWindow, dialog } from 'electron'
import { z } from 'zod'
import { IpcChannels, type Result } from '../../shared/ipc'
import {
  ChangePasswordSchema,
  ConfirmRecoveryKeySchema,
  RecoverVaultSchema,
  SetupVaultSchema,
  UnlockVaultSchema,
  type RecoveryKeyDraft,
  type UnlockResult,
  type VaultInfo,
  type VaultStatus
} from '../../shared/vault'
import { logInfo } from '../log'
import {
  RECOVERY_GROUPS,
  formatRecoveryKey,
  generateRecoveryEntropy,
  normalizeRecoveryInput,
  parseRecoveryKey,
  recoveryGroup
} from '../vault/recovery-key'
import type { Vault } from '../vault/vault'
import { handle } from './handle'

/** Recovery key yang sedang ditampilkan ke pengguna, belum dipasang ke vault. */
let draft: { entropy: Buffer; formatted: string; confirmGroup: number } | null = null

/** Buang draft recovery key (dipanggil saat vault terkunci). */
export function clearRecoveryDraft(): void {
  draft?.entropy.fill(0)
  draft = null
}

function recoveryFileText(formatted: string): string {
  return [
    'Shellport — recovery key vault',
    '',
    formatted,
    '',
    'Pakai recovery key ini di layar "Vault terkunci" › "Lupa master password?" untuk membuka',
    'vault dan membuat master password baru. Siapa pun yang memegang recovery key ini bisa membuka',
    'vault kamu: simpan di tempat aman (password manager, cetak dan simpan di lemari), jangan di',
    'folder yang ikut ter-sync tanpa enkripsi.',
    '',
    `Dibuat: ${new Date().toISOString()}`,
    ''
  ].join('\n')
}

export function registerVaultIpc(vault: Vault): void {
  const unlocked = { guard: () => vault.isUnlocked() }

  handle(IpcChannels.vaultStatus, z.undefined(), (): VaultStatus => vault.status())
  handle(IpcChannels.vaultInfo, z.undefined(), (): VaultInfo | null => vault.info())

  handle(IpcChannels.vaultSetup, SetupVaultSchema, async ({ password }) => {
    await vault.setup(password)
  })

  handle(
    IpcChannels.vaultUnlock,
    UnlockVaultSchema,
    async ({ password }): Promise<UnlockResult> => {
      const ok = await vault.unlock(password)
      return ok ? { ok: true } : { ok: false, error: 'invalid_password' }
    }
  )

  handle(IpcChannels.vaultLock, z.undefined(), () => {
    vault.lock()
  })

  handle(
    IpcChannels.vaultChangePassword,
    ChangePasswordSchema,
    async ({ current, next }): Promise<Result<null>> => {
      const ok = await vault.changePassword(current, next)
      if (!ok) return { ok: false, error: 'Master password saat ini salah.' }
      logInfo('vault', 'master password changed')
      return { ok: true, value: null }
    },
    unlocked
  )

  handle(
    IpcChannels.vaultRecover,
    RecoverVaultSchema,
    async ({ recoveryKey, newPassword }): Promise<Result<null>> => {
      const parsed = parseRecoveryKey(recoveryKey)
      if (!parsed.ok) {
        return {
          ok: false,
          error:
            parsed.error === 'checksum'
              ? 'Recovery key salah ketik. Periksa kembali setiap karakter.'
              : 'Format recovery key tidak valid (8 grup × 4 karakter).'
        }
      }
      try {
        const ok = await vault.recover(parsed.entropy, newPassword)
        if (!ok) return { ok: false, error: 'Recovery key ini bukan milik vault ini.' }
        logInfo('vault', 'unlocked with recovery key; master password reset')
        return { ok: true, value: null }
      } finally {
        parsed.entropy.fill(0)
      }
    }
  )

  // ── Recovery key: buat → (simpan ke file) → konfirmasi ────────────────────

  handle(
    IpcChannels.vaultRecoveryBegin,
    z.undefined(),
    (): RecoveryKeyDraft => {
      // Idempoten: render ulang komponen tidak boleh membuat key yang berbeda dari yang tampil.
      if (!draft) {
        const entropy = generateRecoveryEntropy()
        draft = {
          entropy,
          formatted: formatRecoveryKey(entropy),
          confirmGroup: randomInt(1, RECOVERY_GROUPS + 1)
        }
      }
      return { key: draft.formatted, confirmGroup: draft.confirmGroup }
    },
    unlocked
  )

  handle(
    IpcChannels.vaultRecoverySave,
    z.undefined(),
    async (_input, event): Promise<Result<string | null>> => {
      if (!draft) return { ok: false, error: 'Recovery key tidak ditemukan. Mulai ulang.' }
      let path = process.env['SHELLPORT_TEST_RECOVERY_FILE']
      if (!path) {
        const options: Electron.SaveDialogOptions = {
          title: 'Simpan recovery key',
          defaultPath: join(app.getPath('documents'), 'shellport-recovery-key.txt'),
          filters: [{ name: 'Teks', extensions: ['txt'] }]
        }
        const win = BrowserWindow.fromWebContents(event.sender)
        const res = win
          ? await dialog.showSaveDialog(win, options)
          : await dialog.showSaveDialog(options)
        if (res.canceled || !res.filePath) return { ok: true, value: null }
        path = res.filePath
      }
      await writeFile(path, recoveryFileText(draft.formatted), { mode: 0o600 })
      return { ok: true, value: path }
    },
    unlocked
  )

  handle(
    IpcChannels.vaultRecoveryConfirm,
    ConfirmRecoveryKeySchema,
    ({ group }): Result<null> => {
      if (!draft) return { ok: false, error: 'Recovery key tidak ditemukan. Mulai ulang.' }
      const expected = recoveryGroup(draft.formatted, draft.confirmGroup)
      if (normalizeRecoveryInput(group) !== expected) {
        return { ok: false, error: `Grup ke-${draft.confirmGroup} tidak cocok.` }
      }
      vault.setRecoveryKey(draft.entropy)
      clearRecoveryDraft()
      logInfo('vault', 'recovery key set')
      return { ok: true, value: null }
    },
    unlocked
  )

  handle(IpcChannels.vaultRecoveryCancel, z.undefined(), () => clearRecoveryDraft())
}
