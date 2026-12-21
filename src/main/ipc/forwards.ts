import { BrowserWindow } from 'electron'
import { z } from 'zod'
import { IpcChannels, IpcEvents } from '../../shared/channels'
import {
  ForwardInputSchema,
  ForwardStartSchema,
  type ForwardStatus,
  type ForwardSummary
} from '../../shared/forwards'
import { IdSchema } from '../../shared/hosts'
import type { Result } from '../../shared/ipc'
import { ForwardValidationError, type ForwardsRepo } from '../db/forwards-repo'
import type { ForwardManager } from '../forward/forward-manager'
import { SessionError } from '../ssh/target'
import type { Vault } from '../vault/vault'
import { handle } from './handle'
import type { SessionBridge } from './session'

/** Status tunnel dikirim ke semua jendela (tunnel tidak terikat ke tab). */
export function broadcastForwardStatus(id: string, status: ForwardStatus): void {
  for (const win of BrowserWindow.getAllWindows()) {
    win.webContents.send(IpcEvents.forwardStatus, { id, status })
  }
}

export function registerForwardsIpc(
  repo: ForwardsRepo,
  manager: ForwardManager,
  sessions: SessionBridge,
  vault: Vault
): void {
  const opts = { guard: () => vault.isUnlocked() }

  handle(
    IpcChannels.forwardList,
    z.undefined(),
    (): ForwardSummary[] => repo.list().map((f) => ({ ...f, status: manager.status(f.id) })),
    opts
  )

  handle(
    IpcChannels.forwardUpsert,
    z.unknown(),
    (raw): Result<string> => {
      const parsed = ForwardInputSchema.safeParse(raw)
      if (!parsed.success) {
        return { ok: false, error: parsed.error.issues[0]?.message ?? 'Input tidak valid' }
      }
      if (parsed.data.id && manager.isRunning(parsed.data.id)) {
        return { ok: false, error: 'Hentikan tunnel dulu sebelum mengubahnya' }
      }
      try {
        return { ok: true, value: repo.upsert(parsed.data) }
      } catch (e) {
        if (e instanceof ForwardValidationError) return { ok: false, error: e.message }
        throw e
      }
    },
    opts
  )

  handle(
    IpcChannels.forwardDelete,
    IdSchema,
    ({ id }) => {
      manager.stop(id)
      repo.delete(id)
    },
    opts
  )

  handle(
    IpcChannels.forwardStart,
    ForwardStartSchema,
    async ({ id, password }, event): Promise<Result<null>> => {
      const spec = repo.get(id)
      if (!spec) return { ok: false, error: 'Preset tidak ditemukan' }
      // Dialog host key untuk tunnel ini muncul di jendela yang menekan Start.
      sessions.registerOwner(id, event.sender)
      try {
        await manager.start(spec, password)
        return { ok: true, value: null }
      } catch (e) {
        return { ok: false, error: e instanceof SessionError ? e.message : 'Gagal memulai tunnel' }
      }
    },
    opts
  )

  handle(IpcChannels.forwardStop, IdSchema, ({ id }) => manager.stop(id), opts)
}
