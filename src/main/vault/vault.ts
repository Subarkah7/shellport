import { eq } from 'drizzle-orm'
import type { VaultStatus } from '../../shared/vault'
import type { Db } from '../db/client'
import { vaultMeta, type Argon2Params } from '../db/schema'
import { DEFAULT_ARGON2_PARAMS, decrypt, deriveKey, encrypt, generateSalt } from './crypto'

const META_ID = 1
const VAULT_VERSION = 1
const VERIFIER_PLAINTEXT = 'shellport-vault-verifier-v1'

type Listener = (status: VaultStatus) => void

/**
 * Vault master password. Kunci hanya hidup di memori main process selama vault terbuka;
 * yang disimpan di DB hanya salt, parameter Argon2, dan verifier terenkripsi.
 */
export class Vault {
  private key: Buffer | null = null
  private readonly listeners = new Set<Listener>()

  constructor(
    private readonly db: Db,
    private readonly argon2Params: Argon2Params = DEFAULT_ARGON2_PARAMS
  ) {}

  status(): VaultStatus {
    if (this.key) return 'unlocked'
    return this.readMeta() ? 'locked' : 'uninitialized'
  }

  isUnlocked(): boolean {
    return this.key !== null
  }

  /** Membuat vault baru. Hanya boleh sekali; setelah itu vault langsung terbuka. */
  async setup(password: string): Promise<void> {
    if (this.readMeta()) throw new Error('Vault already initialized')
    const salt = generateSalt()
    const key = await deriveKey(password, salt, this.argon2Params)
    this.db
      .insert(vaultMeta)
      .values({
        id: META_ID,
        salt: salt.toString('base64'),
        argon2Params: this.argon2Params,
        verifierEnc: encrypt(key, VERIFIER_PLAINTEXT),
        version: VAULT_VERSION
      })
      .run()
    this.setKey(key)
  }

  /** @returns true jika password benar. Tidak membedakan alasan gagal ke pemanggil. */
  async unlock(password: string): Promise<boolean> {
    const meta = this.readMeta()
    if (!meta) throw new Error('Vault not initialized')
    const key = await deriveKey(password, Buffer.from(meta.salt, 'base64'), meta.argon2Params)
    try {
      if (decrypt(key, meta.verifierEnc) !== VERIFIER_PLAINTEXT) throw new Error('mismatch')
    } catch {
      key.fill(0)
      return false
    }
    this.setKey(key)
    return true
  }

  lock(): void {
    if (!this.key) return
    this.key.fill(0)
    this.key = null
    this.emit()
  }

  encrypt(plaintext: string): string {
    return encrypt(this.requireKey(), plaintext)
  }

  decrypt(payload: string): string {
    return decrypt(this.requireKey(), payload)
  }

  onChange(listener: Listener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private setKey(key: Buffer): void {
    this.key?.fill(0)
    this.key = key
    this.emit()
  }

  private requireKey(): Buffer {
    if (!this.key) throw new Error('Vault is locked')
    return this.key
  }

  private readMeta(): typeof vaultMeta.$inferSelect | undefined {
    return this.db.select().from(vaultMeta).where(eq(vaultMeta.id, META_ID)).get()
  }

  private emit(): void {
    const status = this.status()
    for (const l of this.listeners) l(status)
  }
}
