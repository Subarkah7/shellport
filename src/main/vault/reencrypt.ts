import { eq, isNotNull } from 'drizzle-orm'
import type { Db } from '../db/client'
import { hosts, sshKeys, syncConflicts } from '../db/schema'
import { decrypt, encrypt } from './crypto'

/**
 * Enkripsi ulang SEMUA kolom rahasia dari satu kunci data ke kunci lain (dipakai saat menautkan
 * vault ke akun: DEK lokal → AK). Panggil di dalam transaksi. Kolom `*_enc` baru WAJIB ditambahkan
 * di sini (lihat test vault-account.test.ts).
 */
export function reencryptAll(db: Db, from: Buffer, to: Buffer): number {
  const re = (v: string): string => encrypt(to, decrypt(from, v))
  let n = 0
  for (const h of db
    .select({ id: hosts.id, v: hosts.passwordEnc })
    .from(hosts)
    .where(isNotNull(hosts.passwordEnc))
    .all()) {
    db.update(hosts)
      .set({ passwordEnc: re(h.v!) })
      .where(eq(hosts.id, h.id))
      .run()
    n++
  }
  for (const k of db.select().from(sshKeys).all()) {
    db.update(sshKeys)
      .set({
        privateKeyEnc: re(k.privateKeyEnc),
        passphraseEnc: k.passphraseEnc === null ? null : re(k.passphraseEnc)
      })
      .where(eq(sshKeys.id, k.id))
      .run()
    n++
  }
  for (const c of db
    .select({ id: syncConflicts.id, v: syncConflicts.payloadEnc })
    .from(syncConflicts)
    .all()) {
    db.update(syncConflicts)
      .set({ payloadEnc: re(c.v) })
      .where(eq(syncConflicts.id, c.id))
      .run()
    n++
  }
  return n
}
