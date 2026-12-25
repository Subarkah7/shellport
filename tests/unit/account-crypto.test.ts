import { describe, expect, it } from 'vitest'
import { MIN_KDF, RegisterSchema, type KdfParams } from '../../src/shared/account'
import {
  buildPasswordChange,
  buildRecoverFinish,
  buildRegistration,
  derivePasswordKeys,
  recoveryKeys,
  unwrapAk
} from '../../src/main/account/account-crypto'

const KDF: KdfParams = { name: 'argon2id', ...MIN_KDF }

describe('account crypto (client)', () => {
  it('registrasi valid menurut skema server dan tidak memuat password/AK/recovery key', async () => {
    const reg = await buildRegistration('a@example.com', 'password-akun-1', KDF)
    expect(RegisterSchema.safeParse(reg.request).success).toBe(true)
    const body = JSON.stringify(reg.request)
    expect(body).not.toContain('password-akun-1')
    for (const b of [reg.ak, reg.recoveryEntropy]) {
      expect(body).not.toContain(b.toString('base64'))
      expect(body).not.toContain(b.toString('hex'))
    }
  })

  it('password benar membuka AK; password salah tidak', async () => {
    const reg = await buildRegistration('a@example.com', 'password-akun-1', KDF)
    const ok = await derivePasswordKeys('password-akun-1', reg.request.salt, KDF)
    expect(ok.authKey.toString('base64')).toBe(reg.request.authKey)
    expect(unwrapAk(ok.wrapKey, reg.request.wrappedAk).equals(reg.ak)).toBe(true)
    const bad = await derivePasswordKeys('password-salah-1', reg.request.salt, KDF)
    expect(bad.authKey.toString('base64')).not.toBe(reg.request.authKey)
    expect(() => unwrapAk(bad.wrapKey, reg.request.wrappedAk)).toThrow()
  })

  it('authKey dan wrapKey berbeda (yang dikirim ke server tidak bisa membuka AK)', async () => {
    const reg = await buildRegistration('a@example.com', 'password-akun-1', KDF)
    const k = await derivePasswordKeys('password-akun-1', reg.request.salt, KDF)
    expect(k.authKey.equals(k.wrapKey)).toBe(false)
    expect(() => unwrapAk(k.authKey, reg.request.wrappedAk)).toThrow()
  })

  it('recovery key membuka AK yang sama dan menghasilkan password baru dengan salt baru', async () => {
    const reg = await buildRegistration('a@example.com', 'password-akun-1', KDF)
    expect(recoveryKeys(reg.recoveryEntropy).authKey.toString('base64')).toBe(
      reg.request.recoveryAuth
    )
    const fin = await buildRecoverFinish(
      'a@example.com',
      reg.recoveryEntropy,
      reg.request.wrappedAkRecovery,
      'baru-12345',
      KDF
    )
    expect(fin.ak.equals(reg.ak)).toBe(true)
    expect(fin.request.salt).not.toBe(reg.request.salt)
    const k = await derivePasswordKeys('baru-12345', fin.request.salt, KDF)
    expect(unwrapAk(k.wrapKey, fin.request.wrappedAk).equals(reg.ak)).toBe(true)
  })

  it('ganti password membungkus ulang AK yang sama', async () => {
    const reg = await buildRegistration('a@example.com', 'password-akun-1', KDF)
    const cur = await derivePasswordKeys('password-akun-1', reg.request.salt, KDF)
    const ch = await buildPasswordChange(reg.ak, cur.authKey, 'password-akun-2', KDF)
    expect(ch.currentAuthKey).toBe(reg.request.authKey)
    const next = await derivePasswordKeys('password-akun-2', ch.salt, KDF)
    expect(unwrapAk(next.wrapKey, ch.wrappedAk).equals(reg.ak)).toBe(true)
  })
})
