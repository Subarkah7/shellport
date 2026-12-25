import { readFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { eq, sql } from 'drizzle-orm'
import { groups, hosts, knownHosts, snippets, sshKeys, syncChanges } from '../../src/main/db/schema'
import { applyImport, collectPayload } from '../../src/main/vault/transfer'
import { ForwardInputSchema } from '../../src/shared/forwards'
import { HostInputSchema, type HostInput } from '../../src/shared/hosts'
import { SnippetInputSchema } from '../../src/shared/snippets'
import { FakeSyncServer, makeDevice, type Device } from '../helpers/sync'

const KEY_TEXT = readFileSync(resolve(__dirname, '../fixtures/ssh/test_ed25519'), 'utf8')

function hostInput(o: Partial<HostInput> = {}): ReturnType<typeof HostInputSchema.parse> {
  return HostInputSchema.parse({
    label: 'web',
    hostname: '10.0.0.1',
    username: 'root',
    authType: 'password',
    password: 'rahasia',
    ...o
  })
}

/** Isi outbox sebagai daftar `type:key:op`, lalu kosongkan. */
function drain(d: Device): string[] {
  const rows = d.h.db.select().from(syncChanges).all()
  d.h.db.delete(syncChanges).run()
  return rows.map((r) => `${r.entityType}:${r.entityKey}:${r.op}`).sort()
}

describe('outbox sync (trigger) per repository', () => {
  let d: Device

  beforeEach(() => {
    d = makeDevice(new FakeSyncServer(), randomBytes(32))
  })
  afterEach(() => d.h.close())

  it('HostsRepo: buat, ubah, pindah, duplikat, hapus', () => {
    const h1 = d.hosts.upsertHost(hostInput())
    expect(drain(d)).toEqual([`host:${h1.id}:upsert`])
    d.hosts.upsertHost(hostInput({ id: h1.id, label: 'web-2' }))
    expect(drain(d)).toEqual([`host:${h1.id}:upsert`])
    const g = d.hosts.createGroup('prod', null)
    drain(d)
    d.hosts.moveHost(h1.id, g.id)
    expect(drain(d)).toEqual([`host:${h1.id}:upsert`])
    const copy = d.hosts.duplicateHost(h1.id)
    expect(drain(d)).toEqual([`host:${copy.id}:upsert`])
    d.hosts.deleteHost(copy.id)
    expect(drain(d)).toEqual([`host:${copy.id}:delete`])
  })

  it('touchConnected tidak dianggap perubahan (data khusus perangkat)', () => {
    const h1 = d.hosts.upsertHost(hostInput())
    drain(d)
    const before = d.h.db.select().from(hosts).get()!.updatedAt
    d.hosts.touchConnected(h1.id)
    expect(drain(d)).toEqual([])
    expect(d.h.db.select().from(hosts).get()!.updatedAt).toBe(before)
  })

  it('grup: buat, rename, hapus (host di dalamnya ikut tercatat)', () => {
    const g = d.hosts.createGroup('prod', null)
    const h1 = d.hosts.upsertHost(hostInput({ groupId: g.id }))
    drain(d)
    d.hosts.renameGroup(g.id, 'production')
    expect(drain(d)).toEqual([`group:${g.id}:upsert`])
    d.hosts.deleteGroup(g.id)
    expect(drain(d)).toEqual([`group:${g.id}:delete`, `host:${h1.id}:upsert`])
  })

  it('KeysRepo: import, rename, hapus (host yang memakai ikut tercatat)', () => {
    const k = d.keys.import('deploy', KEY_TEXT)
    expect(drain(d)).toEqual([`key:${k.id}:upsert`])
    const h1 = d.hosts.upsertHost(hostInput({ authType: 'key', keyId: k.id, password: undefined }))
    drain(d)
    d.keys.rename(k.id, 'deploy-2')
    expect(drain(d)).toEqual([`key:${k.id}:upsert`])
    d.keys.delete(k.id)
    expect(drain(d)).toEqual([`host:${h1.id}:upsert`, `key:${k.id}:delete`])
  })

  it('ForwardsRepo dan cascade saat host dihapus', () => {
    const h1 = d.hosts.upsertHost(hostInput())
    drain(d)
    const fid = d.forwards.upsert(
      ForwardInputSchema.parse({
        hostId: h1.id,
        label: 'db',
        type: 'local',
        bindPort: 15432,
        destHost: '127.0.0.1',
        destPort: 5432
      })
    )
    expect(drain(d)).toEqual([`forward:${fid}:upsert`])
    d.hosts.deleteHost(h1.id)
    expect(drain(d)).toEqual([`forward:${fid}:delete`, `host:${h1.id}:delete`])
  })

  it('SnippetsRepo', () => {
    const s = d.snippets.upsert(SnippetInputSchema.parse({ label: 'df', command: 'df -h' }))
    expect(drain(d)).toEqual([`snippet:${s.id}:upsert`])
    d.snippets.upsert(SnippetInputSchema.parse({ id: s.id, label: 'df', command: 'df -hT' }))
    expect(drain(d)).toEqual([`snippet:${s.id}:upsert`])
    d.snippets.delete(s.id)
    expect(drain(d)).toEqual([`snippet:${s.id}:delete`])
  })

  it('KnownHostsRepo: key = hostname:port:keyType, termasuk saat fingerprint diganti', () => {
    d.knownHosts.trust('Example.COM', 22, 'ssh-ed25519', 'SHA256:aaa')
    expect(drain(d)).toEqual(['knownHost:example.com:22:ssh-ed25519:upsert'])
    d.knownHosts.trust('example.com', 22, 'ssh-ed25519', 'SHA256:bbb')
    expect(drain(d)).toEqual(['knownHost:example.com:22:ssh-ed25519:upsert'])
    d.h.db.delete(knownHosts).run()
    expect(drain(d)).toEqual(['knownHost:example.com:22:ssh-ed25519:delete'])
  })

  it('import vault (.shellport) ikut tercatat', () => {
    const src = makeDevice(new FakeSyncServer(), randomBytes(32))
    const k = src.keys.import('deploy', KEY_TEXT)
    const h1 = src.hosts.upsertHost(
      hostInput({ authType: 'key', keyId: k.id, password: undefined })
    )
    const payload = collectPayload(src.h.db, src.box, 'test', false)
    src.h.close()
    applyImport(d.h.db, d.box, payload, false)
    expect(drain(d)).toEqual([`host:${h1.id}:upsert`, `key:${k.id}:upsert`])
  })

  it('updated_at diperbarui (ms) saat berubah, termasuk tabel yang kolomnya baru', async () => {
    const s = d.snippets.upsert(SnippetInputSchema.parse({ label: 'a', command: 'x' }))
    const t0 = d.h.db.select().from(snippets).where(eq(snippets.id, s.id)).get()!.updatedAt
    expect(t0).toBeGreaterThan(1_700_000_000_000)
    await new Promise((r) => setTimeout(r, 5))
    d.snippets.upsert(SnippetInputSchema.parse({ id: s.id, label: 'b', command: 'x' }))
    const t1 = d.h.db.select().from(snippets).where(eq(snippets.id, s.id)).get()!.updatedAt
    expect(t1).toBeGreaterThan(t0)
    const g = d.hosts.createGroup('g', null)
    expect(
      d.h.db.select().from(groups).where(eq(groups.id, g.id)).get()!.updatedAt
    ).toBeGreaterThan(0)
  })

  it('perubahan berulang digabung menjadi satu entri per entitas', () => {
    const s = d.snippets.upsert(SnippetInputSchema.parse({ label: 'a', command: 'x' }))
    for (let i = 0; i < 5; i++) {
      d.snippets.upsert(SnippetInputSchema.parse({ id: s.id, label: `a${i}`, command: 'x' }))
    }
    d.snippets.delete(s.id)
    expect(drain(d)).toEqual([`snippet:${s.id}:delete`])
  })

  it('entitas yang sedang diterapkan engine tidak dicatat, efek turunannya tetap dicatat', () => {
    const h1 = d.hosts.upsertHost(hostInput())
    const fid = d.forwards.upsert(
      ForwardInputSchema.parse({ hostId: h1.id, label: 'db', type: 'dynamic', bindPort: 1080 })
    )
    drain(d)
    // Meniru engine menerapkan tombstone host dari server.
    d.h.db.run(sql`INSERT INTO sync_applying (entity_type, entity_key) VALUES ('host', ${h1.id})`)
    d.hosts.deleteHost(h1.id)
    d.h.db.run(sql`DELETE FROM sync_applying`)
    expect(drain(d)).toEqual([`forward:${fid}:delete`])

    d.h.db.run(sql`INSERT INTO sync_applying (entity_type, entity_key) VALUES ('key', 'k')`)
    d.h.db
      .insert(sshKeys)
      .values({
        id: 'k',
        label: 'l',
        type: 'ed25519',
        publicKey: 'p',
        fingerprint: 'f',
        privateKeyEnc: d.box.encrypt('x')
      })
      .run()
    d.h.db.run(sql`DELETE FROM sync_applying`)
    expect(drain(d)).toEqual([])
  })
})
