import { z } from 'zod'
import {
  GroupCreateSchema,
  GroupRenameSchema,
  HostInputSchema,
  IdSchema,
  MoveHostSchema,
  type HostSummary
} from '../../shared/hosts'
import { IpcChannels, type Result } from '../../shared/ipc'
import { HostValidationError, type HostsRepo } from '../db/hosts-repo'
import type { Vault } from '../vault/vault'
import { handle } from './handle'

export function registerHostsIpc(repo: HostsRepo, vault: Vault): void {
  const opts = { guard: () => vault.isUnlocked() }

  handle(IpcChannels.hostsList, z.undefined(), () => repo.listHosts(), opts)

  // Skema dicek manual agar pesan validasi bisa ditampilkan di form.
  handle(
    IpcChannels.hostsUpsert,
    z.unknown(),
    (raw): Result<HostSummary> => {
      const parsed = HostInputSchema.safeParse(raw)
      if (!parsed.success) {
        return { ok: false, error: parsed.error.issues[0]?.message ?? 'Input tidak valid' }
      }
      try {
        return { ok: true, value: repo.upsertHost(parsed.data) }
      } catch (e) {
        if (e instanceof HostValidationError) return { ok: false, error: e.message }
        throw e
      }
    },
    opts
  )

  handle(IpcChannels.hostsDuplicate, IdSchema, ({ id }) => repo.duplicateHost(id), opts)
  handle(IpcChannels.hostsDelete, IdSchema, ({ id }) => repo.deleteHost(id), opts)
  handle(
    IpcChannels.hostsMove,
    MoveHostSchema,
    ({ id, groupId }) => repo.moveHost(id, groupId),
    opts
  )

  handle(IpcChannels.groupsList, z.undefined(), () => repo.listGroups(), opts)
  handle(
    IpcChannels.groupsCreate,
    GroupCreateSchema,
    ({ name, color }) => repo.createGroup(name, color),
    opts
  )
  handle(
    IpcChannels.groupsRename,
    GroupRenameSchema,
    ({ id, name }) => repo.renameGroup(id, name),
    opts
  )
  handle(IpcChannels.groupsDelete, IdSchema, ({ id }) => repo.deleteGroup(id), opts)

  handle(IpcChannels.keysList, z.undefined(), () => repo.listKeySummaries(), opts)
}
