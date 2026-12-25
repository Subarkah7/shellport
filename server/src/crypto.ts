import { createHash, createHmac, randomBytes } from 'node:crypto'
import argon2 from 'argon2'
import type { KdfParams } from '../../src/shared/account'

/**
 * authKey & recoveryAuth sudah berentropi tinggi (turunan Argon2/HKDF di client), tapi tetap
 * di-hash Argon2id di server agar dump DB tidak bisa langsung dipakai untuk login.
 */
const SERVER_ARGON2 = {
  type: argon2.argon2id,
  memoryCost: 19 * 1024,
  timeCost: 2,
  parallelism: 1
} as const

export function hashSecret(b64: string): Promise<string> {
  return argon2.hash(Buffer.from(b64, 'base64'), SERVER_ARGON2)
}

export async function verifySecret(hash: string, b64: string): Promise<boolean> {
  try {
    return await argon2.verify(hash, Buffer.from(b64, 'base64'))
  } catch {
    return false
  }
}

let dummyHash: Promise<string> | null = null
/** Verifikasi palsu agar waktu respons email tak terdaftar sama dengan password salah. */
export async function dummyVerify(b64: string): Promise<void> {
  dummyHash ??= hashSecret(randomBytes(32).toString('base64'))
  await verifySecret(await dummyHash, b64)
}

/** Token opak (access/refresh/verifikasi). Hanya hash SHA-256 yang disimpan. */
export function newToken(): string {
  return randomBytes(32).toString('base64url')
}

export function tokenHash(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

/** KDF default client (sama dengan DEFAULT_ACCOUNT_KDF) — dipakai untuk prelogin palsu. */
export const DEFAULT_KDF: KdfParams = {
  name: 'argon2id',
  memoryCost: 64 * 1024,
  timeCost: 3,
  parallelism: 1
}

/** Salt palsu yang konsisten untuk email tak terdaftar (mencegah enumerasi email). */
export function fakeSalt(secret: string, email: string): string {
  return createHmac('sha256', secret)
    .update(`prelogin\n${email}`)
    .digest()
    .subarray(0, 16)
    .toString('base64')
}
