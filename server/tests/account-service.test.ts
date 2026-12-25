import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import type { DbHandle } from '../../src/main/db/client'
import { HostsRepo } from '../../src/main/db/hosts-repo'
import { KeysRepo } from '../../src/main/keys/keys-repo'
import { AccountService } from '../../src/main/account/account-service'
import type { FetchLike } from '../../src/main/account/api-client'
import { Vault } from '../../src/main/vault/vault'
import { HostInputSchema } from '../../src/shared/hosts'
import type { AccountSummary } from '../../src/shared/account'
import { FAST_ARGON2, memoryDb } from '../../tests/helpers/db'
import { TEST_KDF, lastVerifyToken, startServer, type TestServer } from './helpers'

const KEY_TEXT = readFileSync(resolve(__dirname, '../../tests/fixtures/ssh/test_ed25519'), 'utf8')
const URL_ = 'https://sync.example.test'
let s: TestServer
beforeAll(async () => {
  s = await startServer()
})
afterAll(async () => s.close())

/** fetch() di atas app.inject; `offline = true` meniru jaringan putus. */
function fetchVia(server: TestServer, net: { offline: boolean }): FetchLike {
  return async (url, init) => {
    if (net.offline) throw new TypeError('fetch failed')
    const u = new URL(url)
    const res = await server.app.inject({
      method: (init.method ?? 'GET') as 'GET',
      url: u.pathname + u.search,
      headers: init.headers as Record<string, string>,
      payload: init.body as string | undefined
    })
    return new Response(res.statusCode === 204 ? null : res.body, { status: res.statusCode })
  }
}

interface App {
  h: DbHandle
  vault: Vault
  hosts: HostsRepo
  keys: KeysRepo
  account: AccountService
  net: { offline: boolean }
  statuses: AccountSummary[]
  dataChanged: number
}
const apps: App[] = []
afterEach(async () => {
  while (apps.length) {
    const a = apps.pop()!
    await a.account.dispose()
    a.h.close()
  }
})

function app(name: string): App {
  const h = memoryDb()
  const vault = new Vault(h.db, FAST_ARGON2)
  const net = { offline: false }
  const statuses: AccountSummary[] = []
  const a: App = {
    h,
    vault,
    hosts: new HostsRepo(h.db, vault),
    keys: new KeysRepo(h.db, vault),
    net,
    statuses,
    dataChanged: 0,
    account: undefined as unknown as AccountService
  }
  a.account = new AccountService({
    db: h.db,
    vault,
    device: { name, platform: 'test' },
    defaultServerUrl: URL_,
    fetch: fetchVia(s, net),
    kdf: TEST_KDF,
    onStatus: (x) => statuses.push(x),
    onDataChanged: () => a.dataChanged++
  })
  apps.push(a)
  return a
}

const host = (label: string): ReturnType<typeof HostInputSchema.parse> =>
  HostInputSchema.parse({
    label,
    hostname: `${label}.lan`,
    username: 'root',
    authType: 'password',
    password: `pw-${label}`
  })

async function verify(email: string): Promise<void> {
  await s.call({
    method: 'POST',
    url: '/auth/verify-email',
    payload: { token: lastVerifyToken(s, email) }
  })
}

/** Vault lokal berisi data → daftar akun → konfirmasi recovery key → verifikasi → masuk (tautkan). */
async function linkedFirstDevice(
  email: string,
  password = 'password-akun-1'
): Promise<{ a: App; recoveryKey: string }> {
  const a = app('Mac')
  await a.vault.setup('master-lokal-lama')
  const k = a.keys.import('deploy', KEY_TEXT)
  a.hosts.upsertHost(host('db'))
  a.hosts.upsertHost({ ...host('web'), authType: 'key', keyId: k.id, password: undefined })
  const reg = await a.account.register(URL_, email, password)
  if (!reg.ok) throw new Error(reg.error)
  const group = reg.value.key.split('-')[reg.value.confirmGroup - 1]!
  expect((await a.account.confirmRecovery(group)).ok).toBe(true)
  const unverified = await a.account.login(URL_, email, password)
  expect(unverified).toEqual({ ok: true, value: expect.objectContaining({ kind: 'unverified' }) })
  await verify(email)
  const r = await a.account.login(URL_, email, password)
  expect(r).toEqual({ ok: true, value: { kind: 'ok' } })
  await a.account.syncNow()
  return { a, recoveryKey: reg.value.key }
}

describe('AccountService (app ↔ server sungguhan)', () => {
  it('menautkan vault lokal berisi data tanpa kehilangan data; perangkat kedua menerima semuanya', async () => {
    const { a } = await linkedFirstDevice('tautan@example.com')
    expect(a.account.summary()).toMatchObject({
      linked: true,
      email: 'tautan@example.com',
      status: { state: 'idle', pending: 0 }
    })
    expect(a.vault.info()).toMatchObject({ mode: 'account', hasRecoveryKey: true })
    // Data lama tetap terbaca (sudah dienkripsi ulang ke AK).
    expect(
      a.hosts
        .listHosts()
        .map((h) => h.label)
        .sort()
    ).toEqual(['db', 'web'])
    // Master password sekarang = password akun (offline).
    a.vault.lock()
    expect(await a.vault.unlock('master-lokal-lama')).toBe(false)
    expect(await a.vault.unlock('password-akun-1')).toBe(true)

    const b = app('PC')
    const r = await b.account.login(URL_, 'tautan@example.com', 'password-akun-1')
    expect(r.ok && r.value.kind).toBe('ok')
    await b.account.syncNow()
    expect(b.vault.isUnlocked()).toBe(true)
    expect(
      b.hosts
        .listHosts()
        .map((h) => h.label)
        .sort()
    ).toEqual(['db', 'web'])
    expect(b.keys.list()).toHaveLength(1)
    expect(b.dataChanged).toBeGreaterThan(0)

    // Hapus di B → hilang di A.
    const db = b.hosts.listHosts().find((h) => h.label === 'db')!
    b.hosts.deleteHost(db.id)
    await b.account.syncNow()
    await a.account.syncNow()
    expect(a.hosts.listHosts().map((h) => h.label)).toEqual(['web'])
  })

  it('offline: app tetap jalan, perubahan dikirim saat online lagi', async () => {
    const { a } = await linkedFirstDevice('offline@example.com')
    a.net.offline = true
    a.hosts.upsertHost(host('baru-saat-offline'))
    await a.account.syncNow()
    expect(a.account.summary().status).toMatchObject({ state: 'offline', pending: 1 })
    a.net.offline = false
    await a.account.syncNow()
    expect(a.account.summary().status).toMatchObject({ state: 'idle', pending: 0 })
    const b = app('PC')
    await b.account.login(URL_, 'offline@example.com', 'password-akun-1')
    await b.account.syncNow()
    expect(b.hosts.listHosts().map((h) => h.label)).toContain('baru-saat-offline')
  })

  it('lupa password akun: recovery key dari layar terkunci → password baru di semua perangkat', async () => {
    const { a, recoveryKey } = await linkedFirstDevice('lupa@example.com')
    const b = app('PC')
    await b.account.login(URL_, 'lupa@example.com', 'password-akun-1')
    await b.account.syncNow()

    a.vault.lock()
    a.account.stop()
    const bad = await a.account.recover({
      recoveryKey: 'AAAA-AAAA-AAAA-AAAA-AAAA-AAAA-AAAA-AAAA',
      newPassword: 'password-baru-22'
    })
    expect(bad.ok).toBe(false)
    const r = await a.account.recover({
      recoveryKey: recoveryKey.toLowerCase(),
      newPassword: 'password-baru-22'
    })
    expect(r).toEqual({ ok: true, value: null })
    expect(a.vault.isUnlocked()).toBe(true)
    expect(a.hosts.listHosts()).toHaveLength(2)
    a.vault.lock()
    expect(await a.vault.unlock('password-baru-22')).toBe(true)

    // B: sesi berakhir → status reauth → masuk lagi dengan password baru → master password ikut baru.
    await b.account.syncNow()
    expect(b.account.summary().status.state).toBe('reauth')
    expect((await b.account.login(URL_, 'lupa@example.com', 'password-akun-1')).ok).toBe(false)
    expect((await b.account.login(URL_, 'lupa@example.com', 'password-baru-22')).ok).toBe(true)
    b.vault.lock()
    expect(await b.vault.unlock('password-baru-22')).toBe(true)
  })

  it('ganti password akun dari app dan ganti recovery key', async () => {
    const { a, recoveryKey } = await linkedFirstDevice('ganti@example.com')
    expect((await a.account.changePassword('salah-sekali-1', 'password-akun-2')).ok).toBe(false)
    expect(await a.account.changePassword('password-akun-1', 'password-akun-2')).toEqual({
      ok: true,
      value: null
    })
    a.vault.lock()
    expect(await a.vault.unlock('password-akun-2')).toBe(true)

    const rot = await a.account.rotateRecoveryKey('password-akun-2')
    if (!rot.ok) throw new Error(rot.error)
    expect(rot.value.key).not.toBe(recoveryKey)
    expect(
      (await a.account.confirmRecovery(rot.value.key.split('-')[rot.value.confirmGroup - 1]!)).ok
    ).toBe(true)
    const old = await a.account.recover({ recoveryKey, newPassword: 'password-akun-3' })
    expect(old.ok).toBe(false)
  })

  it('perangkat dicabut dari perangkat lain → status revoked; keluar & simpan sebagai vault lokal', async () => {
    const { a } = await linkedFirstDevice('cabut@example.com')
    const b = app('PC')
    await b.account.login(URL_, 'cabut@example.com', 'password-akun-1')
    const devices = await a.account.devices()
    if (!devices.ok) throw new Error(devices.error)
    expect(devices.value.map((d) => d.name).sort()).toEqual(['Mac', 'PC'])
    const pc = devices.value.find((d) => d.name === 'PC')!
    expect((await a.account.revokeDevice(pc.id)).ok).toBe(true)

    await b.account.syncNow()
    expect(b.account.summary().status.state).toBe('revoked')
    expect(await b.account.logout('keep', 'master-lokal-baru')).toEqual({ ok: true, value: null })
    expect(b.account.summary().linked).toBe(false)
    expect(b.vault.info()).toMatchObject({ mode: 'local' })
    b.vault.lock()
    expect(await b.vault.unlock('master-lokal-baru')).toBe(true)
    expect(b.hosts.listHosts()).toHaveLength(2)
  })

  it('keluar & hapus data akun dari perangkat → kembali ke setup', async () => {
    const { a } = await linkedFirstDevice('hapus@example.com')
    expect(await a.account.logout('wipe')).toEqual({ ok: true, value: null })
    expect(a.vault.status()).toBe('uninitialized')
    expect(a.hosts.listHosts()).toHaveLength(0)
  })

  it('perangkat ketiga melebihi batas → pilihan ganti perangkat', async () => {
    const { a } = await linkedFirstDevice('batas@example.com')
    await s.db.execute(`UPDATE plans SET max_devices = 2 WHERE code = 'pro'` as never)
    try {
      await app('PC').account.login(URL_, 'batas@example.com', 'password-akun-1')
      const c = app('Laptop')
      const r = await c.account.login(URL_, 'batas@example.com', 'password-akun-1')
      if (!r.ok || r.value.kind !== 'device_limit') throw new Error('harusnya device_limit')
      const victim = r.value.devices.find((d) => d.name === 'PC')!
      const r2 = await c.account.login(URL_, 'batas@example.com', 'password-akun-1', victim.id)
      expect(r2.ok && r2.value.kind).toBe('ok')
      void a
    } finally {
      await s.db.execute(`UPDATE plans SET max_devices = 5 WHERE code = 'pro'` as never)
    }
  })
})
