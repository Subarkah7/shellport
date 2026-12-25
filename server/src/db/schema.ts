import { sql } from 'drizzle-orm'
import {
  bigint,
  bigserial,
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid
} from 'drizzle-orm/pg-core'
import type { KdfParams, SubscriptionStatus } from '../../../src/shared/account'
import type { SyncType } from '../../../src/shared/sync'

/**
 * Skema server sync (docs/SYNC-PLAN.md › M12). Zero-knowledge: tidak ada kolom yang berisi data
 * pengguna dalam bentuk terbaca — hanya hash (authKey, recoveryAuth, token) dan ciphertext.
 */

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type -- tipe builder Drizzle sangat panjang
const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' })

export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(),
  email: text('email').notNull().unique(),
  emailVerifiedAt: ts('email_verified_at'),
  salt: text('salt').notNull(),
  kdf: jsonb('kdf').$type<KdfParams>().notNull(),
  /** Argon2id(authKey) — authKey mentah tidak pernah disimpan. */
  authHash: text('auth_hash').notNull(),
  wrappedAk: text('wrapped_ak').notNull(),
  wrappedAkRecovery: text('wrapped_ak_recovery').notNull(),
  recoveryAuthHash: text('recovery_auth_hash').notNull(),
  /** Penghitung rev record (monoton per akun). */
  rev: bigint('rev', { mode: 'number' }).notNull().default(0),
  trialUsed: boolean('trial_used').notNull().default(false),
  createdAt: ts('created_at').notNull().defaultNow()
})

export const emailTokens = pgTable('email_tokens', {
  tokenHash: text('token_hash').primaryKey(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  purpose: text('purpose', { enum: ['verify'] }).notNull(),
  expiresAt: ts('expires_at').notNull()
})

export const devices = pgTable(
  'devices',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    platform: text('platform').notNull(),
    createdAt: ts('created_at').notNull().defaultNow(),
    lastSeenAt: ts('last_seen_at'),
    revokedAt: ts('revoked_at')
  },
  (t) => [index('devices_user').on(t.userId)]
)

export const sessions = pgTable(
  'sessions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    deviceId: uuid('device_id')
      .notNull()
      .references(() => devices.id, { onDelete: 'cascade' }),
    accessHash: text('access_hash').notNull().unique(),
    accessExpiresAt: ts('access_expires_at').notNull(),
    refreshHash: text('refresh_hash').notNull().unique(),
    refreshExpiresAt: ts('refresh_expires_at').notNull(),
    /** Refresh token sebelum rotasi; dipakai lagi = indikasi token dicuri → perangkat dicabut. */
    previousRefreshHash: text('previous_refresh_hash'),
    createdAt: ts('created_at').notNull().defaultNow()
  },
  (t) => [index('sessions_device').on(t.deviceId), index('sessions_prev').on(t.previousRefreshHash)]
)

export const records = pgTable(
  'records',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    type: text('type').$type<SyncType>().notNull(),
    id: text('id').notNull(),
    rev: bigint('rev', { mode: 'number' }).notNull(),
    deleted: boolean('deleted').notNull(),
    updatedAt: bigint('updated_at', { mode: 'number' }).notNull(),
    blob: text('blob').notNull(),
    serverUpdatedAt: ts('server_updated_at').notNull().defaultNow()
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.type, t.id] }),
    index('records_user_rev').on(t.userId, t.rev)
  ]
)

/** Paket — diatur admin (M14) tanpa rilis app. null pada kolom batas = tanpa batas. */
export const plans = pgTable('plans', {
  code: text('code').primaryKey(),
  name: text('name').notNull(),
  syncEnabled: boolean('sync_enabled').notNull(),
  maxDevices: integer('max_devices'),
  maxHosts: integer('max_hosts'),
  maxKeys: integer('max_keys'),
  maxSnippets: integer('max_snippets'),
  maxForwards: integer('max_forwards'),
  trialDays: integer('trial_days'),
  priceCents: integer('price_cents').notNull().default(0),
  currency: text('currency').notNull().default('IDR'),
  interval: text('interval', { enum: ['month', 'year'] }),
  features: jsonb('features').$type<Record<string, unknown>>().notNull().default({}),
  active: boolean('active').notNull().default(true)
})

export const subscriptions = pgTable(
  'subscriptions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    planCode: text('plan_code')
      .notNull()
      .references(() => plans.code),
    status: text('status').$type<SubscriptionStatus>().notNull(),
    trialEndsAt: ts('trial_ends_at'),
    currentPeriodEnd: ts('current_period_end'),
    provider: text('provider'),
    providerRef: text('provider_ref'),
    createdAt: ts('created_at').notNull().defaultNow(),
    updatedAt: ts('updated_at').notNull().defaultNow()
  },
  (t) => [index('subscriptions_user').on(t.userId)]
)

export const auditLog = pgTable('audit_log', {
  id: bigserial('id', { mode: 'number' }).primaryKey(),
  userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
  event: text('event').notNull(),
  detail: jsonb('detail')
    .$type<Record<string, unknown>>()
    .notNull()
    .default(sql`'{}'::jsonb`),
  createdAt: ts('created_at').notNull().defaultNow()
})
