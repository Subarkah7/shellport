import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { KeysRepo } from '../../src/main/keys/keys-repo'
import { serverReachable, sshEnv, TEST_SSH } from '../helpers/ssh'

const fixture = (name: string): string =>
  readFileSync(resolve(__dirname, '../fixtures/ssh', name), 'utf8')

/** Jalankan perintah di server uji memakai key fixture (via ssh CLI sistem). */
function remote(cmd: string): string {
  return execFileSync(
    'ssh',
    [
      '-i',
      resolve(__dirname, '../fixtures/ssh/test_ed25519'),
      '-o',
      'StrictHostKeyChecking=no',
      '-o',
      'UserKnownHostsFile=/dev/null',
      '-o',
      'LogLevel=ERROR',
      '-p',
      String(TEST_SSH.port),
      `${TEST_SSH.username}@${TEST_SSH.hostname}`,
      cmd
    ],
    { encoding: 'utf8' }
  ).trim()
}

let env: Awaited<ReturnType<typeof sshEnv>>
let keys: KeysRepo
const size = { cols: 80, rows: 24 }

beforeAll(async () => {
  if (!(await serverReachable())) {
    throw new Error('Server uji SSH tidak jalan. Jalankan: npm run test:ssh:up')
  }
})
beforeEach(async () => {
  env = await sshEnv()
  keys = new KeysRepo(env.h.db, env.vault)
})
afterEach(() => {
  env.manager.closeAll()
  env.h.close()
})

function keyHost(keyId: string): string {
  return env.hostsRepo.upsertHost({
    label: 'docker-key',
    hostname: TEST_SSH.hostname,
    port: TEST_SSH.port,
    username: TEST_SSH.username,
    authType: 'key',
    keyId,
    jumpHostId: null,
    groupId: null,
    tags: [],
    color: null
  }).id
}

async function loginWorks(keyId: string): Promise<void> {
  const sid = randomUUID()
  env.manager.open({ sessionId: sid, hostId: keyHost(keyId), ...size })
  await env.waitFor(sid, (_o, s) => s.some((x) => x.status === 'connected' || x.status === 'error'))
  expect(env.statuses(sid).at(-1)).toEqual({ status: 'connected' })
  env.manager.write(sid, 'echo key-login-$((6*7))\n')
  await env.waitFor(sid, (o) => o.includes('key-login-42'))
}

describe('key-based login (Keychain)', () => {
  it('logs in with an imported plain OpenSSH key', async () => {
    await loginWorks(keys.import('plain', fixture('test_ed25519')).id)
  })

  it('logs in with an imported passphrase-protected key (passphrase kept in vault)', async () => {
    const k = keys.import('encrypted', fixture('test_ed25519_enc'), 'fixture-pass')
    expect(k.hasPassphrase).toBe(true)
    await loginWorks(k.id)
  })

  it.each(['ed25519', 'rsa'] as const)(
    'generates a %s key, installs its public key, and logs in with it',
    async (type) => {
      const k = await keys.generate(`gen-${type}`, type)
      const marker = `shellport-it-${randomUUID()}`
      remote(`echo '${k.publicKey} ${marker}' >> ~/.ssh/authorized_keys`)
      try {
        await loginWorks(k.id)
      } finally {
        remote(`sed -i '/${marker}/d' ~/.ssh/authorized_keys`)
      }
    },
    30_000
  )

  it('fails cleanly when the server does not know the key', async () => {
    const k = await keys.generate('unknown', 'ed25519')
    const sid = randomUUID()
    env.manager.open({ sessionId: sid, hostId: keyHost(k.id), ...size })
    await env.waitFor(sid, (_o, s) => s.at(-1)?.status === 'error')
    expect(env.statuses(sid).at(-1)?.message).toBe('Autentikasi gagal')
  })
})
