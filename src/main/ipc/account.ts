import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { app, BrowserWindow, dialog } from 'electron'
import { z } from 'zod'
import {
  AccountLoginSchema,
  AccountLogoutSchema,
  AccountPasswordCheckSchema,
  AccountRecoverSchema,
  AccountRegisterSchema
} from '../../shared/account'
import { IpcChannels } from '../../shared/channels'
import type { Result } from '../../shared/ipc'
import { ChangePasswordSchema, ConfirmRecoveryKeySchema } from '../../shared/vault'
import type { AccountService } from '../account/account-service'
import type { Vault } from '../vault/vault'
import { handle } from './handle'

const IdSchema = z.object({ id: z.string().uuid() })
const ConflictIdSchema = z.object({ id: z.number().int().positive() })

function recoveryFileText(formatted: string): string {
  return [
    'Shellport — recovery key AKUN',
    '',
    formatted,
    '',
    'Pakai recovery key ini jika lupa password akun Shellport ("Lupa password akun?" di layar',
    'terkunci atau saat masuk). Siapa pun yang memegang recovery key ini dan email kamu bisa',
    'mengambil alih akun: simpan di tempat aman, jangan di folder yang ter-sync tanpa enkripsi.',
    '',
    `Dibuat: ${new Date().toISOString()}`,
    ''
  ].join('\n')
}

export function registerAccountIpc(account: AccountService, vault: Vault): void {
  const unlocked = { guard: () => vault.isUnlocked() }

  handle(IpcChannels.accountSummary, z.undefined(), () => account.summary())
  handle(
    IpcChannels.accountRegister,
    AccountRegisterSchema,
    (i) => account.register(i.serverUrl, i.email, i.password),
    unlocked
  )
  handle(IpcChannels.accountResend, z.undefined(), () => account.resendVerification())
  // Tanpa guard: dipakai juga di layar setup (vault belum ada).
  handle(IpcChannels.accountLogin, AccountLoginSchema, (i) =>
    account.login(i.serverUrl, i.email, i.password, i.replaceDeviceId)
  )
  // Tanpa guard: dipakai di layar terkunci.
  handle(IpcChannels.accountRecover, AccountRecoverSchema, (i) => account.recover(i))
  handle(
    IpcChannels.accountConfirmRecovery,
    ConfirmRecoveryKeySchema,
    ({ group }) => account.confirmRecovery(group),
    unlocked
  )
  handle(
    IpcChannels.accountSaveRecovery,
    z.undefined(),
    async (_i, event): Promise<Result<string | null>> => {
      const text = account.recoveryDraftText()
      if (!text) return { ok: false, error: 'Recovery key tidak ditemukan. Mulai ulang.' }
      let path = process.env['SHELLPORT_TEST_RECOVERY_FILE']
      if (!path) {
        const options: Electron.SaveDialogOptions = {
          title: 'Simpan recovery key akun',
          defaultPath: join(app.getPath('documents'), 'shellport-account-recovery-key.txt'),
          filters: [{ name: 'Teks', extensions: ['txt'] }]
        }
        const win = BrowserWindow.fromWebContents(event.sender)
        const res = win
          ? await dialog.showSaveDialog(win, options)
          : await dialog.showSaveDialog(options)
        if (res.canceled || !res.filePath) return { ok: true, value: null }
        path = res.filePath
      }
      await writeFile(path, recoveryFileText(text), { mode: 0o600 })
      return { ok: true, value: path }
    },
    unlocked
  )
  handle(
    IpcChannels.accountRotateRecovery,
    AccountPasswordCheckSchema,
    ({ password }) => account.rotateRecoveryKey(password),
    unlocked
  )
  handle(
    IpcChannels.accountChangePassword,
    ChangePasswordSchema,
    ({ current, next }) => account.changePassword(current, next),
    unlocked
  )
  handle(IpcChannels.accountDevices, z.undefined(), () => account.devices(), unlocked)
  handle(IpcChannels.accountRevokeDevice, IdSchema, ({ id }) => account.revokeDevice(id), unlocked)
  handle(IpcChannels.accountEntitlements, z.undefined(), () => account.entitlements(), unlocked)
  handle(IpcChannels.accountConflicts, z.undefined(), () => account.conflicts(), unlocked)
  handle(
    IpcChannels.accountRestoreConflict,
    ConflictIdSchema,
    ({ id }) => account.restoreConflict(id),
    unlocked
  )
  handle(IpcChannels.accountSyncNow, z.undefined(), () => account.syncNow(), unlocked)
  handle(
    IpcChannels.accountLogout,
    AccountLogoutSchema,
    (i) => account.logout(i.mode, i.mode === 'keep' ? i.password : undefined),
    unlocked
  )
}
