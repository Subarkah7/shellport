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
