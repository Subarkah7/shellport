import { sql } from 'drizzle-orm'
import {
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
  type AnySQLiteColumn
} from 'drizzle-orm/sqlite-core'

/**
 * Skema SQLite Shellport (lihat docs/PLAN.md › Model data dan keamanan).
 * Kolom berakhiran `_enc` berisi ciphertext format `v1:<iv>:<tag>:<cipher>`, tidak pernah plaintext.
 * Timestamp disimpan sebagai epoch milidetik.
 */

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type -- tipe builder Drizzle sangat panjang; biarkan diinfer
const id = () => text('id').primaryKey()
/**
 * `updated_at` untuk tabel yang mendapat kolom ini lewat ALTER TABLE (M11). SQLite menolak default
 * berupa ekspresi saat menambah kolom ke tabel berisi data, jadi default SQL = 0 dan nilai diisi
 * drizzle saat insert; trigger sync juga mengganti 0 dengan waktu sekarang (drizzle/0002_*.sql).
 */
// eslint-disable-next-line @typescript-eslint/explicit-function-return-type -- idem
const updatedAt = () =>
  integer('updated_at')
    .notNull()
    .default(0)
    .$defaultFn(() => Date.now())
// eslint-disable-next-line @typescript-eslint/explicit-function-return-type -- idem
const createdAt = () =>
  integer('created_at')
    .notNull()
    .default(sql`(unixepoch() * 1000)`)

export const groups = sqliteTable('groups', {
  id: id(),
  name: text('name').notNull(),
  parentId: text('parent_id').references((): AnySQLiteColumn => groups.id, { onDelete: 'cascade' }),
  sortOrder: integer('sort_order').notNull().default(0),
  color: text('color'),
  updatedAt: updatedAt()
})

export const sshKeys = sqliteTable('ssh_keys', {
  id: id(),
  label: text('label').notNull(),
  type: text('type').notNull(),
  publicKey: text('public_key').notNull(),
  fingerprint: text('fingerprint').notNull(),
  privateKeyEnc: text('private_key_enc').notNull(),
  passphraseEnc: text('passphrase_enc'),
  /** false = key hanya di perangkat ini, tidak ikut sync (docs/SYNC-PLAN.md › M11). */
  syncEnabled: integer('sync_enabled', { mode: 'boolean' }).notNull().default(true),
  createdAt: createdAt(),
  updatedAt: updatedAt()
})

export const hosts = sqliteTable('hosts', {
  id: id(),
  groupId: text('group_id').references(() => groups.id, { onDelete: 'set null' }),
  label: text('label').notNull(),
  hostname: text('hostname').notNull(),
  port: integer('port').notNull().default(22),
  username: text('username').notNull(),
  authType: text('auth_type', { enum: ['password', 'key', 'agent'] }).notNull(),
  passwordEnc: text('password_enc'),
  keyId: text('key_id').references(() => sshKeys.id, { onDelete: 'set null' }),
  jumpHostId: text('jump_host_id').references((): AnySQLiteColumn => hosts.id, {
    onDelete: 'set null'
  }),
  tags: text('tags', { mode: 'json' }).$type<string[]>().notNull().default([]),
  color: text('color'),
  lastConnectedAt: integer('last_connected_at'),
  /**
   * Referensi dari sync yang targetnya belum ada di perangkat ini (mis. key "lokal saja" di
   * perangkat lain). Dipakai lagi saat target tiba; dikirim apa adanya saat host di-push.
   */
  pendingRefs: text('pending_refs', { mode: 'json' }).$type<PendingRefs>(),
  createdAt: createdAt(),
  updatedAt: integer('updated_at')
    .notNull()
    .default(sql`(unixepoch() * 1000)`)
})

export interface PendingRefs {
  keyId?: string
  jumpHostId?: string
  groupId?: string
}

export const knownHosts = sqliteTable(
  'known_hosts',
  {
    id: id(),
    hostname: text('hostname').notNull(),
    port: integer('port').notNull(),
    keyType: text('key_type').notNull(),
    fingerprintSha256: text('fingerprint_sha256').notNull(),
    firstSeenAt: integer('first_seen_at')
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
    updatedAt: updatedAt()
  },
  (t) => [uniqueIndex('known_hosts_host_port_type').on(t.hostname, t.port, t.keyType)]
)

export const portForwards = sqliteTable('port_forwards', {
  id: id(),
  hostId: text('host_id')
    .notNull()
    .references(() => hosts.id, { onDelete: 'cascade' }),
  label: text('label').notNull(),
  type: text('type', { enum: ['local', 'remote', 'dynamic'] }).notNull(),
  bindAddress: text('bind_address').notNull().default('127.0.0.1'),
  bindPort: integer('bind_port').notNull(),
  destHost: text('dest_host'),
  destPort: integer('dest_port'),
  updatedAt: updatedAt()
})

export const snippets = sqliteTable('snippets', {
  id: id(),
  label: text('label').notNull(),
  command: text('command').notNull(),
  tags: text('tags', { mode: 'json' }).$type<string[]>().notNull().default([]),
  createdAt: createdAt(),
  updatedAt: updatedAt()
})

export const settings = sqliteTable('settings', {
  key: text('key').primaryKey(),
  value: text('value', { mode: 'json' }).$type<unknown>().notNull()
})

/**
 * Satu baris (id = 1). Menyimpan parameter derivasi kunci, bukan kuncinya.
 * v1: kunci data = Argon2id(password, salt).
 * v2: kunci data (DEK) acak, dibungkus oleh Argon2id(password, salt) dan oleh recovery key
 *     (docs/SYNC-PLAN.md › M10). `verifierEnc` dienkripsi dengan DEK.
 */
export const vaultMeta = sqliteTable('vault_meta', {
  id: integer('id').primaryKey(),
  salt: text('salt').notNull(),
  argon2Params: text('argon2_params', { mode: 'json' }).$type<Argon2Params>().notNull(),
  verifierEnc: text('verifier_enc').notNull(),
  version: integer('version').notNull(),
  /** v2: DEK terbungkus kunci dari master password. */
  dekWrappedPw: text('dek_wrapped_pw'),
  /** v2: DEK terbungkus kunci dari recovery key; null = belum ada recovery key. */
  dekWrappedRec: text('dek_wrapped_rec'),
  recoveryCreatedAt: integer('recovery_created_at'),
  /**
   * `local`: DEK dibungkus kunci vault (Argon2id langsung). `account` (M13): DEK = AK akun,
   * `dek_wrapped_pw`/`dek_wrapped_rec` = AK terbungkus dari server (format account-crypto),
   * salt & argon2_params = milik akun → unlock offline dengan password akun.
   */
  mode: text('mode', { enum: ['local', 'account'] })
    .notNull()
    .default('local')
})

export interface Argon2Params {
  memoryCost: number
  timeCost: number
  parallelism: number
}

// ── Sync (M11, docs/SYNC-PLAN.md) — tabel lokal per perangkat, tidak ikut export ────────────

export const SYNC_ENTITY_TYPES = [
  'group',
  'key',
  'host',
  'knownHost',
  'forward',
  'snippet'
] as const
export type SyncEntityType = (typeof SYNC_ENTITY_TYPES)[number]

/**
 * Outbox: perubahan lokal yang belum terkirim. Diisi oleh TRIGGER SQLite (drizzle/0002_*.sql)
 * sehingga semua jalur tulis (repo, import, transfer) tercatat. `entity_key` = id entitas,
 * kecuali known host: `hostname:port:keyType`.
 */
export const syncChanges = sqliteTable(
  'sync_changes',
  {
    entityType: text('entity_type').$type<SyncEntityType>().notNull(),
    entityKey: text('entity_key').notNull(),
    op: text('op', { enum: ['upsert', 'delete'] }).notNull(),
    changedAt: integer('changed_at').notNull()
  },
  (t) => [primaryKey({ columns: [t.entityType, t.entityKey] })]
)

/** Versi record di server yang terakhir diketahui perangkat ini (untuk baseRev). */
export const syncRecords = sqliteTable(
  'sync_records',
  {
    entityType: text('entity_type').$type<SyncEntityType>().notNull(),
    entityKey: text('entity_key').notNull(),
    rev: integer('rev').notNull(),
    updatedAt: integer('updated_at').notNull(),
    deleted: integer('deleted', { mode: 'boolean' }).notNull()
  },
  (t) => [primaryKey({ columns: [t.entityType, t.entityKey] })]
)

/** Satu baris (id = 1): cursor pull terakhir. */
export const syncState = sqliteTable('sync_state', {
  id: integer('id').primaryKey(),
  cursor: integer('cursor').notNull().default(0),
  lastSyncAt: integer('last_sync_at')
})

/** Versi yang kalah saat konflik (dienkripsi kunci vault lokal), disimpan 30 hari. */
export const syncConflicts = sqliteTable('sync_conflicts', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  entityType: text('entity_type').$type<SyncEntityType>().notNull(),
  entityKey: text('entity_key').notNull(),
  /** Versi mana yang kalah. `rejected` = known host dengan fingerprint berbeda (tidak diterapkan). */
  loser: text('loser', { enum: ['local', 'remote', 'rejected'] }).notNull(),
  payloadEnc: text('payload_enc').notNull(),
  createdAt: integer('created_at').notNull()
})

/**
 * Record yang sedang diterapkan engine dari server: trigger outbox tidak mencatat entitas ini.
 * Efek turunannya (cascade, SET NULL) tetap tercatat dan dikirim, agar isi server = isi lokal.
 */
export const syncApplying = sqliteTable(
  'sync_applying',
  {
    entityType: text('entity_type').$type<SyncEntityType>().notNull(),
    entityKey: text('entity_key').notNull()
  },
  (t) => [primaryKey({ columns: [t.entityType, t.entityKey] })]
)
