import { randomUUID } from 'node:crypto'
import { eq, sql } from 'drizzle-orm'
import type { KeySummary, KeyUsage } from '../../shared/keys'
import type { Db } from '../db/client'
import { hosts, sshKeys } from '../db/schema'
import {
  generatePrivateKey,
  KeyImportError,
  parsePrivateKey,
  type GeneratedKeyType,
  type ParsedPrivateKey
} from './parse'

export interface SecretCipher {
  encrypt: (plaintext: string) => string
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

export class KeysRepo {
  constructor(
    private readonly db: Db,
    private readonly cipher: SecretCipher
  ) {}

  list(): KeySummary[] {
    const counts = new Map(
      this.db
        .select({ keyId: hosts.keyId, n: sql<number>`count(*)` })
        .from(hosts)
        .where(sql`${hosts.keyId} is not null`)
        .groupBy(hosts.keyId)
        .all()
        .map((r) => [r.keyId, r.n])
    )
    return this.db
      .select()
      .from(sshKeys)
      .all()
      .map((k) => ({
        id: k.id,
        label: k.label,
        type: k.type,
        fingerprint: k.fingerprint,
        publicKey: k.publicKey,
        hasPassphrase: k.passphraseEnc !== null,
        hostCount: counts.get(k.id) ?? 0,
        createdAt: k.createdAt
      }))
      .sort((a, b) => collator.compare(a.label, b.label))
  }

  get(id: string): KeySummary | undefined {
    return this.list().find((k) => k.id === id)
  }

  /** Import dari teks key. Melempar KeyImportError (kode + pesan untuk UI). */
  import(label: string, text: string, passphrase?: string): KeySummary {
    return this.save(label, parsePrivateKey(text, passphrase))
  }

  async generate(label: string, type: GeneratedKeyType): Promise<KeySummary> {
    return this.save(label, await generatePrivateKey(type, label.replace(/\s+/g, '-')))
  }

  rename(id: string, label: string): void {
    this.db.update(sshKeys).set({ label }).where(eq(sshKeys.id, id)).run()
  }

  /** Host yang memakai key ini (untuk konfirmasi hapus). */
  usage(id: string): KeyUsage[] {
    return this.db
      .select({ id: hosts.id, label: hosts.label })
      .from(hosts)
      .where(eq(hosts.keyId, id))
      .all()
      .sort((a, b) => collator.compare(a.label, b.label))
  }

  /** Host yang memakai key ini kehilangan referensinya (FK ON DELETE SET NULL). */
  delete(id: string): void {
    this.db.delete(sshKeys).where(eq(sshKeys.id, id)).run()
  }

  private save(label: string, key: ParsedPrivateKey): KeySummary {
    const existing = this.db
      .select({ label: sshKeys.label })
      .from(sshKeys)
      .where(eq(sshKeys.fingerprint, key.fingerprint))
      .get()
    if (existing) {
      throw new KeyImportError(
        'duplicate',
        `Key ini sudah ada di Keychain sebagai "${existing.label}"`
      )
    }
    const id = randomUUID()
    this.db
      .insert(sshKeys)
      .values({
        id,
        label,
        type: key.type,
        publicKey: key.publicKey,
        fingerprint: key.fingerprint,
        privateKeyEnc: this.cipher.encrypt(key.privateKey),
        passphraseEnc: key.passphrase ? this.cipher.encrypt(key.passphrase) : null,
        createdAt: Date.now()
      })
      .run()
    return this.get(id) as KeySummary
  }
}
