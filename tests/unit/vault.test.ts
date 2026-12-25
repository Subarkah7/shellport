import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { DbHandle } from '../../src/main/db/client'
import { hosts, sshKeys, vaultMeta } from '../../src/main/db/schema'
import { deriveKey, encrypt, generateSalt } from '../../src/main/vault/crypto'
import { generateRecoveryEntropy } from '../../src/main/vault/recovery-key'
import { Vault } from '../../src/main/vault/vault'
import type { VaultStatus } from '../../src/shared/vault'
import { FAST_ARGON2, memoryDb } from '../helpers/db'

const PASSWORD = 'master-password-1'

describe('Vault', () => {
  let h: DbHandle
  let vault: Vault

  beforeEach(() => {
    h = memoryDb()
    vault = new Vault(h.db, FAST_ARGON2)
  })
  afterEach(() => h.close())

  it('starts uninitialized, then unlocked after setup', async () => {
    expect(vault.status()).toBe('uninitialized')
    await vault.setup(PASSWORD)
    expect(vault.status()).toBe('unlocked')
  })

  it('never stores the password or key in vault_meta', async () => {
    await vault.setup(PASSWORD)
    const row = h.db.select().from(vaultMeta).get()
    expect(row).toBeDefined()
    expect(JSON.stringify(row)).not.toContain(PASSWORD)
    expect(row?.verifierEnc).toMatch(/^v1:/)
    expect(row?.argon2Params).toEqual(FAST_ARGON2)
    expect(row?.version).toBe(2)
    expect(row?.dekWrappedPw).toMatch(/^v1:/)
    expect(row?.dekWrappedRec).toBeNull()
    expect(vault.info()).toEqual({
      version: 2,
      mode: 'local',
      hasRecoveryKey: false,
      recoveryCreatedAt: null
    })
  })

  it('refuses a second setup', async () => {
    await vault.setup(PASSWORD)
    await expect(vault.setup('another-password')).rejects.toThrow('already initialized')
  })

  it('unlocks with the correct password and rejects a wrong one', async () => {
    await vault.setup(PASSWORD)
    vault.lock()
    expect(vault.status()).toBe('locked')

    expect(await vault.unlock('wrong-password')).toBe(false)
    expect(vault.status()).toBe('locked')

    expect(await vault.unlock(PASSWORD)).toBe(true)
    expect(vault.status()).toBe('unlocked')
  })

  it('keeps data readable across a fresh Vault instance (app restart)', async () => {
    await vault.setup(PASSWORD)
    const enc = vault.encrypt('ssh-password')
    const restarted = new Vault(h.db, FAST_ARGON2)
    expect(restarted.status()).toBe('locked')
    expect(await restarted.unlock(PASSWORD)).toBe(true)
    expect(restarted.decrypt(enc)).toBe('ssh-password')
  })

  it('refuses to encrypt/decrypt while locked', async () => {
    await vault.setup(PASSWORD)
    const enc = vault.encrypt('x')
    vault.lock()
    expect(() => vault.encrypt('x')).toThrow('locked')
    expect(() => vault.decrypt(enc)).toThrow('locked')
  })

  it('emits status changes to listeners', async () => {
    const seen: VaultStatus[] = []
    const off = vault.onChange((s) => seen.push(s))
    await vault.setup(PASSWORD)
    vault.lock()
    vault.lock() // no-op saat sudah terkunci
    off()
    await vault.unlock(PASSWORD)
    expect(seen).toEqual(['unlocked', 'locked'])
  })
})

/** Simpan satu host + key terenkripsi; kembalikan ciphertext-nya untuk dibandingkan. */
function seedSecrets(h: DbHandle, vault: Vault): { pw: string; pk: string } {
  const pk = vault.encrypt('-----BEGIN OPENSSH PRIVATE KEY-----')
  const pw = vault.encrypt('ssh-password')
  h.db
    .insert(sshKeys)
    .values({
      id: 'k1',
      label: 'k',
      type: 'ed25519',
      publicKey: 'p',
      fingerprint: 'f',
      privateKeyEnc: pk
    })
    .run()
  h.db
    .insert(hosts)
    .values({
      id: 'h1',
      label: 'h',
      hostname: 'x',
      username: 'u',
      authType: 'password',
      passwordEnc: pw
    })
    .run()
  return { pw, pk }
}

function storedSecrets(h: DbHandle): { pw: string | null; pk: string } {
  return {
    pw: h.db.select().from(hosts).get()!.passwordEnc,
    pk: h.db.select().from(sshKeys).get()!.privateKeyEnc
  }
}

describe('Vault v2', () => {
  let h: DbHandle
  let vault: Vault

  beforeEach(async () => {
    h = memoryDb()
    vault = new Vault(h.db, FAST_ARGON2)
    await vault.setup(PASSWORD)
  })
  afterEach(() => h.close())

  it('ganti master password tidak mengubah ciphertext data', async () => {
    const before = seedSecrets(h, vault)
    expect(await vault.changePassword('salah', 'new-password-1')).toBe(false)
    expect(await vault.changePassword(PASSWORD, 'new-password-1')).toBe(true)
    expect(storedSecrets(h)).toEqual(before)

    vault.lock()
    expect(await vault.unlock(PASSWORD)).toBe(false)
    expect(await vault.unlock('new-password-1')).toBe(true)
    expect(vault.decrypt(before.pw)).toBe('ssh-password')
  })

  it('ganti password butuh vault terbuka', async () => {
    vault.lock()
    await expect(vault.changePassword(PASSWORD, 'new-password-1')).rejects.toThrow('locked')
  })

  it('recovery key membuka vault, memaksa password baru, data utuh', async () => {
    const before = seedSecrets(h, vault)
    const rk = generateRecoveryEntropy()
    vault.setRecoveryKey(rk, 1234)
    expect(vault.info()).toEqual({
      version: 2,
      mode: 'local',
      hasRecoveryKey: true,
      recoveryCreatedAt: 1234
    })
    vault.lock()

    expect(await vault.recover(generateRecoveryEntropy(), 'new-password-1')).toBe(false)
    expect(vault.status()).toBe('locked')

    expect(await vault.recover(rk, 'new-password-1')).toBe(true)
    expect(vault.status()).toBe('unlocked')
    expect(vault.decrypt(before.pk)).toBe('-----BEGIN OPENSSH PRIVATE KEY-----')
    expect(storedSecrets(h)).toEqual(before)

    vault.lock()
    expect(await vault.unlock(PASSWORD)).toBe(false)
    expect(await vault.unlock('new-password-1')).toBe(true)
  })

  it('recovery key tetap berlaku setelah ganti password; key baru menggantikan yang lama', async () => {
    const rk1 = generateRecoveryEntropy()
    vault.setRecoveryKey(rk1)
    await vault.changePassword(PASSWORD, 'new-password-1')
    const rk2 = generateRecoveryEntropy()
    vault.setRecoveryKey(rk2)
    vault.lock()
    expect(await vault.recover(rk1, 'pw-ketiga-123')).toBe(false)
    expect(await vault.recover(rk2, 'pw-ketiga-123')).toBe(true)
  })

  it('tanpa recovery key, recover selalu gagal', async () => {
    vault.lock()
    expect(await vault.recover(generateRecoveryEntropy(), 'new-password-1')).toBe(false)
  })

  it('setRecoveryKey butuh vault terbuka', () => {
    vault.lock()
    expect(() => vault.setRecoveryKey(generateRecoveryEntropy())).toThrow('locked')
  })

  it('tidak menyimpan recovery key mentah di vault_meta', () => {
    const rk = generateRecoveryEntropy()
    vault.setRecoveryKey(rk)
    const row = JSON.stringify(h.db.select().from(vaultMeta).get())
    expect(row).not.toContain(rk.toString('base64'))
    expect(row).not.toContain(rk.toString('hex'))
  })
})

describe('Vault migrasi v1 → v2', () => {
  let h: DbHandle
  /** Kunci v1 = Argon2id(password, salt); dipakai langsung untuk mengenkripsi data. */
  let v1Key: Buffer

  beforeEach(async () => {
    h = memoryDb()
    // Bentuk persis vault_meta v1 (sebelum M10): kolom v2 null, verifier dienkripsi kunci v1.
    const salt = generateSalt()
    v1Key = await deriveKey(PASSWORD, salt, FAST_ARGON2)
    h.db
      .insert(vaultMeta)
      .values({
        id: 1,
        salt: salt.toString('base64'),
        argon2Params: FAST_ARGON2,
        verifierEnc: encrypt(v1Key, 'shellport-vault-verifier-v1'),
        version: 1
      })
      .run()
    h.db
      .insert(hosts)
      .values({
        id: 'h1',
        label: 'h',
        hostname: 'x',
        username: 'u',
        authType: 'password',
        passwordEnc: encrypt(v1Key, 'ssh-password')
      })
      .run()
  })
  afterEach(() => h.close())

  it('password salah tidak memigrasi', async () => {
    const vault = new Vault(h.db, FAST_ARGON2)
    expect(vault.info()?.version).toBe(1)
    expect(await vault.unlock('wrong-password')).toBe(false)
    expect(h.db.select().from(vaultMeta).get()?.version).toBe(1)
  })

  it('unlock pertama memigrasi tanpa mengenkripsi ulang data', async () => {
    const before = h.db.select().from(hosts).get()!.passwordEnc!
    const vault = new Vault(h.db, FAST_ARGON2)
    expect(await vault.unlock(PASSWORD)).toBe(true)

    const meta = h.db.select().from(vaultMeta).get()!
    expect(meta.version).toBe(2)
    expect(meta.dekWrappedPw).toMatch(/^v1:/)
    expect(vault.info()?.hasRecoveryKey).toBe(false)
    expect(h.db.select().from(hosts).get()!.passwordEnc).toBe(before)
    expect(vault.decrypt(before)).toBe('ssh-password')

    // Setelah restart, unlock memakai jalur v2 dan data tetap terbaca.
    const restarted = new Vault(h.db, FAST_ARGON2)
    expect(await restarted.unlock('wrong-password')).toBe(false)
    expect(await restarted.unlock(PASSWORD)).toBe(true)
    expect(restarted.decrypt(before)).toBe('ssh-password')
  })

  it('setelah migrasi, recovery key dan ganti password berfungsi', async () => {
    const vault = new Vault(h.db, FAST_ARGON2)
    await vault.unlock(PASSWORD)
    const rk = generateRecoveryEntropy()
    vault.setRecoveryKey(rk)
    expect(await vault.changePassword(PASSWORD, 'new-password-1')).toBe(true)
    vault.lock()
    expect(await vault.recover(rk, 'pw-ketiga-123')).toBe(true)
    expect(vault.decrypt(h.db.select().from(hosts).get()!.passwordEnc!)).toBe('ssh-password')
  })
})
