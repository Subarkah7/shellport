import { z } from 'zod'

export const VAULT_STATUSES = ['uninitialized', 'locked', 'unlocked'] as const
export type VaultStatus = (typeof VAULT_STATUSES)[number]

export const MASTER_PASSWORD_MIN = 8

export const SetupVaultSchema = z.object({
  password: z.string().min(MASTER_PASSWORD_MIN).max(1024)
})
export type SetupVaultInput = z.infer<typeof SetupVaultSchema>

export const UnlockVaultSchema = z.object({
  password: z.string().min(1).max(1024)
})
export type UnlockVaultInput = z.infer<typeof UnlockVaultSchema>

export type UnlockResult = { ok: true } | { ok: false; error: 'invalid_password' }

export interface VaultInfo {
  version: number
  /** `account` = vault tertaut ke akun sync (master password = password akun). */
  mode: 'local' | 'account'
  hasRecoveryKey: boolean
  recoveryCreatedAt: number | null
}

/** Recovery key yang baru dibuat, menunggu konfirmasi pengguna (belum tersimpan di vault). */
export interface RecoveryKeyDraft {
  /** `XXXX-XXXX-…` (8 grup). Hanya untuk ditampilkan; jangan disimpan di renderer. */
  key: string
  /** Grup ke-N (1-based) yang harus diketik ulang pengguna untuk konfirmasi. */
  confirmGroup: number
}

export const ConfirmRecoveryKeySchema = z.object({ group: z.string().trim().min(1).max(16) })

export const RecoverVaultSchema = z.object({
  recoveryKey: z.string().min(1).max(128),
  newPassword: SetupVaultSchema.shape.password
})
export type RecoverVaultInput = z.infer<typeof RecoverVaultSchema>

export const ChangePasswordSchema = z.object({
  current: UnlockVaultSchema.shape.password,
  next: SetupVaultSchema.shape.password
})
export type ChangePasswordInput = z.infer<typeof ChangePasswordSchema>
