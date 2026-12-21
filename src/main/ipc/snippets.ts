import { z } from 'zod'
import { IpcChannels } from '../../shared/channels'
import { IdSchema } from '../../shared/hosts'
import type { Result } from '../../shared/ipc'
import { SnippetInputSchema, type SnippetSummary } from '../../shared/snippets'
import type { SnippetsRepo } from '../db/snippets-repo'
import type { Vault } from '../vault/vault'
import { handle } from './handle'

export function registerSnippetsIpc(repo: SnippetsRepo, vault: Vault): void {
  const opts = { guard: () => vault.isUnlocked() }
  handle(IpcChannels.snippetsList, z.undefined(), () => repo.list(), opts)
  handle(
    IpcChannels.snippetsUpsert,
    z.unknown(),
    (raw): Result<SnippetSummary> => {
      const parsed = SnippetInputSchema.safeParse(raw)
      if (!parsed.success) {
        return { ok: false, error: parsed.error.issues[0]?.message ?? 'Input tidak valid' }
      }
      return { ok: true, value: repo.upsert(parsed.data) }
    },
    opts
  )
  handle(IpcChannels.snippetsDelete, IdSchema, ({ id }) => repo.delete(id), opts)
}
