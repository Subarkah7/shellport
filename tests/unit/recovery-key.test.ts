import { describe, expect, it } from 'vitest'
import {
  RECOVERY_ENTROPY_BYTES,
  formatRecoveryKey,
  generateRecoveryEntropy,
  normalizeRecoveryInput,
  parseRecoveryKey,
  recoveryGroup,
  recoveryKek
} from '../../src/main/vault/recovery-key'

describe('recovery key', () => {
  it('format: 8 grup × 4 karakter Crockford Base32', () => {
    const key = formatRecoveryKey(generateRecoveryEntropy())
    expect(key).toMatch(/^([0-9A-HJKMNP-TV-Z]{4}-){7}[0-9A-HJKMNP-TV-Z]{4}$/)
  })

  it('round-trip format → parse', () => {
    for (let i = 0; i < 50; i++) {
      const entropy = generateRecoveryEntropy()
      const parsed = parseRecoveryKey(formatRecoveryKey(entropy))
      expect(parsed.ok && parsed.entropy.equals(entropy)).toBe(true)
    }
  })

  it('toleran huruf kecil, spasi, tanpa tanda hubung, dan karakter mirip (I/L/O)', () => {
    const entropy = Buffer.alloc(RECOVERY_ENTROPY_BYTES, 7)
    const key = formatRecoveryKey(entropy)
    const messy = `  ${key.toLowerCase().replace(/-/g, ' ').replace(/1/g, 'l').replace(/0/g, 'o')} `
    const parsed = parseRecoveryKey(messy)
    expect(parsed.ok && parsed.entropy.equals(entropy)).toBe(true)
    expect(normalizeRecoveryInput('ab-c d')).toBe('ABCD')
  })

  it('checksum mendeteksi salah ketik satu karakter', () => {
    const key = formatRecoveryKey(generateRecoveryEntropy())
    let detected = 0
    for (let i = 0; i < key.length; i++) {
      if (key[i] === '-') continue
      const swapped = key[i] === 'A' ? 'B' : 'A'
      const typo = key.slice(0, i) + swapped + key.slice(i + 1)
      const r = parseRecoveryKey(typo)
      if (!r.ok) detected++
    }
    expect(detected).toBe(32)
  })

  it('panjang atau karakter salah → format', () => {
    expect(parseRecoveryKey('ABCD-EFGH')).toEqual({ ok: false, error: 'format' })
    expect(parseRecoveryKey('U'.repeat(32))).toEqual({ ok: false, error: 'format' })
  })

  it('recoveryGroup mengambil grup 1-based', () => {
    const key = formatRecoveryKey(generateRecoveryEntropy())
    expect(recoveryGroup(key, 1)).toBe(key.slice(0, 4))
    expect(recoveryGroup(key, 8)).toBe(key.slice(-4))
    expect(() => recoveryGroup(key, 9)).toThrow()
  })

  it('KEK deterministik per entropi dan 32 byte', () => {
    const e = generateRecoveryEntropy()
    expect(recoveryKek(e)).toHaveLength(32)
    expect(recoveryKek(e).equals(recoveryKek(Buffer.from(e)))).toBe(true)
    expect(recoveryKek(e).equals(recoveryKek(generateRecoveryEntropy()))).toBe(false)
  })
})
