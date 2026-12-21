import { eq } from 'drizzle-orm'
import type { Db } from '../db/client'
import { hosts, sshKeys } from '../db/schema'

/** Error yang pesannya aman ditampilkan ke pengguna. */
export class SessionError extends Error {}

export type TargetAuth =
  | { type: 'password'; password: string }
  | { type: 'key'; privateKey: string; passphrase?: string }
  | { type: 'agent'; agent: string }

/** Semua yang dibutuhkan untuk membuka koneksi. Hanya hidup di main process. */
export interface ConnectTarget {
  hostId: string
  hostname: string
  port: number
  username: string
  auth: TargetAuth
}

export interface SecretDecryptor {
  decrypt: (payload: string) => string
}

/** Lokasi SSH agent default per platform. */
export function defaultAgent(): string | undefined {
  if (process.platform === 'win32') return 'pageant'
  return process.env['SSH_AUTH_SOCK'] || undefined
}

/**
 * Menyusun target koneksi dari host tersimpan, mendekripsi rahasia lewat vault.
 * @param oneTimePassword password yang diketik pengguna saat connect (tidak disimpan).
 */
export function resolveTarget(
  db: Db,
  secrets: SecretDecryptor,
  hostId: string,
  oneTimePassword?: string
): ConnectTarget {
  const host = db.select().from(hosts).where(eq(hosts.id, hostId)).get()
  if (!host) throw new SessionError('Host tidak ditemukan')
  if (host.jumpHostId) {
    throw new SessionError('Koneksi lewat jump host belum didukung di versi ini')
  }

  const base = {
    hostId: host.id,
    hostname: host.hostname.replace(/^\[(.*)\]$/, '$1'),
    port: host.port,
    username: host.username
  }

  switch (host.authType) {
    case 'password': {
      const password =
        oneTimePassword ?? (host.passwordEnc ? secrets.decrypt(host.passwordEnc) : undefined)
      if (password === undefined) throw new SessionError('Password diperlukan')
      return { ...base, auth: { type: 'password', password } }
    }
    case 'key': {
      if (!host.keyId) throw new SessionError('Host ini belum memilih SSH key')
      const key = db.select().from(sshKeys).where(eq(sshKeys.id, host.keyId)).get()
      if (!key) throw new SessionError('SSH key tidak ditemukan')
      return {
        ...base,
        auth: {
          type: 'key',
          privateKey: secrets.decrypt(key.privateKeyEnc),
          passphrase: key.passphraseEnc ? secrets.decrypt(key.passphraseEnc) : undefined
        }
      }
    }
    case 'agent': {
      const agent = defaultAgent()
      if (!agent) throw new SessionError('SSH agent tidak ditemukan (SSH_AUTH_SOCK kosong)')
      return { ...base, auth: { type: 'agent', agent } }
    }
  }
}
