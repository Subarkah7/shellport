import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import type { Entitlements } from '../../src/shared/account'
import type { PushResponse } from '../../src/shared/sync'
import { HostInputSchema } from '../../src/shared/hosts'
import { SnippetInputSchema } from '../../src/shared/snippets'
import { hosts } from '../../src/main/db/schema'
import { makeDevice, type Device } from '../../tests/helpers/sync'
import { plans, users } from '../src/db/schema'
import {
  httpTransport,
  login,
  registerVerified,
  startServer,
  type Session,
  type TestServer
} from './helpers'

let s: TestServer
const open: Device[] = []
beforeAll(async () => {
  s = await startServer()
})
afterEach(() => {
  while (open.length) open.pop()!.h.close()
})
afterAll(async () => s.close())

function device(session: Session): Device & { transport: ReturnType<typeof httpTransport> } {
  const transport = httpTransport(s, session)
  const d = makeDevice({ transport: () => transport }, session.ak)
  open.push(d)
  return Object.assign(d, { transport })
}

const host = (
  label: string,
  password = 'pw-server-db-1'
): ReturnType<typeof HostInputSchema.parse> =>
  HostInputSchema.parse({
    label,
    hostname: `${label}.internal`,
    username: 'root',
    authType: 'password',
    password
  })

describe('sync lewat server', () => {
  it('dua perangkat satu akun: data tersebar lewat server dan bisa didekripsi', async () => {
    const acc = await registerVerified(s, 'sync1@example.com')
    const mac = device((await login(s, acc, { name: 'Mac', platform: 'darwin' })).session!)
    const pc = device((await login(s, acc, { name: 'PC', platform: 'win32' })).session!)

    const h = mac.hosts.upsertHost(host('db'))
    mac.snippets.upsert(SnippetInputSchema.parse({ label: 'df', command: 'df -h' }))
    await mac.engine.sync()
    await pc.engine.sync()

    // Tabel SQLite milik app: pakai query builder app (drizzle server ≠ drizzle app).
    const onPc = pc.h.db
      .select()
      .from(hosts)
      .all()
      .find((r) => r.id === h.id)!
    expect(onPc.label).toBe('db')
    expect(pc.box.decrypt(onPc.passwordEnc!)).toBe('pw-server-db-1')
    expect(pc.snippets.list()).toHaveLength(1)

    pc.hosts.deleteHost(h.id)
    await pc.engine.sync()
    await mac.engine.sync()
    expect(mac.hosts.listHosts()).toHaveLength(0)
  })

  it('push dengan baseRev usang → 409; record lain dalam batch tetap diterima', async () => {
    const acc = await registerVerified(s, 'sync2@example.com')
    const { session } = await login(s, acc)
    const mac = device(session!)
    mac.hosts.upsertHost(host('a'))
    await mac.engine.sync()
    const rec = (await mac.transport.pull(0)).records[0]!

    const stale = {
      type: rec.type,
      id: rec.id,
      deleted: false,
      updatedAt: rec.updatedAt + 1,
      blob: rec.blob,
      baseRev: 0
    }
    const fresh = { ...stale, id: '00000000-0000-4000-8000-000000000001', baseRev: 0 }
    const r = await s.call<PushResponse>({
      method: 'POST',
      url: '/sync/records',
      headers: session!.auth,
      payload: { records: [stale, fresh] }
    })
    expect(r.status).toBe(409)
    expect(r.body.conflicts).toEqual([{ type: 'host', id: rec.id }])
    expect(r.body.accepted.map((x) => x.id)).toEqual([fresh.id])
    // rev monoton per akun.
    expect(r.body.accepted[0]!.rev).toBe(rec.rev + 1)
  })

  it('engine menyelesaikan 409 sendiri (konflik dua perangkat)', async () => {
    const acc = await registerVerified(s, 'sync3@example.com')
    const mac = device((await login(s, acc, { name: 'Mac', platform: 'darwin' })).session!)
    const pc = device((await login(s, acc, { name: 'PC', platform: 'win32' })).session!)
    const h = mac.hosts.upsertHost(host('web'))
    await mac.engine.sync()
    await pc.engine.sync()
    mac.hosts.upsertHost(host('web-mac'))
    mac.hosts.upsertHost({ ...host('web-mac'), id: h.id })
    pc.hosts.upsertHost({ ...host('web-pc'), id: h.id })
    await mac.engine.sync()
    const r = await pc.engine.sync()
    expect(r.conflicts).toBeGreaterThan(0)
    await mac.engine.sync()
    const label = (d: Device): string | undefined => d.hosts.getHost(h.id)?.label
    expect(label(mac)).toBe(label(pc))
  })

  it('pull berhalaman (limit) mengembalikan semua record', async () => {
    const acc = await registerVerified(s, 'sync4@example.com')
    const { session } = await login(s, acc)
    const mac = device(session!)
    for (let i = 0; i < 7; i++)
      mac.snippets.upsert(SnippetInputSchema.parse({ label: `s${i}`, command: 'x' }))
    await mac.engine.sync()
    const p1 = await s.call<{ records: unknown[]; cursor: number; hasMore: boolean }>({
      method: 'GET',
      url: '/sync/records?since=0&limit=5',
      headers: session!.auth
    })
    expect(p1.body.records).toHaveLength(5)
    expect(p1.body.hasMore).toBe(true)
    const p2 = await s.call<{ records: unknown[]; hasMore: boolean }>({
      method: 'GET',
      url: `/sync/records?since=${p1.body.cursor}&limit=5`,
      headers: session!.auth
    })
    expect(p2.body.records).toHaveLength(2)
    expect(p2.body.hasMore).toBe(false)
  })
})

describe('paket & batas', () => {
  it('trial otomatis saat sync pertama; setelah habis sync berhenti (402)', async () => {
    const acc = await registerVerified(s, 'trial@example.com')
    const { session } = await login(s, acc)
    const before = await s.call<Entitlements>({
      method: 'GET',
      url: '/me/entitlements',
      headers: session!.auth
    })
    expect(before.body).toMatchObject({
      status: 'none',
      syncEnabled: false,
      plan: { code: 'free' }
    })

    const mac = device(session!)
    await mac.engine.sync()
    const during = await s.call<Entitlements>({
      method: 'GET',
      url: '/me/entitlements',
      headers: session!.auth
    })
    expect(during.body).toMatchObject({
      status: 'trialing',
      syncEnabled: true,
      plan: { code: 'pro' }
    })
    expect(during.body.trialEndsAt).toBe(s.clock.now.getTime() + 14 * 24 * 3600 * 1000)

    const saved = s.clock.now
    try {
      s.clock.now = new Date(saved.getTime() + 15 * 24 * 3600 * 1000)
      const refreshed = await s.call<{ accessToken: string }>({
        method: 'POST',
        url: '/auth/refresh',
        payload: { refreshToken: session!.refreshToken }
      })
      session!.auth = { authorization: `Bearer ${refreshed.body.accessToken}` }
      const r = await s.call<{ error: string }>({
        method: 'GET',
        url: '/sync/records?since=0',
        headers: session!.auth
      })
      expect(r.status).toBe(402)
      expect(r.body.error).toBe('sync_not_enabled')
      const after = await s.call<Entitlements>({
        method: 'GET',
        url: '/me/entitlements',
        headers: session!.auth
      })
      expect(after.body).toMatchObject({ status: 'expired', syncEnabled: false })
    } finally {
      s.clock.now = saved
    }
  })

  it('trial hanya sekali per akun', async () => {
    const acc = await registerVerified(s, 'notrial@example.com')
    await s.db.update(users).set({ trialUsed: true }).where(eq(users.email, acc.email))
    const { session } = await login(s, acc)
    const r = await s.call({ method: 'GET', url: '/sync/records?since=0', headers: session!.auth })
    expect(r.status).toBe(402)
  })

  it('batas host ditegakkan server; record lain & hapus tetap jalan; diatur lewat tabel plans', async () => {
    await s.db.update(plans).set({ maxHosts: 2 }).where(eq(plans.code, 'pro'))
    try {
      const acc = await registerVerified(s, 'limit@example.com')
      const { session } = await login(s, acc)
      const mac = device(session!)
      const ids = ['a', 'b', 'c'].map((l) => mac.hosts.upsertHost(host(l)).id)
      mac.snippets.upsert(SnippetInputSchema.parse({ label: 's', command: 'x' }))
      const r1 = await mac.engine.sync()
      expect(r1.pushed).toBe(3) // 2 host + 1 snippet; host ketiga ditolak & tetap di outbox
      const ent = await s.call<Entitlements>({
        method: 'GET',
        url: '/me/entitlements',
        headers: session!.auth
      })
      expect(ent.body.usage.hosts).toBe(2)
      expect(ent.body.limits.maxHosts).toBe(2)

      // Hapus satu host → slot kosong → host ketiga terkirim di sync berikutnya.
      mac.hosts.deleteHost(ids[0]!)
      await mac.engine.sync()
      await mac.engine.sync()
      const after = await s.call<Entitlements>({
        method: 'GET',
        url: '/me/entitlements',
        headers: session!.auth
      })
      expect(after.body.usage.hosts).toBe(2)
      const pc = device((await login(s, acc, { name: 'PC', platform: 'win32' })).session!)
      await pc.engine.sync()
      expect(
        pc.hosts
          .listHosts()
          .map((h) => h.label)
          .sort()
      ).toEqual(['b', 'c'])
    } finally {
      await s.db.update(plans).set({ maxHosts: 500 }).where(eq(plans.code, 'pro'))
    }
  })

  it('batas perangkat: login perangkat baru ditolak, bisa mengganti perangkat lama', async () => {
    await s.db.update(plans).set({ maxDevices: 2 }).where(eq(plans.code, 'pro'))
    try {
      const acc = await registerVerified(s, 'devlimit@example.com')
      const a = (await login(s, acc, { name: 'A', platform: 'darwin' })).session!
      await device(a).engine.sync() // memulai trial pro
      const b = (await login(s, acc, { name: 'B', platform: 'linux' })).session!
      const c = await login(s, acc, { name: 'C', platform: 'win32' })
      expect(c.status).toBe(403)
      expect(c.body).toMatchObject({ error: 'device_limit' })
      expect((c.body as { devices: { name: string }[] }).devices.map((d) => d.name)).toEqual([
        'A',
        'B'
      ])

      // Login ulang perangkat yang sama tidak terkena batas.
      expect(
        (await login(s, acc, { name: 'B', platform: 'linux' }, { deviceId: b.deviceId })).status
      ).toBe(200)

      const c2 = await login(
        s,
        acc,
        { name: 'C', platform: 'win32' },
        { replaceDeviceId: b.deviceId }
      )
      expect(c2.status).toBe(200)
      const old = await s.call<{ error: string }>({ method: 'GET', url: '/me', headers: b.auth })
      expect(old.status).toBe(401)
      expect(old.body.error).toBe('device_revoked')
    } finally {
      await s.db.update(plans).set({ maxDevices: 5 }).where(eq(plans.code, 'pro'))
    }
  })
})
