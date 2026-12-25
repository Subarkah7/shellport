import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import type { DbHandle } from '../../src/main/db/client'
import { ForwardsRepo } from '../../src/main/db/forwards-repo'
import { HostsRepo } from '../../src/main/db/hosts-repo'
import { SnippetsRepo } from '../../src/main/db/snippets-repo'
import { readAppSettings, updateAppSettings } from '../../src/main/db/app-settings'
import { hosts as hostsTable, knownHosts, sshKeys } from '../../src/main/db/schema'
import { KeysRepo } from '../../src/main/keys/keys-repo'
import { KnownHostsRepo } from '../../src/main/ssh/hostkey'
import {
  TransferError,
  applyImport,
  collectPayload,
  decryptExport,
  encryptExport,
  planImport
} from '../../src/main/vault/transfer'
import { Vault } from '../../src/main/vault/vault'
import { ForwardInputSchema } from '../../src/shared/forwards'
import { SnippetInputSchema } from '../../src/shared/snippets'
import { FAST_ARGON2, memoryDb } from '../helpers/db'

const KEY_ENC = readFileSync(resolve(__dirname, '../fixtures/ssh/test_ed25519_enc'), 'utf8')
const KEY_PLAIN = readFileSync(resolve(__dirname, '../fixtures/ssh/test_ed25519'), 'utf8')
const EXPORT_PW = 'export-password-1'

interface Device {
  h: DbHandle
  vault: Vault
  hosts: HostsRepo
  keys: KeysRepo
}

async function device(masterPassword: string): Promise<Device> {
  const h = memoryDb()
  const vault = new Vault(h.db, FAST_ARGON2)
  await vault.setup(masterPassword)
  return { h, vault, hosts: new HostsRepo(h.db, vault), keys: new KeysRepo(h.db, vault) }
}

let macbook: Device
let macmini: Device

/** Isi "MacBook" dengan data lengkap. */
function seed(d: Device): { bastionId: string; appId: string } {
  const g = d.hosts.createGroup('Production', '#22c55e')
  const key = d.keys.import('kerja', KEY_ENC, 'fixture-pass')
  const bastion = d.hosts.upsertHost({
    label: 'bastion',
    hostname: '203.0.113.10',
    port: 22,
    username: 'ops',
    authType: 'key',
    keyId: key.id,
    jumpHostId: null,
    groupId: g.id,
    tags: ['prod'],
    color: null
  })
  const app = d.hosts.upsertHost({
    label: 'app',
    hostname: '10.0.0.20',
    port: 2222,
    username: 'deploy',
    authType: 'password',
    password: 'rahasia-server-🔑',
    keyId: null,
    jumpHostId: bastion.id,
    groupId: g.id,
    tags: [],
    color: '#3b82f6'
  })
  new KnownHostsRepo(d.h.db).trust('203.0.113.10', 22, 'ssh-ed25519', 'SHA256:bastionFP')
  new ForwardsRepo(d.h.db).upsert(
    ForwardInputSchema.parse({
      hostId: app.id,
      label: 'db',
      type: 'local',
      bindPort: 5432,
      destHost: 'db.internal',
      destPort: 5432
    })
  )
  new SnippetsRepo(d.h.db).upsert(
    SnippetInputSchema.parse({ label: 'disk', command: 'df -h {{path}}' })
  )
  updateAppSettings(d.h.db, { terminal: { theme: 'nord', fontSize: 15 }, autoLockMinutes: 30 })
  return { bastionId: bastion.id, appId: app.id }
}

async function exportFrom(d: Device, includeSettings = true): Promise<string> {
  return encryptExport(
    collectPayload(d.h.db, d.vault, '0.1.0', includeSettings),
    EXPORT_PW,
    FAST_ARGON2
  )
}

beforeEach(async () => {
  macbook = await device('master-macbook')
  macmini = await device('master-macmini-beda')
})
afterEach(() => {
  macbook.h.close()
  macmini.h.close()
})

describe('vault export/import', () => {
  it('moves everything to another device with a different master password', async () => {
    const { appId, bastionId } = seed(macbook)
    const file = await exportFrom(macbook)
    const payload = await decryptExport(file, EXPORT_PW)

    const plan = planImport(macmini.h.db, payload)
    expect(plan.counts).toEqual({
      groups: { added: 1, updated: 0, skipped: 0 },
      keys: { added: 1, updated: 0, skipped: 0 },
      hosts: { added: 2, updated: 0, skipped: 0 },
      knownHosts: { added: 1, updated: 0, skipped: 0 },
      forwards: { added: 1, updated: 0, skipped: 0 },
      snippets: { added: 1, updated: 0, skipped: 0 }
    })
    applyImport(macmini.h.db, macmini.vault, payload, true)

    // Id dipertahankan (pondasi sync), relasi utuh.
    const app = macmini.hosts.getHost(appId)!
    expect(app).toMatchObject({
      label: 'app',
      port: 2222,
      jumpHostId: bastionId,
      hasPassword: true,
      color: '#3b82f6'
    })
    expect(macmini.hosts.getHost(bastionId)!.keyId).toBe(macbook.hosts.getHost(bastionId)!.keyId)
    expect(macmini.hosts.listGroups()).toMatchObject([{ name: 'Production', hostCount: 2 }])

    // Rahasia dienkripsi ulang dengan kunci vault Mac mini dan tetap bisa dibaca.
    const row = macmini.h.db.select().from(hostsTable).where(eq(hostsTable.id, appId)).get()!
    expect(macmini.vault.decrypt(row.passwordEnc!)).toBe('rahasia-server-🔑')
    expect(() => macbook.vault.decrypt(row.passwordEnc!)).toThrow() // bukan ciphertext yang sama
    const k = macmini.h.db.select().from(sshKeys).get()!
    expect(macmini.vault.decrypt(k.privateKeyEnc)).toBe(KEY_ENC)
    expect(macmini.vault.decrypt(k.passphraseEnc!)).toBe('fixture-pass')

    expect(macmini.h.db.select().from(knownHosts).get()!.fingerprintSha256).toBe('SHA256:bastionFP')
    expect(new ForwardsRepo(macmini.h.db).list()[0]).toMatchObject({
      label: 'db',
      hostLabel: 'app'
    })
    expect(new SnippetsRepo(macmini.h.db).list()[0]!.command).toBe('df -h {{path}}')
    expect(readAppSettings(macmini.h.db)).toMatchObject({
      terminal: { theme: 'nord', fontSize: 15 },
      autoLockMinutes: 30
    })
  })

  it('never writes secrets in plaintext and hides counts in the header', async () => {
    seed(macbook)
    const file = await exportFrom(macbook)
    for (const secret of [
      'rahasia-server',
      'fixture-pass',
      'OPENSSH PRIVATE KEY',
      'bastion',
      '203.0.113.10'
    ]) {
      expect(file).not.toContain(secret)
    }
    expect(Object.keys(JSON.parse(file))).toEqual(['format', 'version', 'kdf', 'cipher', 'payload'])
  })

  it('rejects wrong passwords, tampered files, foreign files, and newer versions', async () => {
    seed(macbook)
    const file = await exportFrom(macbook)
    await expect(decryptExport(file, 'salah-password')).rejects.toThrow(
      'Password salah atau file rusak'
    )

    const j = JSON.parse(file)
    const [v, iv, tag, data] = j.payload.split(':')
    const bytes = Buffer.from(data, 'base64')
    bytes[5] = (bytes[5] ?? 0) ^ 1
    await expect(
      decryptExport(
        JSON.stringify({ ...j, payload: [v, iv, tag, bytes.toString('base64')].join(':') }),
        EXPORT_PW
      )
    ).rejects.toThrow(TransferError)

    await expect(decryptExport('{"hello":1}', EXPORT_PW)).rejects.toThrow(
      'Bukan file export Shellport'
    )
    await expect(decryptExport('not json', EXPORT_PW)).rejects.toThrow(
      'Bukan file export Shellport'
    )
    await expect(decryptExport(JSON.stringify({ ...j, version: 99 }), EXPORT_PW)).rejects.toThrow(
      /versi Shellport yang lebih baru/
    )
  })

  it('is idempotent: importing twice updates instead of duplicating', async () => {
    seed(macbook)
    const payload = await decryptExport(await exportFrom(macbook), EXPORT_PW)
    applyImport(macmini.h.db, macmini.vault, payload, false)
    const again = planImport(macmini.h.db, payload)
    expect(again.counts.hosts).toEqual({ added: 0, updated: 2, skipped: 0 })
    expect(again.counts.knownHosts).toEqual({ added: 0, updated: 0, skipped: 1 })
    applyImport(macmini.h.db, macmini.vault, payload, false)
    expect(macmini.hosts.listHosts()).toHaveLength(2)
    expect(macmini.keys.list()).toHaveLength(1)
    // settings tidak diterapkan tanpa persetujuan
    expect(readAppSettings(macmini.h.db).terminal.theme).toBe('shellport-dark')
  })

  it('membawa pilihan "key lokal saja" (sync_enabled) dan menganggap file lama = true', async () => {
    const k = macbook.keys.import('pribadi', KEY_PLAIN)
    macbook.h.db.update(sshKeys).set({ syncEnabled: false }).where(eq(sshKeys.id, k.id)).run()
    const payload = await decryptExport(await exportFrom(macbook), EXPORT_PW)
    expect(payload.data.keys[0]?.syncEnabled).toBe(false)
    applyImport(macmini.h.db, macmini.vault, payload, false)
    expect(macmini.h.db.select().from(sshKeys).get()?.syncEnabled).toBe(false)

    // File dari versi sebelum M11 tidak punya field ini → dianggap ikut sync.
    const legacy = structuredClone(payload) as unknown as {
      data: { keys: Record<string, unknown>[] }
    }
    delete legacy.data.keys[0]!['syncEnabled']
    const file = await encryptExport(legacy as unknown as typeof payload, EXPORT_PW, FAST_ARGON2)
    expect((await decryptExport(file, EXPORT_PW)).data.keys[0]?.syncEnabled).toBe(true)
  })

  it('reuses a key that already exists locally (same fingerprint, different id)', async () => {
    const { bastionId } = seed(macbook)
    const local = macmini.keys.import('kunci lokal', KEY_PLAIN)
    const payload = await decryptExport(await exportFrom(macbook), EXPORT_PW)
    const plan = applyImport(macmini.h.db, macmini.vault, payload, false)
    expect(plan.counts.keys).toEqual({ added: 0, updated: 0, skipped: 1 })
    expect(plan.notes[0]).toMatch(/sudah ada sebagai "kunci lokal"/)
    expect(macmini.keys.list()).toHaveLength(1)
    expect(macmini.hosts.getHost(bastionId)!.keyId).toBe(local.id)
  })

  it('reuses a host created manually on both devices (same address, different id)', async () => {
    const { appId } = seed(macbook)
    const local = macmini.hosts.upsertHost({
      label: 'app (manual)',
      hostname: '10.0.0.20',
      port: 2222,
      username: 'deploy',
      authType: 'agent',
      keyId: null,
      jumpHostId: null,
      groupId: null,
      tags: [],
      color: null
    })
    const payload = await decryptExport(await exportFrom(macbook), EXPORT_PW)
    const plan = applyImport(macmini.h.db, macmini.vault, payload, false)
    expect(plan.counts.hosts).toEqual({ added: 1, updated: 0, skipped: 1 })
    expect(plan.notes.join()).toMatch(/"app" sudah ada sebagai "app \(manual\)"/)
    expect(
      macmini.hosts
        .listHosts()
        .map((h) => h.label)
        .sort()
    ).toEqual(['app (manual)', 'bastion'])
    expect(macmini.hosts.getHost(appId)).toBeUndefined()
    // Tunnel milik "app" di file diarahkan ke host lokal.
    expect(new ForwardsRepo(macmini.h.db).list()[0]).toMatchObject({
      hostId: local.id,
      hostLabel: 'app (manual)'
    })
  })

  it('keeps a locally trusted host key that differs from the file', async () => {
    seed(macbook)
    new KnownHostsRepo(macmini.h.db).trust('203.0.113.10', 22, 'ssh-ed25519', 'SHA256:localFP')
    const payload = await decryptExport(await exportFrom(macbook), EXPORT_PW)
    const plan = applyImport(macmini.h.db, macmini.vault, payload, false)
    expect(plan.notes.join()).toMatch(/berbeda dengan yang tepercaya/)
    expect(macmini.h.db.select().from(knownHosts).get()!.fingerprintSha256).toBe('SHA256:localFP')
  })

  it('is all-or-nothing when something fails mid-import', async () => {
    seed(macbook)
    const payload = await decryptExport(await exportFrom(macbook), EXPORT_PW)
    // Tunnel yang merujuk host tak ada → foreign key gagal di akhir transaksi.
    payload.data.forwards.push({
      ...payload.data.forwards[0]!,
      id: crypto.randomUUID(),
      hostId: crypto.randomUUID()
    })
    expect(() => applyImport(macmini.h.db, macmini.vault, payload, true)).toThrow()
    expect(macmini.hosts.listHosts()).toHaveLength(0)
    expect(macmini.keys.list()).toHaveLength(0)
    expect(macmini.hosts.listGroups()).toHaveLength(0)
  })
})
