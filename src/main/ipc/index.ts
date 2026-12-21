import type { Vault } from '../vault/vault'
import { registerAppIpc } from './app'
import { registerVaultIpc } from './vault'

export interface IpcDeps {
  vault: Vault
}

/** Satu file per domain; daftarkan semuanya di sini. */
export function registerIpc(deps: IpcDeps): void {
  registerAppIpc()
  registerVaultIpc(deps.vault)
}
