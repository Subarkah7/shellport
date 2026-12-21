import { createHash, randomUUID } from 'node:crypto'
import { and, eq } from 'drizzle-orm'
import type { HostKeyCheck } from '../../shared/session'
import type { Db } from '../db/client'
import { knownHosts } from '../db/schema'

/** Jenis key dari blob host key SSH (string pertama: uint32 panjang + nama algoritma). */
export function hostKeyType(blob: Buffer): string {
  if (blob.length < 4) throw new Error('Invalid host key')
  const len = blob.readUInt32BE(0)
  if (len <= 0 || len > 64 || blob.length < 4 + len) throw new Error('Invalid host key')
  return blob.subarray(4, 4 + len).toString('ascii')
}

/** Format OpenSSH: `SHA256:<base64 tanpa padding>`. */
export function hostKeyFingerprint(blob: Buffer): string {
  return 'SHA256:' + createHash('sha256').update(blob).digest('base64').replace(/=+$/, '')
}

export interface HostKeyRequest {
  sessionId: string
  hostname: string
  port: number
  keyType: string
  fingerprint: string
  check: HostKeyCheck
  previousFingerprint?: string
}

/** Meminta keputusan pengguna (true = terima). */
export type HostKeyPrompter = (req: HostKeyRequest) => Promise<boolean>

export class KnownHostsRepo {
  constructor(private readonly db: Db) {}

  find(
    hostname: string,
    port: number,
    keyType: string
  ): typeof knownHosts.$inferSelect | undefined {
    return this.db
      .select()
      .from(knownHosts)
      .where(
        and(
          eq(knownHosts.hostname, hostname.toLowerCase()),
          eq(knownHosts.port, port),
          eq(knownHosts.keyType, keyType)
        )
      )
      .get()
  }

  /** Simpan atau ganti fingerprint untuk (hostname, port, keyType). */
  trust(hostname: string, port: number, keyType: string, fingerprint: string): void {
    this.db
      .insert(knownHosts)
      .values({
        id: randomUUID(),
        hostname: hostname.toLowerCase(),
        port,
        keyType,
        fingerprintSha256: fingerprint,
        firstSeenAt: Date.now()
      })
      .onConflictDoUpdate({
        target: [knownHosts.hostname, knownHosts.port, knownHosts.keyType],
        set: { fingerprintSha256: fingerprint, firstSeenAt: Date.now() }
      })
      .run()
  }
}

/**
 * Verifikasi host key terhadap known_hosts:
 * - cocok → lanjut tanpa bertanya
 * - belum dikenal → tanya pengguna; jika diterima, disimpan
 * - berubah → tanya pengguna dengan peringatan; ditolak kecuali diterima eksplisit
 */
export class HostKeyVerifier {
  constructor(
    private readonly repo: KnownHostsRepo,
    private readonly prompt: HostKeyPrompter
  ) {}

  async verify(sessionId: string, hostname: string, port: number, blob: Buffer): Promise<boolean> {
    let keyType: string
    try {
      keyType = hostKeyType(blob)
    } catch {
      return false
    }
    const fingerprint = hostKeyFingerprint(blob)
    const known = this.repo.find(hostname, port, keyType)
    if (known?.fingerprintSha256 === fingerprint) return true

    const accepted = await this.prompt({
      sessionId,
      hostname,
      port,
      keyType,
      fingerprint,
      check: known ? 'changed' : 'new',
      previousFingerprint: known?.fingerprintSha256
    })
    if (accepted) this.repo.trust(hostname, port, keyType, fingerprint)
    return accepted
  }
}
