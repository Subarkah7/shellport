import { generateKeyPairSync } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { utils } from 'ssh2'
import { eq } from 'drizzle-orm'
import type { DbHandle } from '../../src/main/db/client'
import { HostsRepo } from '../../src/main/db/hosts-repo'
import { sshKeys } from '../../src/main/db/schema'
import { KeysRepo } from '../../src/main/keys/keys-repo'
import {
  generatePrivateKey,
  KeyImportError,
  needsPassphrase,
  parsePrivateKey
} from '../../src/main/keys/parse'
import { memoryDb } from '../helpers/db'

const fixture = (name: string): string =>
  readFileSync(resolve(__dirname, '../fixtures/ssh', name), 'utf8')
const PLAIN = fixture('test_ed25519')
const ENCRYPTED = fixture('test_ed25519_enc')
const PUBLIC = fixture('test_ed25519.pub').trim()
const FIXTURE_FP = 'SHA256:Ozlsro24RpslRZk02LU4v1jsf/uNcjpwVRQZw6ru5XY'

function code(fn: () => unknown): string | undefined {
  try {
    fn()
  } catch (e) {
    return e instanceof KeyImportError ? e.code : 'other'
  }
  return undefined
}

describe('parsePrivateKey', () => {
  it('reads an OpenSSH ed25519 key with the same fingerprint as ssh-keygen', () => {
    const k = parsePrivateKey(PLAIN)
    expect(k).toMatchObject({
      type: 'ed25519',
      fingerprint: FIXTURE_FP,
      comment: 'shellport-test-only'
    })
    expect(k.publicKey).toBe(PUBLIC)
    expect(k.passphrase).toBeUndefined()
  })

  it('handles passphrase-protected OpenSSH keys', () => {
    expect(needsPassphrase(ENCRYPTED)).toBe(true)
    expect(needsPassphrase(PLAIN)).toBe(false)
    expect(code(() => parsePrivateKey(ENCRYPTED))).toBe('needs_passphrase')
    expect(code(() => parsePrivateKey(ENCRYPTED, 'wrong'))).toBe('bad_passphrase')
    const k = parsePrivateKey(ENCRYPTED, 'fixture-pass')
    expect(k.fingerprint).toBe(FIXTURE_FP)
    expect(k.passphrase).toBe('fixture-pass')
  })

  it('reads PEM PKCS#1 RSA (plain and encrypted) and reports key size', () => {
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
    expect(
      parsePrivateKey(privateKey.export({ type: 'pkcs1', format: 'pem' }) as string).type
    ).toBe('rsa-2048')
    const enc = privateKey.export({
      type: 'pkcs1',
      format: 'pem',
      cipher: 'aes-256-cbc',
      passphrase: 'pw'
    }) as string
    expect(code(() => parsePrivateKey(enc, 'nope'))).toBe('bad_passphrase')
    expect(parsePrivateKey(enc, 'pw').type).toBe('rsa-2048')
  })

  it('converts PKCS#8 keys (rsa, ec, ed25519, encrypted) into formats ssh2 can use', () => {
    const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey
    const ec = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey
    const ed = generateKeyPairSync('ed25519').privateKey
    const pk8 = (k: typeof rsa): string => k.export({ type: 'pkcs8', format: 'pem' }) as string

    expect(parsePrivateKey(pk8(rsa)).type).toBe('rsa-2048')
    expect(parsePrivateKey(pk8(ec)).type).toBe('ecdsa-p256')
    const edKey = parsePrivateKey(pk8(ed))
    expect(edKey.type).toBe('ed25519')
    // hasil konversi harus bisa dibaca ulang ssh2 dan menghasilkan public key yang sama
    const reparsed = utils.parseKey(edKey.privateKey)
    if (reparsed instanceof Error || Array.isArray(reparsed)) throw new Error('reparse failed')
    expect(`ssh-ed25519 ${reparsed.getPublicSSH().toString('base64')}`).toBe(edKey.publicKey)

    const encPk8 = ed.export({
      type: 'pkcs8',
      format: 'pem',
      cipher: 'aes-256-cbc',
      passphrase: 'pw'
    }) as string
    expect(code(() => parsePrivateKey(encPk8))).toBe('needs_passphrase')
    expect(code(() => parsePrivateKey(encPk8, 'bad'))).toBe('bad_passphrase')
    const converted = parsePrivateKey(encPk8, 'pw')
    expect(converted.passphrase).toBeUndefined() // dikonversi ke key tanpa enkripsi (vault yang mengenkripsi)
    expect(converted.fingerprint).toBe(edKey.fingerprint) // key yang sama → fingerprint sama
  })

  it('rejects public keys, garbage, and empty input', () => {
    expect(code(() => parsePrivateKey(PUBLIC))).toBe('public_key')
    expect(code(() => parsePrivateKey('hello world'))).toBe('unsupported')
    expect(code(() => parsePrivateKey('   '))).toBe('invalid')
  })
})

describe('generatePrivateKey', () => {
  it('generates ed25519 and RSA 4096 keys', async () => {
    const ed = await generatePrivateKey('ed25519', 'my-laptop')
    expect(ed).toMatchObject({ type: 'ed25519', comment: 'my-laptop' })
    expect(ed.publicKey).toMatch(/^ssh-ed25519 \S+ my-laptop$/)

    const rsa = await generatePrivateKey('rsa', 'big')
    expect(rsa.type).toBe('rsa-4096')
    expect(rsa.publicKey).toMatch(/^ssh-rsa /)
    expect(ed.fingerprint).not.toBe(rsa.fingerprint)
  }, 20_000)
})

describe('KeysRepo', () => {
  let h: DbHandle
  let repo: KeysRepo
  let hostsRepo: HostsRepo
  const cipher = { encrypt: (s: string): string => `enc(${s})` }

  beforeEach(() => {
    h = memoryDb()
    repo = new KeysRepo(h.db, cipher)
    hostsRepo = new HostsRepo(h.db, cipher)
  })
  afterEach(() => h.close())

  it('stores private key and passphrase encrypted, exposes only public metadata', () => {
    const k = repo.import('Fixture', ENCRYPTED, 'fixture-pass')
    expect(k).toMatchObject({
      label: 'Fixture',
      type: 'ed25519',
      fingerprint: FIXTURE_FP,
      hasPassphrase: true,
      hostCount: 0
    })
    expect(Object.keys(k)).not.toContain('privateKeyEnc')
    const row = h.db.select().from(sshKeys).where(eq(sshKeys.id, k.id)).get()
    expect(row?.privateKeyEnc.startsWith('enc(-----BEGIN OPENSSH PRIVATE KEY-----')).toBe(true)
    expect(row?.passphraseEnc).toBe('enc(fixture-pass)')
  })

  it('rejects importing the same key twice', () => {
    repo.import('A', PLAIN)
    expect(code(() => repo.import('B', ENCRYPTED, 'fixture-pass'))).toBe('duplicate')
  })

  it('reports host usage and detaches hosts on delete', () => {
    const k = repo.import('Fixture', PLAIN)
    const host = hostsRepo.upsertHost({
      label: 'web',
      hostname: 'h',
      port: 22,
      username: 'u',
      authType: 'key',
      keyId: k.id,
      jumpHostId: null,
      groupId: null,
      tags: [],
      color: null
    })
    expect(repo.get(k.id)?.hostCount).toBe(1)
    expect(repo.usage(k.id)).toEqual([{ id: host.id, label: 'web' }])
    repo.delete(k.id)
    expect(repo.list()).toEqual([])
    expect(hostsRepo.getHost(host.id)?.keyId).toBeNull()
  })

  it('generates, renames, and sorts keys', async () => {
    await repo.generate('zeta', 'ed25519')
    const a = await repo.generate('alpha key', 'ed25519')
    repo.rename(a.id, 'Alpha')
    expect(repo.list().map((k) => k.label)).toEqual(['Alpha', 'zeta'])
  })
})
