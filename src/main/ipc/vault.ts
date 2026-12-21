import { z } from 'zod'
import { IpcChannels } from '../../shared/ipc'
import {
  SetupVaultSchema,
  UnlockVaultSchema,
  type UnlockResult,
  type VaultStatus
} from '../../shared/vault'
import type { Vault } from '../vault/vault'
import { handle } from './handle'

export function registerVaultIpc(vault: Vault): void {
  handle(IpcChannels.vaultStatus, z.undefined(), (): VaultStatus => vault.status())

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
}
