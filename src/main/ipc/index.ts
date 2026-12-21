import type { HostsRepo } from '../db/hosts-repo'
import type { Vault } from '../vault/vault'
import { registerAppIpc } from './app'
import { registerHostsIpc } from './hosts'
import { registerVaultIpc } from './vault'

export interface IpcDeps {
  vault: Vault
  hostsRepo: HostsRepo
}

/** Satu file per domain; daftarkan semuanya di sini. */
export function registerIpc(deps: IpcDeps): void {
  registerAppIpc()
  registerVaultIpc(deps.vault)
  registerHostsIpc(deps.hostsRepo, deps.vault)
}
