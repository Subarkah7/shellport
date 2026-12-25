import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { DeviceSummary } from '../../src/shared/account'
import { login, registerVerified, startServer, type TestServer } from './helpers'

let s: TestServer
beforeAll(async () => {
  s = await startServer()
})
afterAll(async () => s.close())

describe('perangkat', () => {
  it('daftar, ganti nama, cabut: perangkat yang dicabut ditolak di request berikutnya', async () => {
    const acc = await registerVerified(s, 'dev@example.com')
    const mac = (await login(s, acc, { name: 'MacBook', platform: 'darwin' })).session!
    const pc = (await login(s, acc, { name: 'PC Kantor', platform: 'win32' })).session!

    const list = await s.call<DeviceSummary[]>({
      method: 'GET',
      url: '/devices',
      headers: mac.auth
    })
    expect(list.body.map((d) => [d.name, d.current])).toEqual([
      ['MacBook', true],
      ['PC Kantor', false]
    ])

    expect(
      (
        await s.call({
          method: 'PATCH',
          url: `/devices/${pc.deviceId}`,
          headers: mac.auth,
          payload: { name: 'PC Rumah' }
        })
      ).status
    ).toBe(200)
    expect(
      (await s.call({ method: 'DELETE', url: `/devices/${pc.deviceId}`, headers: mac.auth })).status
    ).toBe(200)

    const r = await s.call<{ error: string }>({
      method: 'GET',
      url: '/sync/records?since=0',
      headers: pc.auth
    })
    expect(r.status).toBe(401)
    expect(r.body.error).toBe('device_revoked')
    const refresh = await s.call<{ error: string }>({
      method: 'POST',
      url: '/auth/refresh',
      payload: { refreshToken: pc.refreshToken }
    })
    expect(refresh.status).toBe(401)
    const left = await s.call<DeviceSummary[]>({
      method: 'GET',
      url: '/devices',
      headers: mac.auth
    })
    expect(left.body.map((d) => d.name)).toEqual(['MacBook'])
  })

  it('tidak bisa menyentuh perangkat akun lain', async () => {
    const a = (await login(s, await registerVerified(s, 'a@example.com'))).session!
    const b = (await login(s, await registerVerified(s, 'b@example.com'))).session!
    expect(
      (await s.call({ method: 'DELETE', url: `/devices/${b.deviceId}`, headers: a.auth })).status
    ).toBe(404)
    expect((await s.call({ method: 'GET', url: '/me', headers: b.auth })).status).toBe(200)
  })

  it('logout mencabut perangkat ini', async () => {
    const acc = await registerVerified(s, 'out@example.com')
    const mac = (await login(s, acc)).session!
    expect((await s.call({ method: 'POST', url: '/auth/logout', headers: mac.auth })).status).toBe(
      200
    )
    expect((await s.call({ method: 'GET', url: '/me', headers: mac.auth })).status).toBe(401)
  })
})
