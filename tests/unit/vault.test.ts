import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { DbHandle } from '../../src/main/db/client'
import { vaultMeta } from '../../src/main/db/schema'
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
