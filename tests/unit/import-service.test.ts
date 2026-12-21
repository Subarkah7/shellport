import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { utils } from 'ssh2'
import type { DbHandle } from '../../src/main/db/client'
import { ForwardsRepo } from '../../src/main/db/forwards-repo'
import { HostsRepo } from '../../src/main/db/hosts-repo'
import { ImportService } from '../../src/main/import/import-service'
import { KeysRepo } from '../../src/main/keys/keys-repo'
import { ImportCommitSchema } from '../../src/shared/import'
import { memoryDb } from '../helpers/db'

const FIX = resolve(__dirname, '../fixtures/ssh')
const cipher = { encrypt: (s: string): string => `enc(${s})` }

let h: DbHandle
let home: string
let hosts: HostsRepo
let keys: KeysRepo
let forwards: ForwardsRepo
let svc: ImportService

function writeHome(config: string): void {
  mkdirSync(join(home, '.ssh', 'conf.d'), { recursive: true })
  copyFileSync(join(FIX, 'test_ed25519'), join(home, '.ssh', 'id_work'))
  copyFileSync(join(FIX, 'test_ed25519_enc'), join(home, '.ssh', 'id_work_enc'))
  copyFileSync(join(FIX, 'test_ed25519.pub'), join(home, '.ssh', 'id_work_enc.pub'))
  // Key lain yang terenkripsi dan belum ada di Keychain.
  const other = utils.generateKeyPairSync('ed25519', {
    passphrase: 'rahasia',
    cipher: 'aes256-ctr',
    rounds: 2
  })
  writeFileSync(join(home, '.ssh', 'id_other'), other.private)
  writeFileSync(join(home, '.ssh', 'config'), config)
}

const commit = (
  token: string,
  selected: string[],
  extra: Record<string, unknown> = {}
): ReturnType<ImportService['commit']> =>
  svc.commit(ImportCommitSchema.parse({ token, selected, ...extra }))

beforeEach(() => {
  h = memoryDb()
  home = mkdtempSync(join(tmpdir(), 'shellport-import-'))
  hosts = new HostsRepo(h.db, cipher)
  keys = new KeysRepo(h.db, cipher)
  forwards = new ForwardsRepo(h.db)
  svc = new ImportService(hosts, keys, forwards, { home, localUser: 'me', hasAgent: false })
})
afterEach(() => {
  svc.clear()
  h.close()
  rmSync(home, { recursive: true, force: true })
})

describe('ImportService — ssh config', () => {
  const CONFIG = `
Include conf.d/*.conf

Host bastion
  HostName 203.0.113.10
  User ops
  IdentityFile ~/.ssh/id_work

Host app
  HostName 10.0.0.20
  User deploy
  ProxyJump bastion
  IdentityFile ~/.ssh/id_work_enc
  LocalForward 5432 localhost:5432

Host legacy
  HostName legacy.internal
  IdentityFile ~/.ssh/does_not_exist
  ProxyJump admin@gw.example.com:2222

Host secret
  IdentityFile ~/.ssh/id_other
`

  it('builds a preview with key status, jumps, forwards, and warnings', () => {
    writeHome(CONFIG)
    writeFileSync(join(home, '.ssh', 'conf.d', 'extra.conf'), 'Host extra\n  HostName 192.0.2.7\n')
    const p = svc.previewSshConfig()
    const by = Object.fromEntries(p.candidates.map((c) => [c.label, c]))

    expect(Object.keys(by)).toEqual([
      'extra',
      'bastion',
      'app',
      'legacy',
      'secret',
      'gw.example.com'
    ])
    expect(by['bastion']).toMatchObject({ authType: 'key', key: { status: 'ok' } })
    // Key terenkripsi: fingerprint dari .pub, sama dengan id_work
    expect(by['app']!.key).toMatchObject({
      status: 'encrypted',
      fingerprint: by['bastion']!.key!.fingerprint
    })
    expect(by['app']).toMatchObject({ jumpCandidateId: 'cfg:bastion', jumpLabel: 'bastion' })
    expect(by['app']!.forwards).toEqual([
      {
        type: 'local',
        bindAddress: '127.0.0.1',
        bindPort: 5432,
        destHost: 'localhost',
        destPort: 5432
      }
    ])
    // IdentityFile hilang → password (tanpa agent), dengan peringatan
    expect(by['legacy']).toMatchObject({ authType: 'password', jumpLabel: 'gw.example.com' })
    expect(by['legacy']!.warnings.join()).toMatch(/does_not_exist tidak ditemukan/)
    // ProxyJump non-alias → kandidat host jump tambahan
    expect(by['gw.example.com']).toMatchObject({ origin: 'jump', username: 'admin', port: 2222 })
    // Tanpa IdentityFile & tanpa agent → key default tidak ada → password
    expect(by['extra']!.authType).toBe('password')
  })

  it('imports selected hosts, deduplicates keys, links jumps, creates forwards', () => {
    writeHome(CONFIG)
    const p = svc.previewSshConfig()
    const s = commit(p.token, ['cfg:app', 'cfg:bastion', 'cfg:legacy', 'cfg:secret'], {
      groupName: 'Imported',
      passphrases: { 'cfg:app': 'fixture-pass' }
    })
    // id_work diimpor sekali; id_work_enc = key yang sama → dipakai ulang. id_other tanpa passphrase → dilewati.
    expect(s).toMatchObject({ hosts: 4, keysImported: 1, keysReused: 1, forwards: 1, groups: 1 })
    expect(s.notes.join('\n')).toMatch(/id_other \(secret\): key ini terenkripsi/)
    expect(s.notes.join('\n')).toMatch(/legacy: jump host gw.example.com tidak diimpor/)

    const list = hosts.listHosts()
    const byLabel = Object.fromEntries(list.map((x) => [x.label, x]))
    expect(byLabel['app']!.jumpHostId).toBe(byLabel['bastion']!.id)
    expect(byLabel['app']!.keyId).toBe(byLabel['bastion']!.keyId)
    expect(byLabel['secret']!.authType).toBe('password')
    expect(list.every((x) => x.groupId === hosts.listGroups()[0]!.id)).toBe(true)
    expect(keys.list()).toHaveLength(1)
    expect(forwards.list()[0]).toMatchObject({
      label: 'app L5432',
      bindPort: 5432,
      hostLabel: 'app'
    })
  })

  it('marks duplicates of existing hosts and reuses keys already in the Keychain', () => {
    writeHome(CONFIG)
    keys.import('Kunci kerja', readFileSync(join(FIX, 'test_ed25519'), 'utf8'))
    hosts.upsertHost({
      label: 'old bastion',
      hostname: '203.0.113.10',
      port: 22,
      username: 'ops',
      authType: 'agent',
      keyId: null,
      jumpHostId: null,
      groupId: null,
      tags: [],
      color: null
    })
    const p = svc.previewSshConfig()
    const bastion = p.candidates.find((c) => c.label === 'bastion')!
    expect(bastion.duplicateOf).toBe('old bastion')
    expect(bastion.key?.existingLabel).toBe('Kunci kerja')

    // app ditautkan ke host lama bila bastion tidak dipilih
    const s = commit(p.token, ['cfg:app'], { passphrases: {} })
    expect(s).toMatchObject({ hosts: 1, keysImported: 0, keysReused: 1 })
    const app = hosts.listHosts().find((x) => x.label === 'app')!
    expect(app.jumpHostId).toBe(hosts.listHosts().find((x) => x.label === 'old bastion')!.id)
  })

  it('rejects expired or unknown previews and missing files', () => {
    expect(() => commit('00000000-0000-4000-8000-000000000000', [])).toThrow(/kedaluwarsa/)
    expect(() => svc.previewSshConfig(join(home, 'nope'))).toThrow(/tidak ditemukan/)
  })
})

describe('ImportService — CSV', () => {
  it('imports rows into (new or existing) groups with tags', () => {
    const file = join(home, 'hosts.csv')
    writeFileSync(
      file,
      'label,hostname,port,username,group,tags\nweb,10.1.0.1,22,deploy,Production,"web prod"\ndb,10.1.0.2,2222,dba,production,db\nbad,,22,x,,\n'
    )
    hosts.createGroup('Production', null)
    const p = svc.previewCsv(file)
    expect(p.warnings).toEqual(['Baris 4: hostname kosong'])
    expect(p.candidates.map((c) => [c.label, c.groupName, c.authType])).toEqual([
      ['web', 'Production', 'password'],
      ['db', 'production', 'password']
    ])
    const s = commit(
      p.token,
      p.candidates.map((c) => c.id)
    )
    expect(s).toMatchObject({ hosts: 2, groups: 0 })
    const g = hosts.listGroups()
    expect(g).toHaveLength(1)
    expect(g[0]!.hostCount).toBe(2)
    expect(hosts.listHosts().find((x) => x.label === 'web')!.tags).toEqual(['web', 'prod'])
  })
})
