import { randomUUID } from 'node:crypto'
import { and, eq, sql } from 'drizzle-orm'
import { z } from 'zod'
import type { SyncType } from '../../shared/sync'
import type { Db } from '../db/client'
import {
  groups,
  hosts,
  knownHosts,
  portForwards,
  snippets,
  sshKeys,
  syncApplying,
  syncRecords,
  type PendingRefs
} from '../db/schema'

/**
 * Konversi baris DB ↔ payload sync per tipe entitas (M11). Payload berisi rahasia dalam bentuk
 * plaintext — hanya pernah ada di dalam blob terenkripsi, tidak pernah di log atau envelope.
 * Field khusus perangkat (last_connected_at, pending_refs, sync_enabled) tidak ikut.
 */

export interface SecretBox {
  encrypt: (plaintext: string) => string
  decrypt: (payload: string) => string
}

const id = z.string().min(1).max(128)
const nullableId = id.nullable()
const tags = z.array(z.string().max(200)).max(200)

export const PayloadSchemas = {
  group: z.object({
    id,
    name: z.string().max(500),
    parentId: nullableId,
    sortOrder: z.number().int(),
    color: z.string().max(50).nullable()
  }),
  key: z.object({
    id,
    label: z.string().max(500),
    type: z.string().max(50),
    publicKey: z.string().max(20_000),
    fingerprint: z.string().max(200),
    privateKey: z.string().max(100_000),
    passphrase: z.string().max(10_000).nullable(),
    createdAt: z.number().int()
  }),
  host: z.object({
    id,
    groupId: nullableId,
    label: z.string().max(500),
    hostname: z.string().max(500),
    port: z.number().int().min(1).max(65535),
    username: z.string().max(500),
    authType: z.enum(['password', 'key', 'agent']),
    password: z.string().max(10_000).nullable(),
    keyId: nullableId,
    jumpHostId: nullableId,
    tags,
    color: z.string().max(50).nullable(),
    createdAt: z.number().int()
  }),
  knownHost: z.object({
    hostname: z.string().max(500),
    port: z.number().int().min(1).max(65535),
    keyType: z.string().max(100),
    fingerprintSha256: z.string().max(200),
    firstSeenAt: z.number().int()
  }),
  forward: z.object({
    id,
    hostId: id,
    label: z.string().max(500),
    type: z.enum(['local', 'remote', 'dynamic']),
    bindAddress: z.string().max(500),
    bindPort: z.number().int().min(0).max(65535),
    destHost: z.string().max(500).nullable(),
    destPort: z.number().int().min(0).max(65535).nullable()
  }),
  snippet: z.object({
    id,
    label: z.string().max(500),
    command: z.string().max(100_000),
    tags,
    createdAt: z.number().int()
  })
} satisfies Record<SyncType, z.ZodType>

export type Payload<T extends SyncType> = z.infer<(typeof PayloadSchemas)[T]>
export type AnyPayload = Payload<SyncType>

export function knownHostKey(hostname: string, port: number, keyType: string): string {
  return `${hostname}:${port}:${keyType}`
}

/** Entitas lokal dalam bentuk payload; null bila tidak ada atau tidak boleh di-sync. */
export function readLocal(
  db: Db,
  box: SecretBox,
  type: SyncType,
  key: string
): { data: AnyPayload; updatedAt: number } | null {
  const dec = (v: string | null): string | null => (v === null ? null : box.decrypt(v))
  switch (type) {
    case 'group': {
      const r = db.select().from(groups).where(eq(groups.id, key)).get()
      if (!r) return null
      const data: Payload<'group'> = {
        id: r.id,
        name: r.name,
        parentId: r.parentId,
        sortOrder: r.sortOrder,
        color: r.color
      }
      return { data, updatedAt: r.updatedAt }
    }
    case 'key': {
      const r = db.select().from(sshKeys).where(eq(sshKeys.id, key)).get()
      if (!r || !r.syncEnabled) return null
      const data: Payload<'key'> = {
        id: r.id,
        label: r.label,
        type: r.type,
        publicKey: r.publicKey,
        fingerprint: r.fingerprint,
        privateKey: box.decrypt(r.privateKeyEnc),
        passphrase: dec(r.passphraseEnc),
        createdAt: r.createdAt
      }
      return { data, updatedAt: r.updatedAt }
    }
    case 'host': {
      const r = db.select().from(hosts).where(eq(hosts.id, key)).get()
      if (!r) return null
      const p: PendingRefs = r.pendingRefs ?? {}
      const data: Payload<'host'> = {
        id: r.id,
        groupId: r.groupId ?? p.groupId ?? null,
        label: r.label,
        hostname: r.hostname,
        port: r.port,
        username: r.username,
        authType: r.authType,
        password: dec(r.passwordEnc),
        keyId: r.keyId ?? p.keyId ?? null,
        jumpHostId: r.jumpHostId ?? p.jumpHostId ?? null,
        tags: r.tags,
        color: r.color,
        createdAt: r.createdAt
      }
      return { data, updatedAt: r.updatedAt }
    }
    case 'knownHost': {
      const r = findKnownHost(db, key)
      if (!r) return null
      const data: Payload<'knownHost'> = {
        hostname: r.hostname,
        port: r.port,
        keyType: r.keyType,
        fingerprintSha256: r.fingerprintSha256,
        firstSeenAt: r.firstSeenAt
      }
      return { data, updatedAt: r.updatedAt }
    }
    case 'forward': {
      const r = db.select().from(portForwards).where(eq(portForwards.id, key)).get()
      if (!r) return null
      const data: Payload<'forward'> = {
        id: r.id,
        hostId: r.hostId,
        label: r.label,
        type: r.type,
        bindAddress: r.bindAddress,
        bindPort: r.bindPort,
        destHost: r.destHost,
        destPort: r.destPort
      }
      return { data, updatedAt: r.updatedAt }
    }
    case 'snippet': {
      const r = db.select().from(snippets).where(eq(snippets.id, key)).get()
      if (!r) return null
      const data: Payload<'snippet'> = {
        id: r.id,
        label: r.label,
        command: r.command,
        tags: r.tags,
        createdAt: r.createdAt
      }
      return { data, updatedAt: r.updatedAt }
    }
  }
}

function findKnownHost(db: Db, key: string): typeof knownHosts.$inferSelect | undefined {
  const m = /^(.*):(\d+):([^:]+)$/.exec(key)
  if (!m) return undefined
  const [, hostname, port, keyType] = m as unknown as [string, string, string, string]
  return db
    .select()
    .from(knownHosts)
    .where(
      and(
        eq(knownHosts.hostname, hostname),
        eq(knownHosts.port, Number(port)),
        eq(knownHosts.keyType, keyType)
      )
    )
    .get()
}

/** Key yang ditandai "jangan sync" di perangkat ini tidak boleh disentuh data dari server. */
export function isLocalOnlyKey(db: Db, key: string): boolean {
  const r = db.select({ s: sshKeys.syncEnabled }).from(sshKeys).where(eq(sshKeys.id, key)).get()
  return r !== undefined && !r.s
}

function neverSynced(db: Db, type: SyncType, key: string): boolean {
  return !db
    .select({ rev: syncRecords.rev })
    .from(syncRecords)
    .where(and(eq(syncRecords.entityType, type), eq(syncRecords.entityKey, key)))
    .get()
}

export type ApplyOutcome =
  | { kind: 'applied'; adoptedLocalKey?: string }
  | { kind: 'skipped' }
  /** Known host lokal punya fingerprint berbeda: tidak pernah ditimpa. */
  | { kind: 'rejected' }

/**
 * Terapkan payload dari server ke DB lokal. Dipanggil di dalam transaksi engine dengan
 * foreign key ditunda dan trigger outbox nonaktif.
 */
export function applyUpsert(
  db: Db,
  box: SecretBox,
  type: SyncType,
  data: AnyPayload,
  updatedAt: number
): ApplyOutcome {
  const enc = (v: string | null): string | null => (v === null ? null : box.encrypt(v))
  switch (type) {
    case 'group': {
      const d = data as Payload<'group'>
      const values = { ...d, updatedAt }
      db.insert(groups).values(values).onConflictDoUpdate({ target: groups.id, set: values }).run()
      return { kind: 'applied' }
    }
    case 'key': {
      const d = data as Payload<'key'>
      if (isLocalOnlyKey(db, d.id)) return { kind: 'skipped' }
      const values = {
        id: d.id,
        label: d.label,
        type: d.type,
        publicKey: d.publicKey,
        fingerprint: d.fingerprint,
        privateKeyEnc: box.encrypt(d.privateKey),
        passphraseEnc: enc(d.passphrase),
        createdAt: d.createdAt,
        updatedAt
      }
      const adopted = adoptKey(db, d)
      db.insert(sshKeys)
        .values({ ...values, syncEnabled: true })
        .onConflictDoUpdate({ target: sshKeys.id, set: values })
        .run()
      if (adopted) {
        db.update(hosts).set({ keyId: d.id }).where(eq(hosts.keyId, adopted)).run()
        db.delete(sshKeys).where(eq(sshKeys.id, adopted)).run()
      }
      return { kind: 'applied', adoptedLocalKey: adopted ?? undefined }
    }
    case 'host': {
      const d = data as Payload<'host'>
      const values = {
        id: d.id,
        groupId: d.groupId,
        label: d.label,
        hostname: d.hostname,
        port: d.port,
        username: d.username,
        authType: d.authType,
        passwordEnc: enc(d.password),
        keyId: d.keyId,
        jumpHostId: d.jumpHostId,
        tags: d.tags,
        color: d.color,
        pendingRefs: null,
        createdAt: d.createdAt,
        updatedAt
      }
      const adopted = adoptHost(db, d)
      db.insert(hosts).values(values).onConflictDoUpdate({ target: hosts.id, set: values }).run()
      if (adopted) {
        db.update(hosts).set({ jumpHostId: d.id }).where(eq(hosts.jumpHostId, adopted)).run()
        db.update(portForwards).set({ hostId: d.id }).where(eq(portForwards.hostId, adopted)).run()
        db.delete(hosts).where(eq(hosts.id, adopted)).run()
      }
      return { kind: 'applied', adoptedLocalKey: adopted ?? undefined }
    }
    case 'knownHost': {
      const d = data as Payload<'knownHost'>
      const local = findKnownHost(db, knownHostKey(d.hostname, d.port, d.keyType))
      if (local) {
        return local.fingerprintSha256 === d.fingerprintSha256
          ? { kind: 'skipped' }
          : { kind: 'rejected' }
      }
      db.insert(knownHosts)
        .values({ id: randomUUID(), ...d, updatedAt })
        .run()
      return { kind: 'applied' }
    }
    case 'forward': {
      const d = data as Payload<'forward'>
      const values = { ...d, updatedAt }
      db.insert(portForwards)
        .values(values)
        .onConflictDoUpdate({ target: portForwards.id, set: values })
        .run()
      return { kind: 'applied' }
    }
    case 'snippet': {
      const d = data as Payload<'snippet'>
      const values = { ...d, updatedAt }
      db.insert(snippets)
        .values(values)
        .onConflictDoUpdate({ target: snippets.id, set: values })
        .run()
      return { kind: 'applied' }
    }
  }
}

/**
 * Key baru dari server yang fingerprint-nya sama dengan key lokal yang belum pernah di-sync
 * (mis. key yang sama di-import di dua perangkat sebelum akun ditautkan) → pakai satu id.
 */
function adoptKey(db: Db, d: Payload<'key'>): string | null {
  if (db.select({ id: sshKeys.id }).from(sshKeys).where(eq(sshKeys.id, d.id)).get()) return null
  const local = db
    .select({ id: sshKeys.id, syncEnabled: sshKeys.syncEnabled })
    .from(sshKeys)
    .where(eq(sshKeys.fingerprint, d.fingerprint))
    .all()
    .find((k) => k.syncEnabled && neverSynced(db, 'key', k.id))
  return local?.id ?? null
}

/** Sama seperti adoptKey, untuk host dengan alamat `user@host:port` yang sama. */
function adoptHost(db: Db, d: Payload<'host'>): string | null {
  if (db.select({ id: hosts.id }).from(hosts).where(eq(hosts.id, d.id)).get()) return null
  const local = db
    .select({ id: hosts.id })
    .from(hosts)
    .where(
      and(
        sql`lower(${hosts.hostname}) = lower(${d.hostname})`,
        eq(hosts.port, d.port),
        eq(hosts.username, d.username)
      )
    )
    .all()
    .find((h) => neverSynced(db, 'host', h.id))
  return local?.id ?? null
}

/** Hapus entitas lokal karena tombstone dari server. */
export function applyDelete(db: Db, type: SyncType, key: string): ApplyOutcome {
  switch (type) {
    case 'group':
      db.delete(groups).where(eq(groups.id, key)).run()
      break
    case 'key':
      if (isLocalOnlyKey(db, key)) return { kind: 'skipped' }
      db.delete(sshKeys).where(eq(sshKeys.id, key)).run()
      break
    case 'host':
      db.delete(hosts).where(eq(hosts.id, key)).run()
      break
    case 'knownHost': {
      // Menghapus kepercayaan aman: paling buruk pengguna diminta konfirmasi fingerprint lagi.
      const r = findKnownHost(db, key)
      if (r) db.delete(knownHosts).where(eq(knownHosts.id, r.id)).run()
      break
    }
    case 'forward':
      db.delete(portForwards).where(eq(portForwards.id, key)).run()
      break
    case 'snippet':
      db.delete(snippets).where(eq(snippets.id, key)).run()
      break
  }
  return { kind: 'applied' }
}

/**
 * Setelah satu batch pull: sambungkan referensi tertunda yang targetnya sudah tiba, dan pindahkan
 * referensi yang targetnya belum pernah tiba ke `pending_refs` (host tetap menyimpan maksudnya).
 * Target yang diketahui sudah dihapus (tombstone) → referensi dikosongkan, sama seperti
 * ON DELETE SET NULL di perangkat yang menghapusnya.
 */
export function reconcileRefs(db: Db): void {
  const refs = {
    keyId: { type: 'key', table: sshKeys },
    jumpHostId: { type: 'host', table: hosts },
    groupId: { type: 'group', table: groups }
  } as const
  const exists = (f: keyof typeof refs, v: string): boolean => {
    const t = refs[f].table
    return !!db.select({ id: t.id }).from(t).where(eq(t.id, v)).get()
  }
  const deleted = (f: keyof typeof refs, v: string): boolean =>
    !!db
      .select({ d: syncRecords.deleted })
      .from(syncRecords)
      .where(and(eq(syncRecords.entityType, refs[f].type), eq(syncRecords.entityKey, v)))
      .get()?.d
  const fields = ['keyId', 'jumpHostId', 'groupId'] as const
  for (const h of db.select().from(hosts).all()) {
    const pending: PendingRefs = { ...(h.pendingRefs ?? {}) }
    const set: Partial<typeof hosts.$inferInsert> = {}
    /** true = isi logis host berubah (referensi ke entitas yang dihapus) → harus dikirim. */
    let logicalChange = false
    for (const f of fields) {
      const current = h[f]
      const wanted = pending[f]
      if (current) {
        delete pending[f]
        if (!exists(f, current)) {
          set[f] = null
          if (deleted(f, current)) logicalChange = true
          else pending[f] = current
        }
      } else if (wanted) {
        if (exists(f, wanted)) {
          set[f] = wanted
          delete pending[f]
        } else if (deleted(f, wanted)) {
          delete pending[f]
          logicalChange = true
        }
      }
    }
    const nextPending = Object.keys(pending).length ? pending : null
    if (Object.keys(set).length || JSON.stringify(nextPending) !== JSON.stringify(h.pendingRefs)) {
      // Memindahkan referensi ke/dari pending_refs tidak mengubah isi logis → jangan dicatat.
      if (!logicalChange)
        db.insert(syncApplying).values({ entityType: 'host', entityKey: h.id }).run()
      db.update(hosts)
        .set({ ...set, pendingRefs: nextPending })
        .where(eq(hosts.id, h.id))
        .run()
      if (!logicalChange) db.delete(syncApplying).run()
    }
  }
  db.run(sql`UPDATE groups SET parent_id = NULL WHERE parent_id IS NOT NULL
    AND parent_id NOT IN (SELECT id FROM groups)`)
  db.run(sql`DELETE FROM port_forwards WHERE host_id NOT IN (SELECT id FROM hosts)`)
}

/** Catat semua entitas yang ada sebagai perubahan (dipakai saat menautkan vault ke akun). */
export function enqueueAll(db: Db, now: number): void {
  const q = (type: SyncType, keyExpr: string, table: string): void => {
    db.run(
      sql.raw(`INSERT INTO sync_changes (entity_type, entity_key, op, changed_at)
        SELECT '${type}', ${keyExpr}, 'upsert', ${Math.floor(now)} FROM ${table} WHERE true
        ON CONFLICT (entity_type, entity_key) DO UPDATE SET op = 'upsert', changed_at = excluded.changed_at`)
    )
  }
  q('group', 'id', 'groups')
  q('key', 'id', 'ssh_keys')
  q('host', 'id', 'hosts')
  q('knownHost', "hostname || ':' || port || ':' || key_type", 'known_hosts')
  q('forward', 'id', 'port_forwards')
  q('snippet', 'id', 'snippets')
}
