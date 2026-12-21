import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import type { DbHandle } from '../../src/main/db/client'
import { HostValidationError, HostsRepo } from '../../src/main/db/hosts-repo'
import { hosts, sshKeys } from '../../src/main/db/schema'
import { HostInputSchema, type HostInput } from '../../src/shared/hosts'
import { memoryDb } from '../helpers/db'

const cipher = { encrypt: (s: string): string => `enc(${s})` }

function input(overrides: Partial<HostInput> = {}): ReturnType<typeof HostInputSchema.parse> {
  return HostInputSchema.parse({
    label: 'web-1',
    hostname: '10.0.0.1',
    username: 'root',
    authType: 'password',
    ...overrides
  })
}

describe('HostsRepo', () => {
  let h: DbHandle
  let repo: HostsRepo

  beforeEach(() => {
    h = memoryDb()
    repo = new HostsRepo(h.db, cipher)
  })
  afterEach(() => h.close())

  const rawRow = (id: string): typeof hosts.$inferSelect | undefined =>
    h.db.select().from(hosts).where(eq(hosts.id, id)).get()

  it('creates a host with defaults and encrypts the password', () => {
    const host = repo.upsertHost(input({ password: 's3cret', tags: ['Prod', 'prod', 'web'] }))
    expect(host).toMatchObject({
      label: 'web-1',
      port: 22,
      hasPassword: true,
      tags: ['prod', 'web']
    })
    expect(host).not.toHaveProperty('passwordEnc')
    expect(rawRow(host.id)?.passwordEnc).toBe('enc(s3cret)')
  })

  it('keeps the password when editing without a new one, clears it with ""', () => {
    const host = repo.upsertHost(input({ password: 'old' }))
    repo.upsertHost(input({ id: host.id, label: 'renamed' }))
    expect(rawRow(host.id)).toMatchObject({ label: 'renamed', passwordEnc: 'enc(old)' })
    repo.upsertHost(input({ id: host.id, password: '' }))
    expect(rawRow(host.id)?.passwordEnc).toBeNull()
  })

  it('drops the stored password when switching away from password auth', () => {
    const host = repo.upsertHost(input({ password: 'old' }))
    repo.upsertHost(input({ id: host.id, authType: 'agent' }))
    expect(rawRow(host.id)?.passwordEnc).toBeNull()
  })

  it('requires an existing key for key auth', () => {
    expect(() => repo.upsertHost(input({ authType: 'key' }))).toThrow(HostValidationError)
    expect(() => repo.upsertHost(input({ authType: 'key', keyId: randomUUID() }))).toThrow(
      'SSH key tidak ditemukan'
    )
    const keyId = randomUUID()
    h.db
      .insert(sshKeys)
      .values({
        id: keyId,
        label: 'k',
        type: 'ed25519',
        publicKey: 'pk',
        fingerprint: 'fp',
        privateKeyEnc: 'x'
      })
      .run()
    expect(repo.upsertHost(input({ authType: 'key', keyId })).keyId).toBe(keyId)
    expect(repo.listKeySummaries()).toEqual([
      { id: keyId, label: 'k', type: 'ed25519', fingerprint: 'fp' }
    ])
  })

  it('limits jump hosts to one level', () => {
    const bastion = repo.upsertHost(input({ label: 'bastion' }))
    const app = repo.upsertHost(input({ label: 'app', jumpHostId: bastion.id }))
    expect(app.jumpHostId).toBe(bastion.id)
    // app memakai jump host → tidak boleh jadi jump host
    expect(() => repo.upsertHost(input({ label: 'db', jumpHostId: app.id }))).toThrow(
      'maks. 1 level'
    )
    // bastion dipakai sebagai jump host → tidak boleh memakai jump host
    const other = repo.upsertHost(input({ label: 'other' }))
    expect(() => repo.upsertHost(input({ id: bastion.id, jumpHostId: other.id }))).toThrow(
      'dipakai sebagai jump host'
    )
  })

  it('rejects a host being its own jump host at the schema level', () => {
    const id = randomUUID()
    expect(HostInputSchema.safeParse({ ...input(), id, jumpHostId: id }).success).toBe(false)
  })

  it('duplicates a host including its encrypted password', () => {
    const host = repo.upsertHost(input({ password: 'pw', tags: ['a'] }))
    const copy = repo.duplicateHost(host.id)
    expect(copy.id).not.toBe(host.id)
    expect(copy).toMatchObject({ label: 'web-1 (copy)', tags: ['a'], hasPassword: true })
    expect(rawRow(copy.id)?.passwordEnc).toBe('enc(pw)')
  })

  it('creates, renames, counts, and deletes groups; hosts fall back to Ungrouped', () => {
    const g = repo.createGroup('Production', null)
    const g2 = repo.createGroup('Staging', null)
    expect(g2.sortOrder).toBe(g.sortOrder + 1)
    const host = repo.upsertHost(input({ groupId: g.id }))
    repo.renameGroup(g.id, 'Prod')
    expect(repo.listGroups().find((x) => x.id === g.id)).toMatchObject({
      name: 'Prod',
      hostCount: 1
    })

    repo.moveHost(host.id, g2.id)
    expect(repo.getHost(host.id)?.groupId).toBe(g2.id)

    repo.deleteGroup(g2.id)
    expect(repo.getHost(host.id)?.groupId).toBeNull()
    expect(repo.listGroups().map((x) => x.name)).toEqual(['Prod'])
  })

  it('rejects moving to an unknown group', () => {
    const host = repo.upsertHost(input())
    expect(() => repo.moveHost(host.id, randomUUID())).toThrow('Grup tidak ditemukan')
  })

  it('deleting a jump host detaches dependents', () => {
    const bastion = repo.upsertHost(input({ label: 'bastion' }))
    const app = repo.upsertHost(input({ label: 'app', jumpHostId: bastion.id }))
    repo.deleteHost(bastion.id)
    expect(repo.getHost(app.id)?.jumpHostId).toBeNull()
  })

  it('lists hosts in natural, case-insensitive label order', () => {
    for (const label of ['beta', 'srv-10', 'Alpha', 'srv-2', 'gamma'])
      repo.upsertHost(input({ label }))
    expect(repo.listHosts().map((x) => x.label)).toEqual([
      'Alpha',
      'beta',
      'gamma',
      'srv-2',
      'srv-10'
    ])
  })
})
