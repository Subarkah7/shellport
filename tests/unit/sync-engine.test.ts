import { randomBytes, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { eq, sql } from 'drizzle-orm'
import {
  groups,
  hosts,
  knownHosts,
  portForwards,
  snippets,
  sshKeys,
  syncChanges,
  syncConflicts,
  syncState
} from '../../src/main/db/schema'
import { canonical, remoteWins } from '../../src/main/sync/sync-engine'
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
    password: 'pw-rahasia-123',
    ...o
  })
}

/** Paksa updated_at (meniru jam perangkat) tanpa memicu outbox. */
function setUpdatedAt(d: Device, table: 'hosts' | 'snippets', id: string, ts: number): void {
  d.h.db.run(sql.raw(`UPDATE ${table} SET updated_at = ${ts} WHERE id = '${id}'`))
}

/** Isi logis DB untuk dibandingkan antar perangkat (rahasia didekripsi, field lokal dibuang). */
function snapshot(d: Device): unknown {
  const db = d.h.db
  const dec = (v: string | null): string | null => (v === null ? null : d.box.decrypt(v))
  const by = <T extends { id: string }>(rows: T[]): T[] =>
    rows.sort((a, b) => (a.id < b.id ? -1 : 1))
  return {
    groups: by(db.select().from(groups).all()),
    keys: by(
      db
        .select()
        .from(sshKeys)
        .all()
        .map(({ privateKeyEnc, passphraseEnc, ...k }) => ({
          ...k,
          privateKey: d.box.decrypt(privateKeyEnc),
          passphrase: dec(passphraseEnc)
        }))
    ),
    hosts: by(
      db
        .select()
        .from(hosts)
        .all()
        // eslint-disable-next-line @typescript-eslint/no-unused-vars -- membuang field dari objek
        .map(({ passwordEnc, lastConnectedAt: _l, pendingRefs, ...h }) => ({
          ...h,
          keyId: h.keyId ?? pendingRefs?.keyId ?? null,
          jumpHostId: h.jumpHostId ?? pendingRefs?.jumpHostId ?? null,
          groupId: h.groupId ?? pendingRefs?.groupId ?? null,
          password: dec(passwordEnc)
        }))
    ),
    forwards: by(db.select().from(portForwards).all()),
    snippets: by(db.select().from(snippets).all()),
    knownHosts: db
      .select()
      .from(knownHosts)
      .all()
      // eslint-disable-next-line @typescript-eslint/no-unused-vars -- membuang field dari objek
      .map(({ id: _id, ...k }) => k)
      .sort((a, b) => (a.hostname < b.hostname ? -1 : 1))
  }
}

async function syncAll(...devices: Device[]): Promise<void> {
  // Dua putaran: putaran kedua menyebarkan hasil penyelesaian konflik dari putaran pertama.
  for (let round = 0; round < 2; round++) for (const d of devices) await d.engine.sync()
}

function pending(d: Device): number {
  return d.h.db.select().from(syncChanges).all().length
}

describe('SyncEngine', () => {
  let server: FakeSyncServer
  let syncKey: Buffer
  let a: Device
  let b: Device

  beforeEach(() => {
    server = new FakeSyncServer()
    syncKey = randomBytes(32)
    a = makeDevice(server, syncKey)
    b = makeDevice(server, syncKey)
  })
  afterEach(() => {
    a.h.close()
    b.h.close()
  })

  it('menyebarkan semua tipe entitas, termasuk rahasia dan referensi', async () => {
    const g = a.hosts.createGroup('prod', '#ff0000')
    const k = a.keys.import('deploy', KEY_TEXT)
    const jump = a.hosts.upsertHost(hostInput({ label: 'bastion', groupId: g.id }))
    const web = a.hosts.upsertHost(
      hostInput({
        label: 'web',
        authType: 'key',
        keyId: k.id,
        jumpHostId: jump.id,
        password: undefined
      })
    )
    a.forwards.upsert(
      ForwardInputSchema.parse({
        hostId: web.id,
        label: 'db',
        type: 'local',
        bindPort: 15432,
        destHost: '127.0.0.1',
        destPort: 5432
      })
    )
    a.snippets.upsert(SnippetInputSchema.parse({ label: 'disk', command: 'df -h', tags: ['ops'] }))
    a.knownHosts.trust('10.0.0.1', 22, 'ssh-ed25519', 'SHA256:abc')

    await syncAll(a, b)
    expect(snapshot(b)).toEqual(snapshot(a))
    expect(pending(a)).toBe(0)
    expect(pending(b)).toBe(0)
    // Rahasia di B dienkripsi ulang dengan kunci vault lokal B.
    const row = b.h.db.select().from(hosts).where(eq(hosts.id, jump.id)).get()!
    expect(b.box.decrypt(row.passwordEnc!)).toBe('pw-rahasia-123')
  })

  it('ubah dan hapus ikut tersebar; data dari server tidak dikirim balik', async () => {
    const s = a.snippets.upsert(SnippetInputSchema.parse({ label: 'a', command: 'x' }))
    await syncAll(a, b)
    const pushedBefore = server.received.length
    await syncAll(a, b)
    expect(server.received.length).toBe(pushedBefore) // tidak ada echo

    b.snippets.upsert(SnippetInputSchema.parse({ id: s.id, label: 'b', command: 'y' }))
    await syncAll(b, a)
    expect(a.h.db.select().from(snippets).get()?.label).toBe('b')

    a.snippets.delete(s.id)
    await syncAll(a, b)
    expect(b.h.db.select().from(snippets).all()).toHaveLength(0)
    expect(snapshot(b)).toEqual(snapshot(a))
  })

  it('konflik: updatedAt terbaru menang di kedua perangkat, versi kalah tersimpan', async () => {
    const h = a.hosts.upsertHost(hostInput())
    await syncAll(a, b)
    a.hosts.upsertHost(hostInput({ id: h.id, label: 'versi-A' }))
    setUpdatedAt(a, 'hosts', h.id, 5_000_000_000_000)
    b.hosts.upsertHost(hostInput({ id: h.id, label: 'versi-B' }))
    setUpdatedAt(b, 'hosts', h.id, 5_000_000_000_500)

    await a.engine.sync() // A push lebih dulu
    const r = await b.engine.sync() // B konflik; B lebih baru → B menang
    expect(r.conflicts).toBe(1)
    await a.engine.sync()
    expect(a.h.db.select().from(hosts).get()?.label).toBe('versi-B')
    expect(snapshot(a)).toEqual(snapshot(b))
    const lost = b.h.db.select().from(syncConflicts).all()
    expect(lost).toHaveLength(1)
    expect(lost[0]).toMatchObject({ loser: 'remote', entityKey: h.id })
    expect(JSON.parse(b.box.decrypt(lost[0]!.payloadEnc)).label).toBe('versi-A')
  })

  it('konflik: versi lokal yang lebih baru menang dan tetap dikirim', async () => {
    const h = a.hosts.upsertHost(hostInput())
    await syncAll(a, b)
    a.hosts.upsertHost(hostInput({ id: h.id, label: 'versi-A' }))
    setUpdatedAt(a, 'hosts', h.id, 5_000_000_009_000)
    b.hosts.upsertHost(hostInput({ id: h.id, label: 'versi-B' }))
    setUpdatedAt(b, 'hosts', h.id, 5_000_000_000_000)
    await a.engine.sync()
    await b.engine.sync()
    await a.engine.sync()
    expect(b.h.db.select().from(hosts).get()?.label).toBe('versi-A')
    expect(snapshot(a)).toEqual(snapshot(b))
  })

  it('hapus vs ubah: ubah yang lebih baru menghidupkan record lagi; selain itu hapus menang', async () => {
    const s1 = a.snippets.upsert(SnippetInputSchema.parse({ label: 's1', command: 'x' }))
    const s2 = a.snippets.upsert(SnippetInputSchema.parse({ label: 's2', command: 'x' }))
    await syncAll(a, b)

    // s1: A hapus (t=100), B ubah lebih baru (t=200) → hidup lagi.
    a.snippets.delete(s1.id)
    a.h.db.run(
      sql.raw(`UPDATE sync_changes SET changed_at = 5000000000100 WHERE entity_key = '${s1.id}'`)
    )
    b.snippets.upsert(SnippetInputSchema.parse({ id: s1.id, label: 's1-baru', command: 'x' }))
    setUpdatedAt(b, 'snippets', s1.id, 5_000_000_000_200)
    // s2: B ubah (t=100), A hapus lebih baru (t=200) → terhapus.
    b.snippets.upsert(SnippetInputSchema.parse({ id: s2.id, label: 's2-baru', command: 'x' }))
    setUpdatedAt(b, 'snippets', s2.id, 5_000_000_000_100)
    a.snippets.delete(s2.id)
    a.h.db.run(
      sql.raw(`UPDATE sync_changes SET changed_at = 5000000000200 WHERE entity_key = '${s2.id}'`)
    )

    await syncAll(a, b)
    expect(snapshot(a)).toEqual(snapshot(b))
    const labels = a.h.db
      .select()
      .from(snippets)
      .all()
      .map((s) => s.label)
    expect(labels).toEqual(['s1-baru'])
  })

  it('known host dengan fingerprint berbeda tidak pernah ditimpa', async () => {
    a.knownHosts.trust('srv.example', 22, 'ssh-ed25519', 'SHA256:AAAA')
    b.knownHosts.trust('srv.example', 22, 'ssh-ed25519', 'SHA256:BBBB')
    await syncAll(a, b)
    await syncAll(b, a)
    const fp = (d: Device): string => d.h.db.select().from(knownHosts).get()!.fingerprintSha256
    expect(fp(a)).toBe('SHA256:AAAA')
    expect(fp(b)).toBe('SHA256:BBBB')

    // Host baru tetap tersebar normal, dan perangkat ketiga tanpa entri menerima satu versi.
    const c = makeDevice(server, syncKey)
    await c.engine.sync()
    expect(c.h.db.select().from(knownHosts).all()).toHaveLength(1)
    // Fingerprint yang diterima ulang di A (mis. server di-install ulang) tidak menimpa B.
    a.knownHosts.trust('srv.example', 22, 'ssh-ed25519', 'SHA256:CCCC')
    const r = await syncAll(a, b).then(() => b.engine.sync())
    expect(fp(b)).toBe('SHA256:BBBB')
    expect(r.rejected).toBe(0)
    const rejected = b.h.db
      .select()
      .from(syncConflicts)
      .all()
      .filter((x) => x.loser === 'rejected')
    expect(rejected.length).toBeGreaterThan(0)
    c.h.close()
  })

  it('blob yang diubah satu byte ditolak dan tidak menyentuh DB lokal', async () => {
    const s = a.snippets.upsert(SnippetInputSchema.parse({ label: 'asli', command: 'x' }))
    await syncAll(a, b)
    const before = snapshot(b)

    a.snippets.upsert(SnippetInputSchema.parse({ id: s.id, label: 'diubah', command: 'x' }))
    const h = a.hosts.upsertHost(hostInput())
    await a.engine.sync()
    // Server jahat/rusak: ubah satu karakter di ciphertext record snippet.
    const rec = [...server.records.values()].find((r) => r.id === s.id)!
    const parts = rec.blob.split(':')
    const c = parts[3]!
    parts[3] = (c[0] === 'A' ? 'B' : 'A') + c.slice(1)
    rec.blob = parts.join(':')
    // Dan ubah updatedAt record host (terikat AAD).
    const hr = [...server.records.values()].find((r) => r.id === h.id)!
    hr.updatedAt += 1

    const r = await b.engine.sync()
    expect(r.rejected).toBe(2)
    expect(snapshot(b)).toEqual(before)
    // Cursor tetap maju (tidak terjebak mengunduh record rusak berulang kali).
    expect(b.h.db.select().from(syncState).get()!.cursor).toBe(server.rev)
  })

  it('record tidak bisa ditukar antar id', async () => {
    const s1 = a.snippets.upsert(SnippetInputSchema.parse({ label: 's1', command: 'x' }))
    const s2 = a.snippets.upsert(SnippetInputSchema.parse({ label: 's2', command: 'y' }))
    await a.engine.sync()
    const r1 = [...server.records.values()].find((r) => r.id === s1.id)!
    const r2 = [...server.records.values()].find((r) => r.id === s2.id)!
    ;[r1.blob, r2.blob] = [r2.blob, r1.blob]
    const r = await b.engine.sync()
    expect(r.rejected).toBe(2)
    expect(b.h.db.select().from(snippets).all()).toHaveLength(0)
  })

  it('tidak ada rahasia di envelope record maupun log', async () => {
    const k = a.keys.import('deploy', KEY_TEXT)
    a.hosts.upsertHost(hostInput({ label: 'label-rahasia', hostname: 'host-rahasia.internal' }))
    a.hosts.upsertHost(hostInput({ authType: 'key', keyId: k.id, password: undefined }))
    a.knownHosts.trust('kh-rahasia.internal', 22, 'ssh-ed25519', 'SHA256:fp-rahasia')
    await syncAll(a, b)

    // eslint-disable-next-line @typescript-eslint/no-unused-vars -- membuang field dari objek
    const envelopes = JSON.stringify(server.received.map(({ blob: _b, ...rest }) => rest))
    const everything = JSON.stringify(server.received) + a.logs.join('\n') + b.logs.join('\n')
    for (const secret of [
      'pw-rahasia-123',
      'OPENSSH PRIVATE KEY',
      'kh-rahasia',
      'fp-rahasia',
      'host-rahasia',
      'label-rahasia'
    ]) {
      expect(everything).not.toContain(secret)
    }
    expect(envelopes).not.toContain('10.0.0.1')
    expect(a.logs.at(-1)).toMatch(/^sync: pulled \d+, applied \d+, pushed \d+/)
  })

  it('key "lokal saja" tidak dikirim; host tetap ingat key-nya sampai key tersedia', async () => {
    const k = a.keys.import('pribadi', KEY_TEXT)
    a.h.db.update(sshKeys).set({ syncEnabled: false }).where(eq(sshKeys.id, k.id)).run()
    const h = a.hosts.upsertHost(hostInput({ authType: 'key', keyId: k.id, password: undefined }))
    await syncAll(a, b)

    expect(b.h.db.select().from(sshKeys).all()).toHaveLength(0)
    const onB = b.h.db.select().from(hosts).where(eq(hosts.id, h.id)).get()!
    expect(onB.keyId).toBeNull()
    expect(onB.pendingRefs).toEqual({ keyId: k.id })

    // B mengubah host: referensi key tetap ikut terkirim (tidak hilang).
    b.h.db.update(hosts).set({ label: 'diubah-di-B' }).where(eq(hosts.id, h.id)).run()
    await syncAll(b, a)
    expect(a.h.db.select().from(hosts).where(eq(hosts.id, h.id)).get()!.keyId).toBe(k.id)

    // A mengizinkan sync key → di B referensi tersambung otomatis.
    a.h.db.update(sshKeys).set({ syncEnabled: true }).where(eq(sshKeys.id, k.id)).run()
    await syncAll(a, b)
    const after = b.h.db.select().from(hosts).where(eq(hosts.id, h.id)).get()!
    expect(after.keyId).toBe(k.id)
    expect(after.pendingRefs).toBeNull()
  })

  it('mematikan sync key yang sudah tersebar menghapusnya dari perangkat lain saja', async () => {
    const k = a.keys.import('deploy', KEY_TEXT)
    await syncAll(a, b)
    expect(b.h.db.select().from(sshKeys).all()).toHaveLength(1)
    a.h.db.update(sshKeys).set({ syncEnabled: false }).where(eq(sshKeys.id, k.id)).run()
    await syncAll(a, b)
    expect(a.h.db.select().from(sshKeys).all()).toHaveLength(1)
    expect(b.h.db.select().from(sshKeys).all()).toHaveLength(0)
  })

  it('host & key yang sama di dua perangkat sebelum ditautkan digabung menjadi satu id', async () => {
    const ka = a.keys.import('deploy', KEY_TEXT)
    a.hosts.upsertHost(
      hostInput({ label: 'web-A', authType: 'key', keyId: ka.id, password: undefined })
    )
    const kb = b.keys.import('deploy (B)', KEY_TEXT)
    const hb = b.hosts.upsertHost(
      hostInput({
        label: 'web-B',
        hostname: '10.0.0.1',
        authType: 'key',
        keyId: kb.id,
        password: undefined
      })
    )
    b.forwards.upsert(
      ForwardInputSchema.parse({
        hostId: hb.id,
        label: 'db',
        type: 'local',
        bindPort: 15432,
        destHost: '127.0.0.1',
        destPort: 5432
      })
    )
    a.engine.enqueueAll()
    b.engine.enqueueAll()
    await syncAll(a, b)

    expect(snapshot(a)).toEqual(snapshot(b))
    expect(b.h.db.select().from(hosts).all()).toHaveLength(1)
    expect(b.h.db.select().from(sshKeys).all()).toHaveLength(1)
    const fwd = b.h.db.select().from(portForwards).get()!
    expect(fwd.hostId).toBe(a.h.db.select().from(hosts).get()!.id)
  })

  it('pull berhalaman tetap diterapkan utuh (referensi lintas halaman)', async () => {
    server.pageSize = 3
    const g = a.hosts.createGroup('g', null)
    for (let i = 0; i < 10; i++)
      a.hosts.upsertHost(hostInput({ label: `h${i}`, hostname: `10.0.0.${i}`, groupId: g.id }))
    await syncAll(a, b)
    expect(snapshot(b)).toEqual(snapshot(a))
  })

  it('menolak sync saat vault terkunci', async () => {
    b.box.isUnlocked = () => false
    await expect(b.engine.sync()).rejects.toThrow('locked')
  })
})

describe('aturan konflik (murni)', () => {
  it('canonical tidak bergantung urutan key', () => {
    expect(canonical({ b: 1, a: [2, { d: 1, c: 2 }] })).toBe(
      canonical({ a: [2, { c: 2, d: 1 }], b: 1 })
    )
  })

  it('remoteWins deterministik dari kedua sisi', () => {
    const x = { id: 's', label: 'x', command: 'c', tags: [], createdAt: 1 }
    const y = { ...x, label: 'y' }
    // Seri waktu: pemenang sama dari sudut pandang mana pun.
    const fromA = remoteWins({ updatedAt: 5, deleted: false }, y, 5, x)
    const fromB = remoteWins({ updatedAt: 5, deleted: false }, x, 5, y)
    expect(fromA).not.toBe(fromB)
    // Seri waktu, satu sisi tombstone → hapus menang.
    expect(remoteWins({ updatedAt: 5, deleted: true }, null, 5, x)).toBe(true)
    expect(remoteWins({ updatedAt: 5, deleted: false }, x, 5, null)).toBe(false)
  })
})

/** PRNG deterministik agar kegagalan bisa diulang dengan seed yang sama. */
function rng(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

describe('konvergensi (acak, 3 perangkat)', () => {
  // SYNC_FUZZ_SEEDS=<n> untuk uji stres (default 25 agar `npm test` tetap cepat).
  const SEEDS = Array.from(
    { length: Number(process.env['SYNC_FUZZ_SEEDS'] ?? 25) },
    (_, i) => i + 1
  )

  it.each(SEEDS)('seed %i: semua perangkat identik setelah sync', async (seed) => {
    const rand = rng(seed)
    const pick = <T>(xs: T[]): T | undefined =>
      xs.length ? xs[Math.floor(rand() * xs.length)] : undefined
    const server = new FakeSyncServer()
    server.pageSize = 1 + Math.floor(rand() * 8)
    const syncKey = randomBytes(32)
    const devices = [
      makeDevice(server, syncKey),
      makeDevice(server, syncKey),
      makeDevice(server, syncKey)
    ]

    for (let step = 0; step < 60; step++) {
      const d = pick(devices)!
      const db = d.h.db
      const hostIds = db
        .select({ id: hosts.id })
        .from(hosts)
        .all()
        .map((r) => r.id)
      const groupIds = db
        .select({ id: groups.id })
        .from(groups)
        .all()
        .map((r) => r.id)
      const keyIds = db
        .select({ id: sshKeys.id })
        .from(sshKeys)
        .all()
        .map((r) => r.id)
      const snippetIds = db
        .select({ id: snippets.id })
        .from(snippets)
        .all()
        .map((r) => r.id)
      const fwdIds = db
        .select({ id: portForwards.id })
        .from(portForwards)
        .all()
        .map((r) => r.id)
      const op = rand()
      try {
        if (op < 0.15) {
          const keyId = rand() < 0.5 ? (pick(keyIds) ?? null) : null
          d.hosts.upsertHost(
            hostInput({
              label: `h${step}`,
              hostname: `10.${seed}.${step}.1`,
              groupId: rand() < 0.5 ? (pick(groupIds) ?? null) : null,
              authType: keyId ? 'key' : 'password',
              keyId,
              password: keyId ? undefined : `pw${step}`,
              jumpHostId: rand() < 0.3 ? (pick(hostIds) ?? null) : null
            })
          )
        } else if (op < 0.3 && hostIds.length) {
          const id = pick(hostIds)!
          const cur = d.hosts.getHost(id)!
          d.hosts.upsertHost(
            hostInput({
              id,
              label: `edit${step}`,
              hostname: cur.hostname,
              port: cur.port,
              username: cur.username,
              authType: 'password',
              password: `pw-edit${step}`,
              groupId: rand() < 0.5 ? (pick(groupIds) ?? null) : cur.groupId,
              jumpHostId: cur.jumpHostId === id ? null : cur.jumpHostId
            })
          )
        } else if (op < 0.38 && hostIds.length) {
          d.hosts.deleteHost(pick(hostIds)!)
        } else if (op < 0.46) {
          d.hosts.createGroup(`g${step}`, null)
        } else if (op < 0.52 && groupIds.length) {
          if (rand() < 0.5) d.hosts.renameGroup(pick(groupIds)!, `gr${step}`)
          else d.hosts.deleteGroup(pick(groupIds)!)
        } else if (op < 0.6) {
          db.insert(sshKeys)
            .values({
              id: randomUUID(),
              label: `k${step}`,
              type: 'ed25519',
              publicKey: `pub${seed}-${step}`,
              fingerprint: `SHA256:${seed}-${step}`,
              privateKeyEnc: d.box.encrypt(`priv${step}`)
            })
            .run()
        } else if (op < 0.66 && keyIds.length) {
          if (rand() < 0.5) d.keys.rename(pick(keyIds)!, `kr${step}`)
          else d.keys.delete(pick(keyIds)!)
        } else if (op < 0.76) {
          d.snippets.upsert(
            SnippetInputSchema.parse({ label: `s${step}`, command: `echo ${step}` })
          )
        } else if (op < 0.84 && snippetIds.length) {
          const id = pick(snippetIds)!
          if (rand() < 0.6)
            d.snippets.upsert(SnippetInputSchema.parse({ id, label: `se${step}`, command: 'x' }))
          else d.snippets.delete(id)
        } else if (op < 0.9 && hostIds.length) {
          d.forwards.upsert(
            ForwardInputSchema.parse({
              hostId: pick(hostIds)!,
              label: `f${step}`,
              type: 'dynamic',
              bindPort: 10000 + step
            })
          )
        } else if (op < 0.93 && fwdIds.length) {
          d.forwards.delete(pick(fwdIds)!)
        } else if (op < 0.96) {
          d.knownHosts.trust(`kh${seed}-${step}.example`, 22, 'ssh-ed25519', `SHA256:${step}`)
        } else {
          await d.engine.sync()
        }
      } catch (e) {
        // Validasi repo (mis. referensi yang baru dihapus) boleh menolak operasi acak.
        if (!(e instanceof Error) || /FOREIGN KEY|validation|tidak/i.test(e.message) === false)
          throw e
      }
      if (rand() < 0.25) await pick(devices)!.engine.sync()
    }

    for (let round = 0; round < 3; round++) for (const d of devices) await d.engine.sync()
    const [first, ...rest] = devices.map(snapshot)
    for (const s of rest) expect(s).toEqual(first)
    for (const d of devices) {
      expect(pending(d)).toBe(0)
      d.h.close()
    }
  })
})
