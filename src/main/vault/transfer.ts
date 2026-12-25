/**
 * Export/import vault terenkripsi (lihat docs/vault-export-format.md).
 *
 * File: header JSON plaintext (format, versi, parameter KDF) + payload AES-256-GCM.
 * Kunci file diturunkan dari password export dengan Argon2id + salt baru — terpisah dari kunci
 * vault perangkat (tiap perangkat punya salt sendiri). Rahasia di payload adalah plaintext yang
 * HANYA ada di dalam ciphertext; tidak pernah ditulis ke disk tanpa enkripsi.
 */
import { and, eq } from 'drizzle-orm'
import { z } from 'zod'
import {
  EXPORT_FORMAT,
  EXPORT_VERSION,
  type EntityCounts,
  type VaultImportPreview
} from '../../shared/vault-transfer'
import { TerminalSettingsSchema } from '../../shared/settings'
import type { Db } from '../db/client'
import { readAppSettings, updateAppSettings } from '../db/app-settings'
import {
  groups,
  hosts,
  knownHosts,
  portForwards,
  snippets,
  sshKeys,
  type Argon2Params
} from '../db/schema'
import { DEFAULT_ARGON2_PARAMS, decrypt, deriveKey, encrypt, generateSalt } from './crypto'

export interface SecretCipher {
  encrypt: (plaintext: string) => string
  decrypt: (payload: string) => string
}

export class TransferError extends Error {}

// ── Skema payload (didekripsi) — divalidasi ketat saat import ─────────────────

const id = z.string().uuid()
const ts = z.number().int().nonnegative()
const PayloadSchema = z.object({
  schema: z.literal(1),
  exportedAt: ts,
  app: z.object({ version: z.string().max(50) }),
  data: z.object({
    groups: z.array(
      z.object({
        id,
        name: z.string().max(200),
        parentId: id.nullable(),
        sortOrder: z.number().int(),
        color: z.string().max(20).nullable()
      })
    ),
    keys: z.array(
      z.object({
        id,
        label: z.string().max(200),
        type: z.string().max(50),
        publicKey: z.string().max(20_000),
        fingerprint: z.string().max(200),
        privateKey: z.string().max(64 * 1024),
        passphrase: z.string().max(1024).nullable(),
        /** false = key "lokal saja" (tidak ikut sync akun). Tidak ada di file lama → true. */
        syncEnabled: z.boolean().default(true),
        createdAt: ts
      })
    ),
    hosts: z.array(
      z.object({
        id,
        groupId: id.nullable(),
        label: z.string().max(200),
        hostname: z.string().max(255),
        port: z.number().int().min(1).max(65535),
        username: z.string().max(200),
        authType: z.enum(['password', 'key', 'agent']),
        password: z.string().max(4096).nullable(),
        keyId: id.nullable(),
        jumpHostId: id.nullable(),
        tags: z.array(z.string().max(64)).max(50),
        color: z.string().max(20).nullable(),
        lastConnectedAt: ts.nullable(),
        createdAt: ts,
        updatedAt: ts
      })
    ),
    knownHosts: z.array(
      z.object({
        id,
        hostname: z.string().max(255),
        port: z.number().int(),
        keyType: z.string().max(100),
        fingerprintSha256: z.string().max(200),
        firstSeenAt: ts
      })
    ),
    forwards: z.array(
      z.object({
        id,
        hostId: id,
        label: z.string().max(200),
        type: z.enum(['local', 'remote', 'dynamic']),
        bindAddress: z.string().max(255),
        bindPort: z.number().int().min(1).max(65535),
        destHost: z.string().max(255).nullable(),
        destPort: z.number().int().min(1).max(65535).nullable()
      })
    ),
    snippets: z.array(
      z.object({
        id,
        label: z.string().max(200),
        command: z.string().max(10_000),
        tags: z.array(z.string().max(64)).max(50),
        createdAt: ts
      })
    ),
    settings: z
      .object({
        terminal: TerminalSettingsSchema.partial(),
        autoLockMinutes: z.number().int().min(0).max(1440)
      })
      .nullable()
  })
})
export type ExportPayload = z.infer<typeof PayloadSchema>

const HeaderSchema = z.object({
  format: z.literal(EXPORT_FORMAT),
  version: z.number().int(),
  kdf: z.object({
    name: z.literal('argon2id'),
    salt: z.string().max(100),
    memoryCost: z
      .number()
      .int()
      .min(8)
      .max(1024 * 1024),
    timeCost: z.number().int().min(1).max(20),
    parallelism: z.number().int().min(1).max(16)
  }),
  cipher: z.literal('aes-256-gcm'),
  payload: z.string()
})

// ── Export ─────────────────────────────────────────────────────────────────────

/** Kumpulkan seluruh isi vault (rahasia didekripsi dengan kunci vault perangkat ini). */
export function collectPayload(
  db: Db,
  vault: SecretCipher,
  appVersion: string,
  includeSettings: boolean
): ExportPayload {
  const dec = (v: string | null): string | null => (v === null ? null : vault.decrypt(v))
  return {
    schema: 1,
    exportedAt: Date.now(),
    app: { version: appVersion },
    data: {
      groups: db.select().from(groups).all(),
      keys: db
        .select()
        .from(sshKeys)
        .all()
        .map(({ privateKeyEnc, passphraseEnc, ...k }) => ({
          ...k,
          privateKey: vault.decrypt(privateKeyEnc),
          passphrase: dec(passphraseEnc)
        })),
      hosts: db
        .select()
        .from(hosts)
        .all()
        // pending_refs = status sync khusus perangkat ini, tidak ikut export.
        // eslint-disable-next-line @typescript-eslint/no-unused-vars -- membuang field dari objek
        .map(({ passwordEnc, pendingRefs: _pending, ...h }) => ({
          ...h,
          password: dec(passwordEnc)
        })),
      knownHosts: db.select().from(knownHosts).all(),
      forwards: db.select().from(portForwards).all(),
      snippets: db.select().from(snippets).all(),
      settings: includeSettings ? readAppSettings(db) : null
    }
  }
}

export async function encryptExport(
  payload: ExportPayload,
  password: string,
  params: Argon2Params = DEFAULT_ARGON2_PARAMS
): Promise<string> {
  const salt = generateSalt()
  const key = await deriveKey(password, salt, params)
  try {
    const header: z.infer<typeof HeaderSchema> = {
      format: EXPORT_FORMAT,
      version: EXPORT_VERSION,
      kdf: { name: 'argon2id', salt: salt.toString('base64'), ...params },
      cipher: 'aes-256-gcm',
      payload: encrypt(key, JSON.stringify(payload))
    }
    return JSON.stringify(header, null, 1) + '\n'
  } finally {
    key.fill(0)
  }
}

// ── Import ─────────────────────────────────────────────────────────────────────

export async function decryptExport(text: string, password: string): Promise<ExportPayload> {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    throw new TransferError('Bukan file export Shellport')
  }
  const header = HeaderSchema.safeParse(raw)
  if (!header.success) {
    const fmt = (raw as { format?: unknown })?.format
    throw new TransferError(
      fmt === EXPORT_FORMAT ? 'File export rusak' : 'Bukan file export Shellport'
    )
  }
  if (header.data.version > EXPORT_VERSION) {
    throw new TransferError(
      'File dibuat oleh versi Shellport yang lebih baru — perbarui aplikasi dulu'
    )
  }
  const { salt, memoryCost, timeCost, parallelism } = header.data.kdf
  const key = await deriveKey(password, Buffer.from(salt, 'base64'), {
    memoryCost,
    timeCost,
    parallelism
  })
  let json: string
  try {
    json = decrypt(key, header.data.payload)
  } catch {
    throw new TransferError('Password salah atau file rusak')
  } finally {
    key.fill(0)
  }
  const payload = PayloadSchema.safeParse(JSON.parse(json))
  if (!payload.success) throw new TransferError('Isi file tidak valid')
  return payload.data
}

type Counts = VaultImportPreview['counts']
const zero = (): EntityCounts => ({ added: 0, updated: 0, skipped: 0 })

export interface ImportPlan {
  counts: Counts
  notes: string[]
  /** id key di file → id key lokal (key sama, fingerprint sama). */
  keyIdMap: Map<string, string>
  /** id host di file → id host lokal (alamat sama: user@hostname:port, id berbeda). */
  hostIdMap: Map<string, string>
}

/** Hitung dampak import tanpa mengubah apa pun. */
export function planImport(db: Db, payload: ExportPayload): ImportPlan {
  const counts: Counts = {
    groups: zero(),
    keys: zero(),
    hosts: zero(),
    knownHosts: zero(),
    forwards: zero(),
    snippets: zero()
  }
  const notes: string[] = []
  const has = (
    table: typeof groups | typeof hosts | typeof portForwards | typeof snippets,
    rowId: string
  ): boolean => !!db.select({ id: table.id }).from(table).where(eq(table.id, rowId)).get()
  const tally = (c: EntityCounts, exists: boolean): void => void (exists ? c.updated++ : c.added++)

  const d = payload.data
  d.groups.forEach((g) => tally(counts.groups, has(groups, g.id)))

  // Host dibuat manual di dua perangkat = alamat sama, id beda → pakai yang lokal, jangan duplikat.
  const addr = (u: string, h: string, p: number): string => `${u}@${h}:${p}`.toLowerCase()
  const localByAddr = new Map(
    db
      .select({
        id: hosts.id,
        label: hosts.label,
        username: hosts.username,
        hostname: hosts.hostname,
        port: hosts.port
      })
      .from(hosts)
      .all()
      .map((h) => [addr(h.username, h.hostname, h.port), h])
  )
  const hostIdMap = new Map<string, string>()
  for (const h of d.hosts) {
    if (has(hosts, h.id)) {
      counts.hosts.updated++
      continue
    }
    const local = localByAddr.get(addr(h.username, h.hostname, h.port))
    if (local) {
      counts.hosts.skipped++
      hostIdMap.set(h.id, local.id)
      notes.push(`Host "${h.label}" sudah ada sebagai "${local.label}" — dipakai yang lokal`)
    } else {
      counts.hosts.added++
    }
  }
  d.forwards.forEach((f) => tally(counts.forwards, has(portForwards, f.id)))
  d.snippets.forEach((s) => tally(counts.snippets, has(snippets, s.id)))

  const keyIdMap = new Map<string, string>()
  for (const k of d.keys) {
    const byId = db.select({ id: sshKeys.id }).from(sshKeys).where(eq(sshKeys.id, k.id)).get()
    const byFp = db
      .select({ id: sshKeys.id, label: sshKeys.label })
      .from(sshKeys)
      .where(eq(sshKeys.fingerprint, k.fingerprint))
      .get()
    if (byId) counts.keys.updated++
    else if (byFp) {
      counts.keys.skipped++
      keyIdMap.set(k.id, byFp.id)
      notes.push(`Key "${k.label}" sudah ada sebagai "${byFp.label}" — dipakai yang lokal`)
    } else counts.keys.added++
  }

  for (const kh of d.knownHosts) {
    const local = db
      .select()
      .from(knownHosts)
      .where(
        and(
          eq(knownHosts.hostname, kh.hostname),
          eq(knownHosts.port, kh.port),
          eq(knownHosts.keyType, kh.keyType)
        )
      )
      .get()
    if (!local) counts.knownHosts.added++
    else if (local.fingerprintSha256 === kh.fingerprintSha256) counts.knownHosts.skipped++
    else {
      // Keamanan: host key tepercaya lokal tidak pernah ditimpa oleh file.
      counts.knownHosts.skipped++
      notes.push(
        `Host key ${kh.hostname}:${kh.port} berbeda dengan yang tepercaya di perangkat ini — yang lokal dipertahankan`
      )
    }
  }
  return { counts, notes, keyIdMap, hostIdMap }
}

/** Terapkan import dalam SATU transaksi: gagal di tengah = tidak ada yang berubah. */
export function applyImport(
  db: Db,
  vault: SecretCipher,
  payload: ExportPayload,
  applySettings: boolean
): ImportPlan {
  const plan = planImport(db, payload)
  const d = payload.data
  const enc = (v: string | null): string | null => (v === null ? null : vault.encrypt(v))
  const keyId = (v: string | null): string | null =>
    v === null ? null : (plan.keyIdMap.get(v) ?? v)
  const hostId = (v: string): string => plan.hostIdMap.get(v) ?? v

  db.transaction((tx) => {
    // Urutan mengikuti foreign key: grup → key → host → (jump) → tunnel.
    // Grup: parent belakangan agar referensi tidak gagal.
    for (const g of d.groups) {
      const values = { name: g.name, sortOrder: g.sortOrder, color: g.color, parentId: null }
      tx.insert(groups)
        .values({ id: g.id, ...values })
        .onConflictDoUpdate({ target: groups.id, set: values })
        .run()
    }
    for (const g of d.groups) {
      if (g.parentId)
        tx.update(groups).set({ parentId: g.parentId }).where(eq(groups.id, g.id)).run()
    }

    for (const k of d.keys) {
      if (plan.keyIdMap.has(k.id)) continue
      const values = {
        label: k.label,
        type: k.type,
        publicKey: k.publicKey,
        fingerprint: k.fingerprint,
        privateKeyEnc: vault.encrypt(k.privateKey),
        passphraseEnc: enc(k.passphrase),
        syncEnabled: k.syncEnabled,
        createdAt: k.createdAt
      }
      tx.insert(sshKeys)
        .values({ id: k.id, ...values })
        .onConflictDoUpdate({ target: sshKeys.id, set: values })
        .run()
    }

    // Host tanpa jump dulu, lalu jump di-set setelah semua host ada.
    for (const h of d.hosts) {
      if (plan.hostIdMap.has(h.id)) continue
      const values = {
        groupId: h.groupId,
        label: h.label,
        hostname: h.hostname,
        port: h.port,
        username: h.username,
        authType: h.authType,
        passwordEnc: enc(h.password),
        keyId: keyId(h.keyId),
        jumpHostId: null,
        tags: h.tags,
        color: h.color,
        lastConnectedAt: h.lastConnectedAt,
        createdAt: h.createdAt,
        updatedAt: h.updatedAt
      }
      tx.insert(hosts)
        .values({ id: h.id, ...values })
        .onConflictDoUpdate({ target: hosts.id, set: values })
        .run()
    }
    for (const h of d.hosts) {
      if (h.jumpHostId)
        tx.update(hosts).set({ jumpHostId: h.jumpHostId }).where(eq(hosts.id, h.id)).run()
    }

    for (const kh of d.knownHosts) {
      tx.insert(knownHosts).values(kh).onConflictDoNothing().run()
    }
    for (const f of d.forwards) {
      const { id: fid, ...rest } = f
      const values = { ...rest, hostId: hostId(rest.hostId) }
      tx.insert(portForwards)
        .values({ id: fid, ...values })
        .onConflictDoUpdate({ target: portForwards.id, set: values })
        .run()
    }
    for (const s of d.snippets) {
      const { id: sid, ...values } = s
      tx.insert(snippets)
        .values({ id: sid, ...values })
        .onConflictDoUpdate({ target: snippets.id, set: values })
        .run()
    }
  })

  if (applySettings && d.settings) {
    updateAppSettings(db, {
      terminal: d.settings.terminal,
      autoLockMinutes: d.settings.autoLockMinutes
    })
  }
  return plan
}
