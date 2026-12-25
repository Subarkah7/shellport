import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import type { PreloginResponse, RecoverStartResponse } from '../../src/shared/account'
import {
  buildPasswordChange,
  buildRecoverFinish,
  buildRecoveryRotation,
  buildRegistration,
  derivePasswordKeys,
  recoveryKeys
} from '../../src/main/account/account-crypto'
import { DEFAULT_KDF } from '../src/crypto'
import { users } from '../src/db/schema'
import {
  TEST_KDF,
  lastVerifyToken,
  login,
  registerVerified,
  startServer,
  type TestServer
} from './helpers'

let s: TestServer
beforeAll(async () => {
  s = await startServer()
})
afterAll(async () => s.close())

describe('daftar, verifikasi, masuk', () => {
  it('register → verifikasi email → login → AK terbuka sama persis', async () => {
    const acc = await registerVerified(s, 'ani@example.com')
    const r = await login(s, acc)
    expect(r.status).toBe(200)
    expect(r.session!.ak.equals(acc.ak)).toBe(true)
    expect(r.session!.expiresIn).toBe(900)
    const me = await s.call<{ email: string; emailVerified: boolean }>({
      method: 'GET',
      url: '/me',
      headers: r.session!.auth
    })
    expect(me.body).toMatchObject({ email: 'ani@example.com', emailVerified: true })
  })

  it('email belum diverifikasi → 403 email_unverified; resend mengirim link baru', async () => {
    const reg = await buildRegistration('budi@example.com', 'password-akun-1', TEST_KDF)
    await s.call({ method: 'POST', url: '/auth/register', payload: reg.request })
    const r = await login(s, { email: 'budi@example.com', password: 'password-akun-1' })
    expect(r.status).toBe(403)
    expect(r.body).toMatchObject({ error: 'email_unverified' })

    const before = s.mailer.sent.length
    await s.call({
      method: 'POST',
      url: '/auth/resend-verification',
      payload: { email: 'budi@example.com' }
    })
    expect(s.mailer.sent.length).toBe(before + 1)
    // Link di email dibuka di browser.
    const page = await s.app.inject({
      method: 'GET',
      url: `/verify-email?token=${lastVerifyToken(s, 'budi@example.com')}`
    })
    expect(page.statusCode).toBe(200)
    expect(page.body).toContain('Email terverifikasi')
    expect(
      (await login(s, { email: 'budi@example.com', password: 'password-akun-1' })).status
    ).toBe(200)
  })

  it('password salah dan email tak terdaftar → 401 yang sama', async () => {
    const acc = await registerVerified(s, 'cici@example.com')
    const wrong = await login(s, { ...acc, password: 'salah-sekali-123' })
    const unknown = await login(s, { email: 'tidak-ada@example.com', password: 'apa-saja-123' })
    expect(wrong.status).toBe(401)
    expect(unknown.status).toBe(401)
    expect(wrong.body).toEqual(unknown.body)
  })

  it('prelogin email tak terdaftar → salt palsu konsisten, KDF sama dengan default client', async () => {
    const p = (email: string): Promise<PreloginResponse> =>
      s
        .call<PreloginResponse>({ method: 'POST', url: '/auth/prelogin', payload: { email } })
        .then((r) => r.body)
    const a1 = await p('hantu@example.com')
    const a2 = await p('HANTU@example.com')
    const b = await p('hantu2@example.com')
    expect(a1).toEqual(a2)
    expect(a1.salt).not.toBe(b.salt)
    expect(Buffer.from(a1.salt, 'base64')).toHaveLength(16)
    expect(a1.kdf).toEqual(DEFAULT_KDF)
    // Email terdaftar mengembalikan salt asli miliknya.
    const acc = await registerVerified(s, 'dedi@example.com')
    const real = await p(acc.email)
    const row = (await s.db.select().from(users).where(eq(users.email, acc.email)))[0]!
    expect(real.salt).toBe(row.salt)
  })

  it('daftar dengan email yang sudah ada → respons sama, pemilik diberi tahu', async () => {
    await registerVerified(s, 'eka@example.com')
    const reg = await buildRegistration('eka@example.com', 'password-lain-1', TEST_KDF)
    const r = await s.call({ method: 'POST', url: '/auth/register', payload: reg.request })
    expect(r.status).toBe(202)
    expect(s.mailer.sent.at(-1)).toMatchObject({
      to: 'eka@example.com',
      subject: 'Percobaan pendaftaran akun Shellport'
    })
    // Password lama tetap berlaku.
    expect((await login(s, { email: 'eka@example.com', password: 'password-akun-1' })).status).toBe(
      200
    )
  })

  it('menolak KDF di bawah batas minimum dan payload rusak', async () => {
    const reg = await buildRegistration('fani@example.com', 'password-akun-1', TEST_KDF)
    const weak = { ...reg.request, kdf: { ...reg.request.kdf, memoryCost: 1024 } }
    expect((await s.call({ method: 'POST', url: '/auth/register', payload: weak })).status).toBe(
      400
    )
    expect(
      (
        await s.call({
          method: 'POST',
          url: '/auth/register',
          payload: { ...reg.request, authKey: 'abc' }
        })
      ).status
    ).toBe(400)
    expect(
      (await s.call({ method: 'POST', url: '/auth/login', payload: 'bukan json' })).status
    ).toBe(415)
  })
})

describe('token', () => {
  it('refresh merotasi token; refresh lama dipakai lagi → perangkat dicabut', async () => {
    const acc = await registerVerified(s, 'gita@example.com')
    const { session } = await login(s, acc)
    const r1 = await s.call<{ accessToken: string; refreshToken: string }>({
      method: 'POST',
      url: '/auth/refresh',
      payload: { refreshToken: session!.refreshToken }
    })
    expect(r1.status).toBe(200)
    // Access token lama tidak berlaku lagi, yang baru berlaku.
    expect((await s.call({ method: 'GET', url: '/me', headers: session!.auth })).status).toBe(401)
    expect(
      (
        await s.call({
          method: 'GET',
          url: '/me',
          headers: { authorization: `Bearer ${r1.body.accessToken}` }
        })
      ).status
    ).toBe(200)

    const reuse = await s.call({
      method: 'POST',
      url: '/auth/refresh',
      payload: { refreshToken: session!.refreshToken }
    })
    expect(reuse.status).toBe(401)
    expect(reuse.body).toMatchObject({ error: 'device_revoked' })
    const after = await s.call({
      method: 'GET',
      url: '/me',
      headers: { authorization: `Bearer ${r1.body.accessToken}` }
    })
    expect(after.status).toBe(401)
  })

  it('access token kedaluwarsa setelah 15 menit', async () => {
    const acc = await registerVerified(s, 'hadi@example.com')
    const { session } = await login(s, acc)
    s.clock.now = new Date(s.clock.now.getTime() + 16 * 60 * 1000)
    expect((await s.call({ method: 'GET', url: '/me', headers: session!.auth })).status).toBe(401)
    const r = await s.call({
      method: 'POST',
      url: '/auth/refresh',
      payload: { refreshToken: session!.refreshToken }
    })
    expect(r.status).toBe(200)
  })

  it('tanpa / dengan token sembarang → 401', async () => {
    expect((await s.call({ method: 'GET', url: '/me' })).status).toBe(401)
    expect(
      (
        await s.call({
          method: 'GET',
          url: '/me',
          headers: { authorization: 'Bearer ' + 'x'.repeat(43) }
        })
      ).status
    ).toBe(401)
  })
})

describe('recovery & ganti password', () => {
  it('lupa password: recovery key → password baru; password lama & sesi lama tidak berlaku', async () => {
    const acc = await registerVerified(s, 'indah@example.com')
    const old = await login(s, acc)

    const bad = await s.call({
      method: 'POST',
      url: '/auth/recover/start',
      payload: { email: acc.email, recoveryAuth: Buffer.alloc(32, 1).toString('base64') }
    })
    expect(bad.status).toBe(401)

    const start = await s.call<RecoverStartResponse>({
      method: 'POST',
      url: '/auth/recover/start',
      payload: {
        email: acc.email,
        recoveryAuth: recoveryKeys(acc.recoveryEntropy).authKey.toString('base64')
      }
    })
    expect(start.status).toBe(200)
    const fin = await buildRecoverFinish(
      acc.email,
      acc.recoveryEntropy,
      start.body.wrappedAkRecovery,
      'password-baru-99',
      TEST_KDF
    )
    expect(fin.ak.equals(acc.ak)).toBe(true)
    expect(
      (await s.call({ method: 'POST', url: '/auth/recover/finish', payload: fin.request })).status
    ).toBe(200)

    expect((await s.call({ method: 'GET', url: '/me', headers: old.session!.auth })).status).toBe(
      401
    )
    expect((await login(s, acc)).status).toBe(401)
    const fresh = await login(s, { email: acc.email, password: 'password-baru-99' })
    expect(fresh.session!.ak.equals(acc.ak)).toBe(true)
  })

  it('ganti password: perangkat ini tetap masuk, perangkat lain harus masuk lagi', async () => {
    const acc = await registerVerified(s, 'joko@example.com')
    const mac = await login(s, acc, { name: 'Mac', platform: 'darwin' })
    const win = await login(s, acc, { name: 'PC', platform: 'win32' })
    const pre = await s.call<PreloginResponse>({
      method: 'POST',
      url: '/auth/prelogin',
      payload: { email: acc.email }
    })
    const current = await derivePasswordKeys(acc.password, pre.body.salt, pre.body.kdf)

    const wrongBody = await buildPasswordChange(
      acc.ak,
      Buffer.alloc(32, 9),
      'password-baru-77',
      TEST_KDF
    )
    expect(
      (
        await s.call({
          method: 'POST',
          url: '/auth/change-password',
          headers: mac.session!.auth,
          payload: wrongBody
        })
      ).status
    ).toBe(401)

    const body = await buildPasswordChange(acc.ak, current.authKey, 'password-baru-77', TEST_KDF)
    expect(
      (
        await s.call({
          method: 'POST',
          url: '/auth/change-password',
          headers: mac.session!.auth,
          payload: body
        })
      ).status
    ).toBe(200)
    expect((await s.call({ method: 'GET', url: '/me', headers: mac.session!.auth })).status).toBe(
      200
    )
    expect((await s.call({ method: 'GET', url: '/me', headers: win.session!.auth })).status).toBe(
      401
    )
    const again = await login(
      s,
      { email: acc.email, password: 'password-baru-77' },
      { name: 'PC', platform: 'win32' },
      { deviceId: win.session!.deviceId }
    )
    expect(again.session!.deviceId).toBe(win.session!.deviceId)
    expect(again.session!.ak.equals(acc.ak)).toBe(true)
  })

  it('ganti recovery key: yang lama tidak berlaku, yang baru membuka AK', async () => {
    const acc = await registerVerified(s, 'rotasi@example.com')
    const { session } = await login(s, acc)
    const pre = await s.call<PreloginResponse>({
      method: 'POST',
      url: '/auth/prelogin',
      payload: { email: acc.email }
    })
    const cur = await derivePasswordKeys(acc.password, pre.body.salt, pre.body.kdf)
    const rot = buildRecoveryRotation(acc.ak, cur.authKey)
    const bad = { ...rot.request, currentAuthKey: Buffer.alloc(32, 3).toString('base64') }
    expect(
      (
        await s.call({
          method: 'POST',
          url: '/auth/recovery-key',
          headers: session!.auth,
          payload: bad
        })
      ).status
    ).toBe(401)
    expect(
      (
        await s.call({
          method: 'POST',
          url: '/auth/recovery-key',
          headers: session!.auth,
          payload: rot.request
        })
      ).status
    ).toBe(200)
    const start = (entropy: Buffer): Promise<{ status: number; body: RecoverStartResponse }> =>
      s.call<RecoverStartResponse>({
        method: 'POST',
        url: '/auth/recover/start',
        payload: {
          email: acc.email,
          recoveryAuth: recoveryKeys(entropy).authKey.toString('base64')
        }
      })
    expect((await start(acc.recoveryEntropy)).status).toBe(401)
    const ok = await start(rot.recoveryEntropy)
    expect(ok.status).toBe(200)
    const fin = await buildRecoverFinish(
      acc.email,
      rot.recoveryEntropy,
      ok.body.wrappedAkRecovery,
      'pw-baru-123',
      TEST_KDF
    )
    expect(fin.ak.equals(acc.ak)).toBe(true)
  })

  it('hapus akun butuh password dan menghapus semua data', async () => {
    const acc = await registerVerified(s, 'kiki@example.com')
    const { session } = await login(s, acc)
    const pre = await s.call<PreloginResponse>({
      method: 'POST',
      url: '/auth/prelogin',
      payload: { email: acc.email }
    })
    const keys = await derivePasswordKeys(acc.password, pre.body.salt, pre.body.kdf)
    expect(
      (
        await s.call({
          method: 'DELETE',
          url: '/me',
          headers: session!.auth,
          payload: { authKey: Buffer.alloc(32).toString('base64') }
        })
      ).status
    ).toBe(401)
    expect(
      (
        await s.call({
          method: 'DELETE',
          url: '/me',
          headers: session!.auth,
          payload: { authKey: keys.authKey.toString('base64') }
        })
      ).status
    ).toBe(200)
    expect(await s.db.select().from(users).where(eq(users.email, acc.email))).toHaveLength(0)
    expect((await login(s, acc)).status).toBe(401)
  })
})

describe('rate limit', () => {
  it('membatasi percobaan login per IP', async () => {
    const limited = await startServer({ rateLimit: { max: 3, timeWindow: 60_000 } })
    try {
      const statuses: number[] = []
      for (let i = 0; i < 5; i++) {
        const r = await limited.call({
          method: 'POST',
          url: '/auth/prelogin',
          payload: { email: 'x@example.com' }
        })
        statuses.push(r.status)
      }
      expect(statuses.slice(0, 3)).toEqual([200, 200, 200])
      expect(statuses[4]).toBe(429)
      const r = await limited.call<{ error: string }>({
        method: 'POST',
        url: '/auth/prelogin',
        payload: { email: 'x@example.com' }
      })
      expect(r.body.error).toBe('rate_limited')
    } finally {
      await limited.close()
    }
  })
})
