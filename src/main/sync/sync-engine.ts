import { createHmac } from 'node:crypto'
import { and, eq, lt, sql } from 'drizzle-orm'
import {
  SYNC_TYPES,
  SyncRecordSchema,
  syncAad,
  type PushRecord,
  type SyncRecord,
  type SyncTransport,
  type SyncType
} from '../../shared/sync'
import type { Db } from '../db/client'
import { syncApplying, syncChanges, syncConflicts, syncRecords, syncState } from '../db/schema'
import { decrypt, encrypt } from '../vault/crypto'
import {
  PayloadSchemas,
  applyDelete,
  applyUpsert,
  enqueueAll,
  readLocal,
  reconcileRefs,
  type AnyPayload,
  type SecretBox
} from './entities'

/** Isi blob setelah didekripsi. `data` null = tombstone. */
interface Envelope {
  key: string
  data: AnyPayload | null
}

export interface SyncEngineDeps {
  db: Db
  /** Vault lokal (kolom *_enc). Harus terbuka saat sync. */
  vault: SecretBox & { isUnlocked: () => boolean }
  /** Kunci data akun (AK) — sama di semua perangkat akun. */
  syncKey: Buffer
  transport: SyncTransport
  now?: () => number
  /** Hanya menerima ringkasan (angka); jangan pernah isi record. */
  log?: (message: string) => void
}

export interface SyncResult {
  pulled: number
  applied: number
  pushed: number
  /** Konflik yang diselesaikan (versi kalah tersimpan di sync_conflicts). */
  conflicts: number
  /** Record dari server yang ditolak (blob rusak/diubah, isi tidak valid). */
  rejected: number
  /** Known host yang tidak diterapkan karena fingerprint lokal berbeda. */
  hostKeyMismatches: number
}

const MAX_ATTEMPTS = 5
const CONFLICT_RETENTION_MS = 30 * 24 * 60 * 60 * 1000

/**
 * Mesin sync E2E per record (docs/SYNC-PLAN.md › Mesin sync). Tanpa Electron & jaringan:
 * transport di-inject. Aturan konflik: `updatedAt` terbaru menang per record; seri → tombstone
 * menang, lalu isi kanonik terbesar (deterministik di semua perangkat).
 */
export class SyncEngine {
  private readonly now: () => number

  constructor(private readonly deps: SyncEngineDeps) {
    this.now = deps.now ?? Date.now
  }

  /** Tandai semua entitas lokal untuk diunggah (saat vault pertama kali ditautkan ke akun). */
  enqueueAll(): void {
    enqueueAll(this.deps.db, this.now())
  }

  /** id record di server. Known host memakai HMAC agar hostname tidak terlihat server. */
  serverId(type: SyncType, key: string): string {
    if (type !== 'knownHost') return key
    return 'kh_' + createHmac('sha256', this.deps.syncKey).update(key).digest('hex').slice(0, 40)
  }

  async sync(): Promise<SyncResult> {
    if (!this.deps.vault.isUnlocked()) throw new Error('Vault is locked')
    const result: SyncResult = {
      pulled: 0,
      applied: 0,
      pushed: 0,
      conflicts: 0,
      rejected: 0,
      hostKeyMismatches: 0
    }
    this.pruneConflicts()
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      const records = await this.pullAll()
      result.pulled += records.length
      this.apply(records, result)

      const batch = this.buildPush()
      if (batch.records.length === 0) break
      const res = await this.deps.transport.push(batch.records)
      this.ackPush(res.accepted, batch.index)
      result.pushed += res.accepted.length
      if (res.conflicts.length === 0) break
    }
    this.deps.db.update(syncState).set({ lastSyncAt: this.now() }).where(eq(syncState.id, 1)).run()
    this.deps.log?.(
      `sync: pulled ${result.pulled}, applied ${result.applied}, pushed ${result.pushed}, ` +
        `conflicts ${result.conflicts}, rejected ${result.rejected}, ` +
        `hostkey mismatches ${result.hostKeyMismatches}`
    )
    return result
  }

  // ── pull ─────────────────────────────────────────────────────────────────

  private cursor(): number {
    return this.deps.db.select().from(syncState).where(eq(syncState.id, 1)).get()?.cursor ?? 0
  }

  private async pullAll(): Promise<SyncRecord[]> {
    const out: SyncRecord[] = []
    let since = this.cursor()
    for (;;) {
      const page = await this.deps.transport.pull(since)
      out.push(...page.records)
      if (!page.hasMore || page.cursor <= since) {
        since = Math.max(since, page.cursor)
        break
      }
      since = page.cursor
    }
    this.pendingCursor = since
    return out
  }

  private pendingCursor = 0

  /** Terapkan satu batch pull dalam satu transaksi (gagal = DB lokal tidak berubah). */
  private apply(records: SyncRecord[], result: SyncResult): void {
    const { db } = this.deps
    db.transaction((tx) => {
      tx.run(sql`PRAGMA defer_foreign_keys = ON`)
      const txDb = tx as unknown as Db
      for (const rec of records) this.applyOne(txDb, rec, result)
      reconcileRefs(txDb)
      tx.update(syncState)
        .set({ cursor: Math.max(this.cursor(), this.pendingCursor) })
        .where(eq(syncState.id, 1))
        .run()
    })
  }

  private open(rec: SyncRecord): Envelope | null {
    try {
      if (!SyncRecordSchema.safeParse(rec).success) return null
      const env = JSON.parse(decrypt(this.deps.syncKey, rec.blob, syncAad(rec))) as Envelope
      if (typeof env !== 'object' || env === null || typeof env.key !== 'string') return null
      // Envelope harus cocok dengan id (mencegah record ditukar antar entitas).
      if (this.serverId(rec.type, env.key) !== rec.id) return null
      if (rec.deleted) return env.data === null ? env : null
      const parsed = PayloadSchemas[rec.type].safeParse(env.data)
      if (!parsed.success) return null
      return { key: env.key, data: parsed.data }
    } catch {
      return null
    }
  }

  private applyOne(db: Db, rec: SyncRecord, result: SyncResult): void {
    const env = this.open(rec)
    if (!env) {
      result.rejected++
      return
    }
    const key = env.key
    const known = db
      .select()
      .from(syncRecords)
      .where(and(eq(syncRecords.entityType, rec.type), eq(syncRecords.entityKey, key)))
      .get()
    if (known && known.rev >= rec.rev) return // record kita sendiri / sudah diterapkan

    const pending = db
      .select()
      .from(syncChanges)
      .where(and(eq(syncChanges.entityType, rec.type), eq(syncChanges.entityKey, key)))
      .get()

    let applyRemote = true
    if (pending) {
      const local = readLocal(db, this.deps.vault, rec.type, key)
      const localTs = local ? local.updatedAt : pending.changedAt
      applyRemote = remoteWins(rec, env.data, localTs, local?.data ?? null)
      result.conflicts++
      if (applyRemote) {
        if (local) this.saveConflict(db, rec.type, key, 'local', local.data)
        db.delete(syncChanges)
          .where(and(eq(syncChanges.entityType, rec.type), eq(syncChanges.entityKey, key)))
          .run()
      } else if (env.data) {
        this.saveConflict(db, rec.type, key, 'remote', env.data)
      }
    }

    if (applyRemote) {
      // Entitas ini tidak dicatat outbox; efek turunannya (cascade/SET NULL) tetap dicatat.
      db.insert(syncApplying).values({ entityType: rec.type, entityKey: key }).run()
      const outcome = env.data
        ? applyUpsert(db, this.deps.vault, rec.type, env.data, rec.updatedAt)
        : applyDelete(db, rec.type, key)
      db.delete(syncApplying).run()
      if (outcome.kind === 'applied') result.applied++
      if (outcome.kind === 'rejected' && env.data) {
        result.hostKeyMismatches++
        this.saveConflict(db, rec.type, key, 'rejected', env.data)
      }
      if (outcome.kind === 'applied' && outcome.adoptedLocalKey) {
        // Entitas lokal digabung ke id dari server; perubahan lokalnya tidak perlu dikirim.
        db.delete(syncChanges)
          .where(
            and(
              eq(syncChanges.entityType, rec.type),
              eq(syncChanges.entityKey, outcome.adoptedLocalKey)
            )
          )
          .run()
      }
    }

    db.insert(syncRecords)
      .values({
        entityType: rec.type,
        entityKey: key,
        rev: rec.rev,
        updatedAt: rec.updatedAt,
        deleted: rec.deleted
      })
      .onConflictDoUpdate({
        target: [syncRecords.entityType, syncRecords.entityKey],
        set: { rev: rec.rev, updatedAt: rec.updatedAt, deleted: rec.deleted }
      })
      .run()
  }

  // ── push ─────────────────────────────────────────────────────────────────

  private buildPush(): {
    records: PushRecord[]
    index: Map<string, { type: SyncType; key: string; changedAt: number; record: PushRecord }>
  } {
    const { db } = this.deps
    const records: PushRecord[] = []
    const index = new Map<
      string,
      { type: SyncType; key: string; changedAt: number; record: PushRecord }
    >()
    for (const ch of db.select().from(syncChanges).all()) {
      if (!SYNC_TYPES.includes(ch.entityType)) continue
      const local = readLocal(db, this.deps.vault, ch.entityType, ch.entityKey)
      const known = db
        .select()
        .from(syncRecords)
        .where(
          and(eq(syncRecords.entityType, ch.entityType), eq(syncRecords.entityKey, ch.entityKey))
        )
        .get()
      if (!local && (!known || known.deleted)) {
        // Dibuat lalu dihapus sebelum sempat di-sync (atau key lokal saja): tidak ada yang dikirim.
        db.delete(syncChanges)
          .where(
            and(
              eq(syncChanges.entityType, ch.entityType),
              eq(syncChanges.entityKey, ch.entityKey),
              eq(syncChanges.changedAt, ch.changedAt)
            )
          )
          .run()
        continue
      }
      const id = this.serverId(ch.entityType, ch.entityKey)
      const head = {
        type: ch.entityType,
        id,
        deleted: !local,
        updatedAt: local ? local.updatedAt : ch.changedAt
      }
      const envelope: Envelope = { key: ch.entityKey, data: local?.data ?? null }
      const record: PushRecord = {
        ...head,
        baseRev: known?.rev ?? 0,
        blob: encrypt(this.deps.syncKey, JSON.stringify(envelope), syncAad(head))
      }
      records.push(record)
      index.set(`${ch.entityType}\n${id}`, {
        type: ch.entityType,
        key: ch.entityKey,
        changedAt: ch.changedAt,
        record
      })
    }
    return { records, index }
  }

  private ackPush(
    accepted: { type: SyncType; id: string; rev: number }[],
    index: Map<string, { type: SyncType; key: string; changedAt: number; record: PushRecord }>
  ): void {
    const { db } = this.deps
    db.transaction((tx) => {
      for (const a of accepted) {
        const item = index.get(`${a.type}\n${a.id}`)
        if (!item) continue
        const values = {
          rev: a.rev,
          updatedAt: item.record.updatedAt,
          deleted: item.record.deleted
        }
        tx.insert(syncRecords)
          .values({ entityType: item.type, entityKey: item.key, ...values })
          .onConflictDoUpdate({
            target: [syncRecords.entityType, syncRecords.entityKey],
            set: values
          })
          .run()
        // Hanya hapus dari outbox bila tidak diubah lagi selama request berjalan.
        tx.delete(syncChanges)
          .where(
            and(
              eq(syncChanges.entityType, item.type),
              eq(syncChanges.entityKey, item.key),
              eq(syncChanges.changedAt, item.changedAt)
            )
          )
          .run()
      }
    })
  }

  // ── riwayat konflik ──────────────────────────────────────────────────────

  private saveConflict(
    db: Db,
    type: SyncType,
    key: string,
    loser: 'local' | 'remote' | 'rejected',
    data: AnyPayload
  ): void {
    db.insert(syncConflicts)
      .values({
        entityType: type,
        entityKey: key,
        loser,
        payloadEnc: this.deps.vault.encrypt(JSON.stringify(data)),
        createdAt: this.now()
      })
      .run()
  }

  private pruneConflicts(): void {
    this.deps.db
      .delete(syncConflicts)
      .where(lt(syncConflicts.createdAt, this.now() - CONFLICT_RETENTION_MS))
      .run()
  }
}

/** JSON dengan key terurut (untuk perbandingan deterministik). */
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) =>
      a < b ? -1 : a > b ? 1 : 0
    )
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(',')}}`
  }
  return JSON.stringify(value) ?? 'null'
}

/** Aturan last-write-wins per record; hasilnya sama di perangkat mana pun. */
export function remoteWins(
  remote: { updatedAt: number; deleted: boolean },
  remoteData: AnyPayload | null,
  localUpdatedAt: number,
  localData: AnyPayload | null
): boolean {
  if (remote.updatedAt !== localUpdatedAt) return remote.updatedAt > localUpdatedAt
  const localDeleted = localData === null
  if (remote.deleted !== localDeleted) return remote.deleted
  return canonical(remoteData) >= canonical(localData)
}
