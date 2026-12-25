import type { Db } from '../db/client'
import type { ForwardsRepo } from '../db/forwards-repo'
import type { HostsRepo } from '../db/hosts-repo'
import type { SnippetsRepo } from '../db/snippets-repo'
import type { ForwardManager } from '../forward/forward-manager'
import type { ImportService } from '../import/import-service'
import type { KeysRepo } from '../keys/keys-repo'
import type { UpdateService } from '../update/update-service'
import type { AccountService } from '../account/account-service'
import type { Vault } from '../vault/vault'
import { registerAppIpc } from './app'
import { registerForwardsIpc } from './forwards'
import { registerImportIpc } from './import'
import { registerSnippetsIpc } from './snippets'
import { registerHostsIpc } from './hosts'
import { registerKeysIpc } from './keys'
import type { SessionBridge } from './session'
import type { SftpBridge } from './sftp'
import { registerSettingsIpc } from './settings'
import { registerVaultIpc } from './vault'
import { registerVaultTransferIpc } from './vault-transfer'
import { registerUpdateIpc } from './update'
import { registerAccountIpc } from './account'

export interface IpcDeps {
  db: Db
  vault: Vault
  hostsRepo: HostsRepo
  keysRepo: KeysRepo
  sessions: SessionBridge
  sftp: SftpBridge
  forwardsRepo: ForwardsRepo
  forwards: ForwardManager
  snippetsRepo: SnippetsRepo
  importer: ImportService
  updates: UpdateService
  account: AccountService
}

/** Satu file per domain; daftarkan semuanya di sini. */
export function registerIpc(deps: IpcDeps): void {
  registerAppIpc()
  registerUpdateIpc(deps.updates)
  registerAccountIpc(deps.account, deps.vault)
  registerVaultIpc(deps.vault)
  registerVaultTransferIpc(deps.db, deps.vault)
  registerHostsIpc(deps.hostsRepo, deps.vault)
  registerKeysIpc(deps.keysRepo, deps.vault)
  deps.sessions.register(deps.vault)
  deps.sftp.register(deps.vault)
  registerForwardsIpc(deps.forwardsRepo, deps.forwards, deps.sessions, deps.vault)
  registerSnippetsIpc(deps.snippetsRepo, deps.vault)
  registerImportIpc(deps.importer, deps.vault)
  registerSettingsIpc(deps.db, deps.vault)
}
