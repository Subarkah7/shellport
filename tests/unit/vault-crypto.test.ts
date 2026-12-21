import { describe, expect, it } from 'vitest'
import { KEY_LENGTH, decrypt, deriveKey, encrypt, generateSalt } from '../../src/main/vault/crypto'
import { FAST_ARGON2 } from '../helpers/db'

describe('vault crypto', () => {
  it('derives a deterministic 32-byte key per (password, salt)', async () => {
    const salt = generateSalt()
    const a = await deriveKey('correct horse', salt, FAST_ARGON2)
    const b = await deriveKey('correct horse', salt, FAST_ARGON2)
    const c = await deriveKey('correct horse', generateSalt(), FAST_ARGON2)
    const d = await deriveKey('wrong horse', salt, FAST_ARGON2)
    expect(a).toHaveLength(KEY_LENGTH)
    expect(a.equals(b)).toBe(true)
    expect(a.equals(c)).toBe(false)
    expect(a.equals(d)).toBe(false)
  })

  it('round-trips plaintext including unicode', async () => {
    const key = await deriveKey('pw-12345678', generateSalt(), FAST_ARGON2)
    const secret = 'p@ss — 🔑 kunci rahasia\n-----BEGIN OPENSSH PRIVATE KEY-----'
    const payload = encrypt(key, secret)
    expect(payload).toMatch(/^v1:[^:]+:[^:]+:[^:]+$/)
    expect(payload).not.toContain('kunci')
    expect(decrypt(key, payload)).toBe(secret)
  })

  it('uses a fresh IV for every encryption', async () => {
    const key = await deriveKey('pw-12345678', generateSalt(), FAST_ARGON2)
    expect(encrypt(key, 'same')).not.toBe(encrypt(key, 'same'))
  })

  it('fails to decrypt with the wrong key', async () => {
    const salt = generateSalt()
    const key = await deriveKey('pw-12345678', salt, FAST_ARGON2)
    const other = await deriveKey('pw-87654321', salt, FAST_ARGON2)
    expect(() => decrypt(other, encrypt(key, 'secret'))).toThrow()
  })

  it('detects tampering via the GCM tag', async () => {
    const key = await deriveKey('pw-12345678', generateSalt(), FAST_ARGON2)
    const [v, iv, tag, data] = encrypt(key, 'secret value').split(':') as [
      string,
      string,
      string,
      string
    ]
    const bytes = Buffer.from(data, 'base64')
    bytes[0] = (bytes[0] ?? 0) ^ 0xff
    expect(() => decrypt(key, [v, iv, tag, bytes.toString('base64')].join(':'))).toThrow()
  })

  it('rejects unknown formats', async () => {
    const key = await deriveKey('pw-12345678', generateSalt(), FAST_ARGON2)
    expect(() => decrypt(key, 'v2:a:b:c')).toThrow('Unsupported ciphertext format')
    expect(() => decrypt(key, 'garbage')).toThrow()
  })
})
