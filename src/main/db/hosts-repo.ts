import { randomUUID } from 'node:crypto'
import { asc, eq, sql } from 'drizzle-orm'
import type { z } from 'zod'
import type { GroupSummary, HostInputSchema, HostSummary, KeySummary } from '../../shared/hosts'
import type { Db } from './client'
import { groups, hosts, sshKeys } from './schema'

type HostRow = typeof hosts.$inferSelect
type ParsedHostInput = z.output<typeof HostInputSchema>

/** Enkripsi rahasia disuntikkan (Vault) agar repo tidak bergantung pada status vault. */
export interface SecretCipher {
  encrypt: (plaintext: string) => string
}

export class HostValidationError extends Error {}

/** Urutan natural tanpa membedakan huruf besar/kecil: srv-2 sebelum srv-10. */
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
const naturalCompare = (a: string, b: string): number => collator.compare(a, b)

function toSummary(row: HostRow): HostSummary {
  return {
    id: row.id,
    groupId: row.groupId,
    label: row.label,
    hostname: row.hostname,
    port: row.port,
    username: row.username,
    authType: row.authType,
    hasPassword: row.passwordEnc !== null,
    keyId: row.keyId,
    jumpHostId: row.jumpHostId,
    tags: row.tags,
    color: row.color,
    lastConnectedAt: row.lastConnectedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt
  }
}

export class HostsRepo {
  constructor(
    private readonly db: Db,
    private readonly cipher: SecretCipher
  ) {}

  // ── Hosts ────────────────────────────────────────────────────────────────

  listHosts(): HostSummary[] {
    return this.db
      .select()
      .from(hosts)
      .all()
      .map(toSummary)
      .sort((a, b) => naturalCompare(a.label, b.label))
  }

  getHost(id: string): HostSummary | undefined {
    const row = this.db.select().from(hosts).where(eq(hosts.id, id)).get()
    return row ? toSummary(row) : undefined
  }

  upsertHost(input: ParsedHostInput): HostSummary {
    const existing = input.id
      ? this.db.select().from(hosts).where(eq(hosts.id, input.id)).get()
      : undefined
    if (input.id && !existing) throw new HostValidationError('Host tidak ditemukan')

    this.validateRefs(input)

    let passwordEnc: string | null = existing?.passwordEnc ?? null
    if (input.authType !== 'password') passwordEnc = null
    else if (input.password !== undefined) {
      passwordEnc = input.password === '' ? null : this.cipher.encrypt(input.password)
    }

    const values = {
      label: input.label,
      hostname: input.hostname,
      port: input.port,
      username: input.username,
      authType: input.authType,
      passwordEnc,
      keyId: input.authType === 'key' ? input.keyId : null,
      jumpHostId: input.jumpHostId,
      groupId: input.groupId,
      tags: input.tags,
      color: input.color,
      updatedAt: Date.now()
    }

    const id = existing?.id ?? randomUUID()
    if (existing) {
      this.db.update(hosts).set(values).where(eq(hosts.id, id)).run()
    } else {
      this.db
        .insert(hosts)
        .values({ id, ...values, createdAt: Date.now() })
        .run()
    }
    return this.getHost(id) as HostSummary
  }

  /** Salin host (termasuk password terenkripsi) dengan label "<label> (copy)". */
  duplicateHost(id: string): HostSummary {
    const row = this.db.select().from(hosts).where(eq(hosts.id, id)).get()
    if (!row) throw new HostValidationError('Host tidak ditemukan')
    const now = Date.now()
    const copyId = randomUUID()
    this.db
      .insert(hosts)
      .values({
        ...row,
        id: copyId,
        label: `${row.label} (copy)`.slice(0, 100),
        lastConnectedAt: null,
        createdAt: now,
        updatedAt: now
      })
      .run()
    return this.getHost(copyId) as HostSummary
  }

  touchConnected(id: string): void {
    this.db.update(hosts).set({ lastConnectedAt: Date.now() }).where(eq(hosts.id, id)).run()
  }

  deleteHost(id: string): void {
    this.db.delete(hosts).where(eq(hosts.id, id)).run()
  }

  moveHost(id: string, groupId: string | null): void {
    if (groupId && !this.groupExists(groupId)) throw new HostValidationError('Grup tidak ditemukan')
    this.db.update(hosts).set({ groupId, updatedAt: Date.now() }).where(eq(hosts.id, id)).run()
  }

  // ── Groups ───────────────────────────────────────────────────────────────

  listGroups(): GroupSummary[] {
    const counts = new Map(
      this.db
        .select({ groupId: hosts.groupId, n: sql<number>`count(*)` })
        .from(hosts)
        .groupBy(hosts.groupId)
        .all()
        .map((r) => [r.groupId, r.n])
    )
    return this.db
      .select()
      .from(groups)
      .orderBy(asc(groups.sortOrder), asc(sql`lower(${groups.name})`))
      .all()
      .map((g) => ({
        id: g.id,
        name: g.name,
        sortOrder: g.sortOrder,
        color: g.color,
        hostCount: counts.get(g.id) ?? 0
      }))
  }

  createGroup(name: string, color: string | null): GroupSummary {
    const id = randomUUID()
    const max = this.db
      .select({ m: sql<number | null>`max(${groups.sortOrder})` })
      .from(groups)
      .get()
    this.db
      .insert(groups)
      .values({ id, name, color, sortOrder: (max?.m ?? -1) + 1 })
      .run()
    return { id, name, color, sortOrder: (max?.m ?? -1) + 1, hostCount: 0 }
  }

  renameGroup(id: string, name: string): void {
    this.db.update(groups).set({ name }).where(eq(groups.id, id)).run()
  }

  /** Host di dalam grup otomatis pindah ke Ungrouped (FK ON DELETE SET NULL). */
  deleteGroup(id: string): void {
    this.db.delete(groups).where(eq(groups.id, id)).run()
  }

  // ── Keys (metadata saja) ─────────────────────────────────────────────────

  listKeySummaries(): KeySummary[] {
    return this.db
      .select({
        id: sshKeys.id,
        label: sshKeys.label,
        type: sshKeys.type,
        fingerprint: sshKeys.fingerprint
      })
      .from(sshKeys)
      .orderBy(asc(sshKeys.label))
      .all()
  }

  // ── Validasi referensi ───────────────────────────────────────────────────

  private validateRefs(input: ParsedHostInput): void {
    if (input.groupId && !this.groupExists(input.groupId)) {
      throw new HostValidationError('Grup tidak ditemukan')
    }
    if (input.authType === 'key') {
      if (!input.keyId) throw new HostValidationError('Pilih SSH key untuk auth "key"')
      const key = this.db
        .select({ id: sshKeys.id })
        .from(sshKeys)
        .where(eq(sshKeys.id, input.keyId))
        .get()
      if (!key) throw new HostValidationError('SSH key tidak ditemukan')
    }
    if (input.jumpHostId) {
      const jump = this.db.select().from(hosts).where(eq(hosts.id, input.jumpHostId)).get()
      if (!jump) throw new HostValidationError('Jump host tidak ditemukan')
      // MVP: jump host hanya 1 level.
      if (jump.jumpHostId) {
        throw new HostValidationError(
          'Jump host tidak boleh memakai jump host lain (maks. 1 level)'
        )
      }
      if (input.id) {
        const dependents = this.db
          .select({ id: hosts.id })
          .from(hosts)
          .where(eq(hosts.jumpHostId, input.id))
          .all()
        if (dependents.length > 0) {
          throw new HostValidationError(
            'Host ini dipakai sebagai jump host oleh host lain, jadi tidak boleh memakai jump host'
          )
        }
      }
    }
  }

  private groupExists(id: string): boolean {
    return !!this.db.select({ id: groups.id }).from(groups).where(eq(groups.id, id)).get()
  }
}
