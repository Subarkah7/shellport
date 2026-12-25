import { z } from 'zod'

/**
 * Kontrak sync E2E (docs/SYNC-PLAN.md › Mesin sync). Dipakai client (M11) dan server (M12).
 * Server hanya melihat field envelope; isi entitas ada di `blob` (AES-256-GCM, AAD = envelope).
 */

export const SYNC_TYPES = ['group', 'key', 'host', 'knownHost', 'forward', 'snippet'] as const
export const SyncTypeSchema = z.enum(SYNC_TYPES)
export type SyncType = z.infer<typeof SyncTypeSchema>

/** Batas ukuran blob (base64) per record. */
export const MAX_BLOB_LENGTH = 1_000_000

const envelope = {
  type: SyncTypeSchema,
  /** UUID entitas; known host: `kh_<hmac>` agar hostname tidak terlihat server. */
  id: z.string().min(1).max(128),
  deleted: z.boolean(),
  /** Epoch ms dari perangkat yang menulis (untuk last-write-wins). */
  updatedAt: z.number().int().nonnegative(),
  blob: z.string().min(1).max(MAX_BLOB_LENGTH)
}

export const SyncRecordSchema = z.object({
  ...envelope,
  /** Nomor urut dari server, monoton per akun. */
  rev: z.number().int().positive()
})
export type SyncRecord = z.infer<typeof SyncRecordSchema>

export const PushRecordSchema = z.object({
  ...envelope,
  /** rev yang terakhir diketahui client; 0 = record baru. Tidak cocok → konflik. */
  baseRev: z.number().int().nonnegative()
})
export type PushRecord = z.infer<typeof PushRecordSchema>

export interface PullResponse {
  records: SyncRecord[]
  /** rev tertinggi yang sudah dikirim; dipakai sebagai `since` berikutnya. */
  cursor: number
  hasMore: boolean
}

export interface PushResponse {
  accepted: { type: SyncType; id: string; rev: number }[]
  conflicts: { type: SyncType; id: string }[]
  /** Ditolak walau baseRev cocok (mis. melewati batas paket); tetap di outbox client. */
  rejected?: { type: SyncType; id: string; reason: 'limit_exceeded' }[]
}

/** Maks. record per push / per halaman pull. */
export const SYNC_BATCH_MAX = 500

export const PushBodySchema = z.object({
  records: z.array(PushRecordSchema).max(SYNC_BATCH_MAX)
})

export const PullQuerySchema = z.object({
  since: z.coerce.number().int().nonnegative().default(0),
  limit: z.coerce.number().int().min(1).max(SYNC_BATCH_MAX).default(SYNC_BATCH_MAX)
})

/** Transport ke server sync (HTTP di M13; palsu in-memory di test). */
export interface SyncTransport {
  pull: (since: number) => Promise<PullResponse>
  push: (records: PushRecord[]) => Promise<PushResponse>
}

/** AAD untuk blob: mengikat isi ke envelope agar record tidak bisa ditukar/diubah server. */
export function syncAad(r: {
  type: SyncType
  id: string
  updatedAt: number
  deleted: boolean
}): string {
  return `shellport-sync-v1\n${r.type}\n${r.id}\n${r.updatedAt}\n${r.deleted ? 1 : 0}`
}
