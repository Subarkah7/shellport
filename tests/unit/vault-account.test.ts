import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { getTableColumns } from 'drizzle-orm'
import type { DbHandle } from '../../src/main/db/client'
import * as schema from '../../src/main/db/schema'
import { hosts, sshKeys, syncConflicts } from '../../src/main/db/schema'
import { HostsRepo } from '../../src/main/db/hosts-repo'
import { KeysRepo } from '../../src/main/keys/keys-repo'
import {
  buildRegistration,
  derivePasswordKeys,
  wrapAk
} from '../../src/main/account/account-crypto'
import { decrypt } from '../../src/main/vault/crypto'
import { Vault, type AccountWrap } from '../../src/main/vault/vault'
import { MIN_KDF, type KdfParams } from '../../src/shared/account'
import { HostInputSchema } from '../../src/shared/hosts'
import { FAST_ARGON2, memoryDb } from '../helpers/db'

const KEY_ENC = readFileSync(resolve(__dirname, '../fixtures/ssh/test_ed25519_enc'), 'utf8')
const KDF: KdfParams = { name: 'argon2id', ...MIN_KDF }

async function account(password = 'password-akun-1'): Promise<{ ak: Buffer; wrap: AccountWrap }> {
  const reg = await buildRegistration('a@example.com', password, KDF)
  return {
    ak: reg.ak,
    wrap: {
      salt: reg.request.salt,
      kdf: reg.request.kdf,
      wrappedAk: reg.request.wrappedAk,
      wrappedAkRecovery: reg.request.wrappedAkRecovery
    }
  }
}

describe('Vault mode akun', () => {
  let h: DbHandle
  let vault: Vault
  beforeEach(() => {
    h = memoryDb()
    vault = new Vault(h.db, FAST_ARGON2)
  })
  afterEach(() => h.close())

  it('vault baru dari akun: unlock offline dengan password akun', async () => {
    const { ak, wrap } = await account()
    vault.createAccountVault(ak, wrap)
    expect(vault.info()).toMatchObject({ mode: 'account', hasRecoveryKey: true })
    expect(vault.accountKey()!.equals(ak)).toBe(true)
    vault.lock()
    expect(await vault.unlock('salah-password-1')).toBe(false)
    expect(await vault.unlock('password-akun-1')).toBe(true)
    expect(await vault.checkAccountPassword('password-akun-1')).toBe(true)
  })

  it('menautkan vault lokal: SEMUA kolom rahasia dienkripsi ulang ke AK, data tetap terbaca', async () => {
    await vault.setup('master-lokal-1')
    const hostsRepo = new HostsRepo(h.db, vault)
    const keysRepo = new KeysRepo(h.db, vault)
    keysRepo.import('kunci', KEY_ENC, 'fixture-pass')
    hostsRepo.upsertHost(
      HostInputSchema.parse({
        label: 'h',
        hostname: 'x',
        username: 'u',
        authType: 'password',
        password: 'pw-ssh'
      })
    )
    h.db
      .insert(syncConflicts)
      .values({
        entityType: 'host',
        entityKey: 'x',
        loser: 'local',
        payloadEnc: vault.encrypt('{"label":"lama"}'),
        createdAt: 1
      })
      .run()

    const { ak, wrap } = await account()
    vault.linkAccount(ak, wrap)
    const k = h.db.select().from(sshKeys).get()!
    const hh = h.db.select().from(hosts).get()!
    const c = h.db.select().from(syncConflicts).get()!
    // Semua bisa dibuka langsung dengan AK (bukan lagi DEK lama).
    expect(decrypt(ak, hh.passwordEnc!)).toBe('pw-ssh')
    expect(decrypt(ak, k.passphraseEnc!)).toBe('fixture-pass')
    expect(decrypt(ak, k.privateKeyEnc)).toContain('PRIVATE KEY')
    expect(decrypt(ak, c.payloadEnc)).toContain('lama')

    vault.lock()
    expect(await vault.unlock('master-lokal-1')).toBe(false)
    expect(await vault.unlock('password-akun-1')).toBe(true)
    expect(vault.decrypt(hh.passwordEnc!)).toBe('pw-ssh')
  })

  it('setiap kolom *_enc di skema tercakup reencryptAll', () => {
    // Bila test ini gagal: tambahkan kolom baru ke src/main/vault/reencrypt.ts (dan test di atas).
    const covered = new Set([
      'hosts.password_enc',
      'ssh_keys.private_key_enc',
      'ssh_keys.passphrase_enc',
      'sync_conflicts.payload_enc',
      'vault_meta.verifier_enc'
    ])
    const found: string[] = []
    for (const t of Object.values(schema)) {
      if (!t || typeof t !== 'object' || !(Symbol.for('drizzle:Name') in t)) continue
      const name = (t as unknown as Record<symbol, string>)[Symbol.for('drizzle:Name')]
      for (const col of Object.values(getTableColumns(t as never)) as { name: string }[]) {
        if (col.name.endsWith('_enc')) found.push(`${name}.${col.name}`)
      }
    }
    expect(found.sort()).toEqual([...covered].sort())
  })

  it('password akun berubah: pembungkus diperbarui; AK lain ditolak', async () => {
    const { ak, wrap } = await account()
    vault.createAccountVault(ak, wrap)
    const salt = Buffer.alloc(16, 7).toString('base64')
    const keys = await derivePasswordKeys('password-akun-2', salt, KDF)
    vault.updateAccountWrap(ak, { salt, kdf: KDF, wrappedAk: wrapAk(keys.wrapKey, ak) })
    vault.lock()
    expect(await vault.unlock('password-akun-1')).toBe(false)
    expect(await vault.unlock('password-akun-2')).toBe(true)

    const other = await account()
    expect(() => vault.updateAccountWrap(other.ak, other.wrap)).toThrow()
  })

  it('updateAccountWrap saat terkunci (recovery) sekaligus membuka vault', async () => {
    const { ak, wrap } = await account()
    vault.createAccountVault(ak, wrap)
    vault.lock()
    vault.updateAccountWrap(ak, wrap)
    expect(vault.isUnlocked()).toBe(true)
  })

  it('lepas dari akun → vault lokal dengan password baru, tanpa enkripsi ulang', async () => {
    const { ak, wrap } = await account()
    vault.createAccountVault(ak, wrap)
    const enc = vault.encrypt('rahasia')
    await vault.convertToLocal('master-lokal-2')
    expect(vault.info()).toMatchObject({ mode: 'local', hasRecoveryKey: false })
    vault.lock()
    expect(await vault.unlock('password-akun-1')).toBe(false)
    expect(await vault.unlock('master-lokal-2')).toBe(true)
    expect(vault.decrypt(enc)).toBe('rahasia')
    expect(vault.accountKey()).toBeNull()
  })

  it('operasi khusus vault lokal ditolak di mode akun', async () => {
    const { ak, wrap } = await account()
    vault.createAccountVault(ak, wrap)
    await expect(vault.changePassword('password-akun-1', 'x-12345678')).rejects.toThrow('account')
    expect(() => vault.setRecoveryKey(Buffer.alloc(16))).toThrow('account')
  })
})
