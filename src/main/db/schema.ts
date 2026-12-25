import { sql } from 'drizzle-orm'
import {
  integer,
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
  color: text('color')
})

export const sshKeys = sqliteTable('ssh_keys', {
  id: id(),
  label: text('label').notNull(),
  type: text('type').notNull(),
  publicKey: text('public_key').notNull(),
  fingerprint: text('fingerprint').notNull(),
  privateKeyEnc: text('private_key_enc').notNull(),
  passphraseEnc: text('passphrase_enc'),
  createdAt: createdAt()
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
  createdAt: createdAt(),
  updatedAt: integer('updated_at')
    .notNull()
    .default(sql`(unixepoch() * 1000)`)
})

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
      .default(sql`(unixepoch() * 1000)`)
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
  destPort: integer('dest_port')
})

export const snippets = sqliteTable('snippets', {
  id: id(),
  label: text('label').notNull(),
  command: text('command').notNull(),
  tags: text('tags', { mode: 'json' }).$type<string[]>().notNull().default([]),
  createdAt: createdAt()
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
  recoveryCreatedAt: integer('recovery_created_at')
})

export interface Argon2Params {
  memoryCost: number
  timeCost: number
  parallelism: number
}
