import { createHash, hkdfSync, randomBytes } from 'node:crypto'
import { KEY_LENGTH } from './crypto'

/**
 * Recovery key vault (M10): 128 bit acak + 32 bit checksum (SHA-256) = 20 byte,
 * ditampilkan sebagai 32 karakter Base32 Crockford dalam 8 grup × 4 (`7KQ2-…`).
 * Checksum membedakan "salah ketik" dari "recovery key milik vault lain".
 */

export const RECOVERY_ENTROPY_BYTES = 16
const CHECKSUM_BYTES = 4
const GROUP = 4
export const RECOVERY_GROUPS = 8
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
const HKDF_INFO = 'shellport-vault-recovery-v1'

function checksum(entropy: Buffer): Buffer {
  return createHash('sha256').update(entropy).digest().subarray(0, CHECKSUM_BYTES)
}

function base32Encode(bytes: Buffer): string {
  let out = ''
  let bits = 0
  let value = 0
  for (const b of bytes) {
    value = (value << 8) | b
    bits += 8
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31]
      bits -= 5
    }
    value &= (1 << bits) - 1
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31]
  return out
}

function base32Decode(text: string): Buffer | null {
  const out: number[] = []
  let bits = 0
  let value = 0
  for (const ch of text) {
    const v = ALPHABET.indexOf(ch)
    if (v < 0) return null
    value = (value << 5) | v
    bits += 5
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff)
      bits -= 8
    }
    value &= (1 << bits) - 1
  }
  return Buffer.from(out)
}

/** Entropi baru (16 byte acak). */
export function generateRecoveryEntropy(): Buffer {
  return randomBytes(RECOVERY_ENTROPY_BYTES)
}

/** `XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX` */
export function formatRecoveryKey(entropy: Buffer): string {
  if (entropy.length !== RECOVERY_ENTROPY_BYTES) throw new Error('Invalid recovery entropy')
  const text = base32Encode(Buffer.concat([entropy, checksum(entropy)]))
  return text.match(new RegExp(`.{${GROUP}}`, 'g'))!.join('-')
}

/** Huruf besar, buang spasi/tanda hubung, dan petakan karakter yang mirip (Crockford). */
export function normalizeRecoveryInput(input: string): string {
  return input.toUpperCase().replace(/[\s-]/g, '').replace(/[IL]/g, '1').replace(/O/g, '0')
}

export type ParsedRecoveryKey =
  { ok: true; entropy: Buffer } | { ok: false; error: 'format' | 'checksum' }

export function parseRecoveryKey(input: string): ParsedRecoveryKey {
  const text = normalizeRecoveryInput(input)
  if (text.length !== GROUP * RECOVERY_GROUPS) return { ok: false, error: 'format' }
  const bytes = base32Decode(text)
  if (!bytes || bytes.length !== RECOVERY_ENTROPY_BYTES + CHECKSUM_BYTES) {
    return { ok: false, error: 'format' }
  }
  const entropy = bytes.subarray(0, RECOVERY_ENTROPY_BYTES)
  if (!checksum(entropy).equals(bytes.subarray(RECOVERY_ENTROPY_BYTES))) {
    return { ok: false, error: 'checksum' }
  }
  return { ok: true, entropy: Buffer.from(entropy) }
}

/** Grup ke-`n` (1-based) dari recovery key terformat. */
export function recoveryGroup(formatted: string, n: number): string {
  const g = formatted.split('-')[n - 1]
  if (!g) throw new Error('Invalid group')
  return g
}

/** Kunci pembungkus DEK dari recovery key (entropi 128 bit → HKDF cukup, tanpa Argon2). */
export function recoveryKek(entropy: Buffer): Buffer {
  return Buffer.from(hkdfSync('sha256', entropy, Buffer.alloc(0), HKDF_INFO, KEY_LENGTH))
}
