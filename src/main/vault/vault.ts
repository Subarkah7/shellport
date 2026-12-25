import { randomBytes, timingSafeEqual } from 'node:crypto'
import { eq } from 'drizzle-orm'
import type { VaultInfo, VaultStatus } from '../../shared/vault'
import type { Db } from '../db/client'
import { vaultMeta, type Argon2Params } from '../db/schema'
import {
  DEFAULT_ARGON2_PARAMS,
  KEY_LENGTH,
  decrypt,
  deriveKey,
  encrypt,
  generateSalt
} from './crypto'
import { recoveryKek } from './recovery-key'
import { reencryptAll } from './reencrypt'
import { derivePasswordKeys, unwrapAk } from '../account/account-crypto'
import type { KdfParams } from '../../shared/account'

/** Bagian akun yang disimpan di vault_meta saat mode `account`. */
export interface AccountWrap {
  salt: string
  kdf: KdfParams
  wrappedAk: string
  wrappedAkRecovery?: string
}

const META_ID = 1
const VAULT_VERSION = 2
const VERIFIER_PLAINTEXT = 'shellport-vault-verifier-v1'

type Listener = (status: VaultStatus) => void
type Meta = typeof vaultMeta.$inferSelect

/**
 * Vault master password (v2, docs/SYNC-PLAN.md › M10).
 *
 * Data dienkripsi dengan DEK acak. DEK disimpan terbungkus (AES-GCM) oleh:
 * - kunci dari master password (Argon2id + salt), dan
 * - opsional kunci dari recovery key (HKDF).
 * Ganti password / recovery hanya membungkus ulang DEK; ciphertext data tidak berubah.
 * DEK hanya hidup di memori main process selama vault terbuka.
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

  info(): VaultInfo | null {
    const meta = this.readMeta()
    if (!meta) return null
    return {
      version: meta.version,
      mode: meta.mode,
      hasRecoveryKey: meta.version >= 2 && meta.dekWrappedRec !== null,
      recoveryCreatedAt: meta.recoveryCreatedAt
    }
  }

  /** Membuat vault baru (tanpa recovery key; dibuat terpisah). Setelah itu vault terbuka. */
  async setup(password: string): Promise<void> {
    if (this.readMeta()) throw new Error('Vault already initialized')
    const dek = randomBytes(KEY_LENGTH)
    const wrapped = await this.wrapWithPassword(dek, password)
    this.db
      .insert(vaultMeta)
      .values({
        id: META_ID,
        ...wrapped,
        verifierEnc: encrypt(dek, VERIFIER_PLAINTEXT),
        version: VAULT_VERSION,
        dekWrappedRec: null,
        recoveryCreatedAt: null
      })
      .run()
    this.setKey(dek)
  }

  /**
   * @returns true jika password benar. Tidak membedakan alasan gagal ke pemanggil.
   * Vault v1 dimigrasi ke v2 di sini (kunci v1 menjadi DEK, data tidak dienkripsi ulang).
   */
  async unlock(password: string): Promise<boolean> {
    const meta = this.readMeta()
    if (!meta) throw new Error('Vault not initialized')
    if (meta.mode === 'account') {
      const ak = await this.unwrapAccount(meta, password)
      if (!ak) return false
      this.setKey(ak)
      return true
    }
    const dek = meta.version >= 2 ? await this.unwrapPassword(meta, password) : null
    const key = dek ?? (meta.version < 2 ? await this.unlockV1(meta, password) : null)
    if (!key) return false
    if (meta.version < 2) await this.migrateV1(key, password)
    this.setKey(key)
    return true
  }

  /** @returns false jika password lama salah. */
  async changePassword(current: string, next: string): Promise<boolean> {
    const dek = this.requireKey()
    const meta = this.requireMeta()
    if (meta.mode === 'account')
      throw new Error('Account vault: change the password via the account')
    const check = await this.unwrapPassword(meta, current)
    if (!check || !timingSafeEqual(check, dek)) {
      check?.fill(0)
      return false
    }
    check.fill(0)
    const wrapped = await this.wrapWithPassword(dek, next)
    this.db.update(vaultMeta).set(wrapped).where(eq(vaultMeta.id, META_ID)).run()
    return true
  }

  /** Pasang recovery key baru (menggantikan yang lama). Vault harus terbuka. */
  setRecoveryKey(entropy: Buffer, now = Date.now()): void {
    const dek = this.requireKey()
    if (this.requireMeta().mode === 'account')
      throw new Error('Account vault: use the account recovery key')
    const kek = recoveryKek(entropy)
    try {
      this.db
        .update(vaultMeta)
        .set({ dekWrappedRec: wrapKey(kek, dek), recoveryCreatedAt: now })
        .where(eq(vaultMeta.id, META_ID))
        .run()
    } finally {
      kek.fill(0)
    }
  }

  /**
   * Buka vault dengan recovery key dan langsung set master password baru.
   * @returns false jika recovery key tidak cocok atau vault belum punya recovery key.
   */
  async recover(entropy: Buffer, newPassword: string): Promise<boolean> {
    const meta = this.readMeta()
    if (!meta) throw new Error('Vault not initialized')
    if (meta.version < 2 || !meta.dekWrappedRec || meta.mode === 'account') return false
    const kek = recoveryKek(entropy)
    const dek = unwrapKey(kek, meta.dekWrappedRec)
    kek.fill(0)
    if (!dek || !verifies(dek, meta.verifierEnc)) {
      dek?.fill(0)
      return false
    }
    const wrapped = await this.wrapWithPassword(dek, newPassword)
    this.db.update(vaultMeta).set(wrapped).where(eq(vaultMeta.id, META_ID)).run()
    this.setKey(dek)
    return true
  }

  // ── Mode akun (M13) ────────────────────────────────────────────────────────

  /** Vault baru langsung dari akun (perangkat baru, belum ada vault lokal). */
  createAccountVault(ak: Buffer, wrap: AccountWrap, now = Date.now()): void {
    if (this.readMeta()) throw new Error('Vault already initialized')
    this.db
      .insert(vaultMeta)
      .values({ id: META_ID, version: VAULT_VERSION, ...this.accountColumns(ak, wrap, now) })
      .run()
    this.setKey(Buffer.from(ak))
  }

  /**
   * Tautkan vault lokal yang terbuka ke akun: semua kolom rahasia dienkripsi ulang dari DEK lama
   * ke AK dalam satu transaksi, lalu master password = password akun.
   */
  linkAccount(ak: Buffer, wrap: AccountWrap, now = Date.now()): void {
    const dek = this.requireKey()
    const next = Buffer.from(ak)
    this.db.transaction((tx) => {
      const txDb = tx as unknown as Db
      if (!dek.equals(next)) reencryptAll(txDb, dek, next)
      tx.update(vaultMeta)
        .set(this.accountColumns(next, wrap, now))
        .where(eq(vaultMeta.id, META_ID))
        .run()
    })
    this.setKey(next)
  }

  /** Password akun berubah (di perangkat ini / lain, atau lewat recovery): perbarui pembungkus AK. */
  updateAccountWrap(ak: Buffer, wrap: AccountWrap): void {
    const meta = this.readMeta()
    if (!meta || meta.mode !== 'account') throw new Error('Not an account vault')
    if (!verifies(ak, meta.verifierEnc)) throw new Error('Account key does not match this vault')
    this.db
      .update(vaultMeta)
      .set({
        salt: wrap.salt,
        argon2Params: kdfToArgon2(wrap.kdf),
        dekWrappedPw: wrap.wrappedAk,
        ...(wrap.wrappedAkRecovery
          ? { dekWrappedRec: wrap.wrappedAkRecovery, recoveryCreatedAt: Date.now() }
          : {})
      })
      .where(eq(vaultMeta.id, META_ID))
      .run()
    if (!this.key) this.setKey(Buffer.from(ak))
  }

  /** Lepas dari akun: AK tetap menjadi DEK, dibungkus ulang dengan password lokal (tanpa enkripsi ulang). */
  async convertToLocal(password: string): Promise<void> {
    const dek = this.requireKey()
    const wrapped = await this.wrapWithPassword(dek, password)
    this.db
      .update(vaultMeta)
      .set({ ...wrapped, mode: 'local', dekWrappedRec: null, recoveryCreatedAt: null })
      .where(eq(vaultMeta.id, META_ID))
      .run()
  }

  /** Kunci data akun untuk sync (salinan; hanya main process, hanya mode akun). */
  accountKey(): Buffer | null {
    if (!this.key || this.readMeta()?.mode !== 'account') return null
    return Buffer.from(this.key)
  }

  /** Cek password akun terhadap vault lokal (tanpa jaringan). */
  async checkAccountPassword(password: string): Promise<boolean> {
    const meta = this.readMeta()
    if (!meta || meta.mode !== 'account') return false
    const ak = await this.unwrapAccount(meta, password)
    ak?.fill(0)
    return !!ak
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

  // ── internal ───────────────────────────────────────────────────────────────

  private async wrapWithPassword(
    dek: Buffer,
    password: string
  ): Promise<{ salt: string; argon2Params: Argon2Params; dekWrappedPw: string }> {
    const salt = generateSalt()
    const kek = await deriveKey(password, salt, this.argon2Params)
    try {
      return {
        salt: salt.toString('base64'),
        argon2Params: this.argon2Params,
        dekWrappedPw: wrapKey(kek, dek)
      }
    } finally {
      kek.fill(0)
    }
  }

  private async unwrapPassword(meta: Meta, password: string): Promise<Buffer | null> {
    if (!meta.dekWrappedPw) return null
    const kek = await deriveKey(password, Buffer.from(meta.salt, 'base64'), meta.argon2Params)
    const dek = unwrapKey(kek, meta.dekWrappedPw)
    kek.fill(0)
    if (dek && verifies(dek, meta.verifierEnc)) return dek
    dek?.fill(0)
    return null
  }

  private accountColumns(
    ak: Buffer,
    wrap: AccountWrap,
    now: number
  ): Omit<typeof vaultMeta.$inferInsert, 'id' | 'version'> {
    return {
      mode: 'account',
      salt: wrap.salt,
      argon2Params: kdfToArgon2(wrap.kdf),
      verifierEnc: encrypt(ak, VERIFIER_PLAINTEXT),
      dekWrappedPw: wrap.wrappedAk,
      dekWrappedRec: wrap.wrappedAkRecovery ?? null,
      recoveryCreatedAt: wrap.wrappedAkRecovery ? now : null
    }
  }

  private async unwrapAccount(meta: Meta, password: string): Promise<Buffer | null> {
    if (!meta.dekWrappedPw) return null
    const keys = await derivePasswordKeys(password, meta.salt, {
      name: 'argon2id',
      ...meta.argon2Params
    })
    try {
      const ak = unwrapAk(keys.wrapKey, meta.dekWrappedPw)
      if (verifies(ak, meta.verifierEnc)) return ak
      ak.fill(0)
      return null
    } catch {
      return null
    } finally {
      keys.wrapKey.fill(0)
      keys.authKey.fill(0)
    }
  }

  private async unlockV1(meta: Meta, password: string): Promise<Buffer | null> {
    const key = await deriveKey(password, Buffer.from(meta.salt, 'base64'), meta.argon2Params)
    if (verifies(key, meta.verifierEnc)) return key
    key.fill(0)
    return null
  }

  /** v1 → v2: kunci v1 dipakai sebagai DEK, dibungkus dengan salt baru. Satu UPDATE (atomik). */
  private async migrateV1(dek: Buffer, password: string): Promise<void> {
    const wrapped = await this.wrapWithPassword(dek, password)
    this.db
      .update(vaultMeta)
      .set({ ...wrapped, version: VAULT_VERSION, dekWrappedRec: null, recoveryCreatedAt: null })
      .where(eq(vaultMeta.id, META_ID))
      .run()
  }

  private setKey(key: Buffer): void {
    if (this.key && this.key !== key) this.key.fill(0)
    this.key = key
    this.emit()
  }

  private requireKey(): Buffer {
    if (!this.key) throw new Error('Vault is locked')
    return this.key
  }

  private requireMeta(): Meta {
    const meta = this.readMeta()
    if (!meta || meta.version < 2) throw new Error('Vault v2 required')
    return meta
  }

  private readMeta(): Meta | undefined {
    return this.db.select().from(vaultMeta).where(eq(vaultMeta.id, META_ID)).get()
  }

  private emit(): void {
    const status = this.status()
    for (const l of this.listeners) l(status)
  }
}

function kdfToArgon2(kdf: KdfParams): Argon2Params {
  return { memoryCost: kdf.memoryCost, timeCost: kdf.timeCost, parallelism: kdf.parallelism }
}

function wrapKey(kek: Buffer, dek: Buffer): string {
  return encrypt(kek, dek.toString('base64'))
}

/** null bila kunci pembungkus salah atau data diubah (tag GCM). */
function unwrapKey(kek: Buffer, wrapped: string): Buffer | null {
  try {
    const dek = Buffer.from(decrypt(kek, wrapped), 'base64')
    return dek.length === KEY_LENGTH ? dek : null
  } catch {
    return null
  }
}

function verifies(key: Buffer, verifierEnc: string): boolean {
  try {
    return decrypt(key, verifierEnc) === VERIFIER_PLAINTEXT
  } catch {
    return false
  }
}
