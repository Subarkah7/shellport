import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import argon2 from 'argon2'
import type { Argon2Params } from '../db/schema'

export const KEY_LENGTH = 32
export const SALT_LENGTH = 16
const IV_LENGTH = 12
const TAG_LENGTH = 16
const FORMAT_VERSION = 'v1'

/** Parameter default Argon2id (OWASP: m ≥ 19 MiB, t ≥ 2). */
export const DEFAULT_ARGON2_PARAMS: Argon2Params = {
  memoryCost: 64 * 1024, // KiB → 64 MiB
  timeCost: 3,
  parallelism: 1
}

export function generateSalt(): Buffer {
  return randomBytes(SALT_LENGTH)
}

/** Menurunkan kunci 32 byte dari master password dengan Argon2id. */
export async function deriveKey(
  password: string,
  salt: Buffer,
  params: Argon2Params
): Promise<Buffer> {
  return argon2.hash(password, {
    type: argon2.argon2id,
    salt,
    raw: true,
    hashLength: KEY_LENGTH,
    memoryCost: params.memoryCost,
    timeCost: params.timeCost,
    parallelism: params.parallelism
  })
}

/**
 * AES-256-GCM → `v1:<iv_b64>:<tag_b64>:<cipher_b64>`.
 * `aad` (opsional) diautentikasi tapi tidak dienkripsi; decrypt wajib memakai aad yang sama.
 */
export function encrypt(key: Buffer, plaintext: string, aad?: string): string {
  assertKey(key)
  const iv = randomBytes(IV_LENGTH)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  if (aad !== undefined) cipher.setAAD(Buffer.from(aad, 'utf8'))
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return [
    FORMAT_VERSION,
    iv.toString('base64'),
    tag.toString('base64'),
    ciphertext.toString('base64')
  ].join(':')
}

/** Kebalikan `encrypt`. Melempar error jika kunci salah atau data dimodifikasi. */
export function decrypt(key: Buffer, payload: string, aad?: string): string {
  assertKey(key)
  const parts = payload.split(':')
  if (parts.length !== 4 || parts[0] !== FORMAT_VERSION) {
    throw new Error('Unsupported ciphertext format')
  }
  const [, ivB64, tagB64, dataB64] = parts as [string, string, string, string]
  const iv = Buffer.from(ivB64, 'base64')
  const tag = Buffer.from(tagB64, 'base64')
  if (iv.length !== IV_LENGTH || tag.length !== TAG_LENGTH) {
    throw new Error('Malformed ciphertext')
  }
  const decipher = createDecipheriv('aes-256-gcm', key, iv, { authTagLength: TAG_LENGTH })
  decipher.setAuthTag(tag)
  if (aad !== undefined) decipher.setAAD(Buffer.from(aad, 'utf8'))
  return Buffer.concat([
    decipher.update(Buffer.from(dataB64, 'base64')),
    decipher.final()
  ]).toString('utf8')
}

function assertKey(key: Buffer): void {
  if (key.length !== KEY_LENGTH) throw new Error('Invalid key length')
}
