import { randomUUID } from 'node:crypto'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { knownHosts } from '../../src/main/db/schema'
import { last, serverReachable, sshEnv, TEST_SSH } from '../helpers/ssh'

let env: Awaited<ReturnType<typeof sshEnv>>
const size = { cols: 100, rows: 30 }

beforeAll(async () => {
  if (!(await serverReachable())) {
    throw new Error(
      'Server uji SSH tidak jalan. Jalankan: docker compose -f docker-compose.test.yml up -d'
    )
  }
})
beforeEach(async () => {
  env = await sshEnv()
})
afterEach(() => {
  env.manager.closeAll()
  env.h.close()
})

function passwordHost(extra: { password?: string } = {}): string {
  return env.hostsRepo.upsertHost({
    label: 'docker',
    hostname: TEST_SSH.hostname,
    port: TEST_SSH.port,
    username: TEST_SSH.username,
    authType: 'password',
    password: extra.password ?? TEST_SSH.password,
    keyId: null,
    jumpHostId: null,
    groupId: null,
    tags: [],
    color: null
  }).id
}

const connected = (s: { status: string }[]): boolean => s.some((x) => x.status === 'connected')

describe('SSH sessions against the Docker test server', () => {
  it('connects with a password, runs a command, and handles unicode', async () => {
    const hostId = passwordHost()
    const sid = randomUUID()
    env.manager.open({ sessionId: sid, hostId, ...size })
    await env.waitFor(sid, (_o, s) => connected(s))
    expect(env.statuses(sid)[0]).toEqual({ status: 'connecting' })

    env.manager.write(sid, "printf 'hello-%s héllo 🔑\\n' $((40+2))\n")
    await env.waitFor(sid, (o) => o.includes('hello-42 héllo 🔑'))
    expect(env.hostsRepo.getHost(hostId)?.lastConnectedAt).toBeTypeOf('number')
  })

  it('advertises xterm-256color and applies resize via setWindow', async () => {
    const sid = randomUUID()
    env.manager.open({ sessionId: sid, hostId: passwordHost(), ...size })
    await env.waitFor(sid, (_o, s) => connected(s))
    env.manager.write(sid, 'echo "T=$TERM"; stty size\n')
    await env.waitFor(sid, (o) => o.includes('T=xterm-256color') && o.includes('30 100'))

    env.manager.resize(sid, 132, 43)
    env.manager.write(sid, 'stty size\n')
    await env.waitFor(sid, (o) => o.includes('43 132'))
  })

  it('applies a resize requested while still connecting', async () => {
    const sid = randomUUID()
    env.manager.open({ sessionId: sid, hostId: passwordHost(), ...size })
    env.manager.resize(sid, 90, 25) // sebelum shell siap
    await env.waitFor(sid, (_o, s) => connected(s))
    env.manager.write(sid, 'stty size\n')
    await env.waitFor(sid, (o) => o.includes('25 90'))
  })

  it('connects with a private key from the vault', async () => {
    const keyId = env.addKey(TEST_SSH.privateKey)
    const hostId = env.hostsRepo.upsertHost({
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
    const sid = randomUUID()
    env.manager.open({ sessionId: sid, hostId, ...size })
    env.manager.write(sid, '')
    await env.waitFor(sid, (_o, s) => connected(s))
    env.manager.write(sid, 'whoami\n')
    await env.waitFor(sid, (o) => o.includes('shellport'))
  })

  it('reports a wrong password as an authentication failure', async () => {
    const sid = randomUUID()
    env.manager.open({ sessionId: sid, hostId: passwordHost({ password: 'nope' }), ...size })
    await env.waitFor(sid, (_o, s) => last(s)?.status === 'error')
    expect(last(env.statuses(sid))).toEqual({
      status: 'error',
      message: 'Autentikasi gagal',
      reconnectable: false
    })
    expect(env.manager.has(sid)).toBe(false)
  })

  it('uses a one-time password when provided', async () => {
    const sid = randomUUID()
    env.manager.open({
      sessionId: sid,
      hostId: passwordHost({ password: 'stored-but-wrong' }),
      password: TEST_SSH.password,
      ...size
    })
    await env.waitFor(sid, (_o, s) => connected(s))
  })

  it('asks once for a new host key, then trusts it; blocks a changed key unless accepted', async () => {
    const hostId = passwordHost()
    const s1 = randomUUID()
    env.manager.open({ sessionId: s1, hostId, ...size })
    await env.waitFor(s1, (_o, s) => connected(s))
    expect(env.prompts).toHaveLength(1)
    expect(env.prompts[0]).toMatchObject({ check: 'new', hostname: '127.0.0.1', port: 2222 })
    expect(env.prompts[0]?.fingerprint).toMatch(/^SHA256:[A-Za-z0-9+/]{43}$/)

    const s2 = randomUUID()
    env.manager.open({ sessionId: s2, hostId, ...size })
    await env.waitFor(s2, (_o, s) => connected(s))
    expect(env.prompts).toHaveLength(1)

    // Simulasikan server berganti key.
    env.h.db.update(knownHosts).set({ fingerprintSha256: 'SHA256:old' }).run()
    env.setHostKeyAnswer(false)
    const s3 = randomUUID()
    env.manager.open({ sessionId: s3, hostId, ...size })
    await env.waitFor(s3, (_o, s) => last(s)?.status === 'error')
    expect(env.prompts[1]).toMatchObject({ check: 'changed', previousFingerprint: 'SHA256:old' })
    expect(last(env.statuses(s3))?.message).toBe('Host key ditolak')
    // Fingerprint lama tidak ditimpa saat ditolak.
    expect(env.h.db.select().from(knownHosts).get()?.fingerprintSha256).toBe('SHA256:old')

    env.setHostKeyAnswer(true)
    const s4 = randomUUID()
    env.manager.open({ sessionId: s4, hostId, ...size })
    await env.waitFor(s4, (_o, s) => connected(s))
    expect(
      env.h.db.select().from(knownHosts).where(eq(knownHosts.port, 2222)).get()?.fingerprintSha256
    ).toBe(env.prompts[0]?.fingerprint)
  })

  it('reports exit as disconnected', async () => {
    const sid = randomUUID()
    env.manager.open({ sessionId: sid, hostId: passwordHost(), ...size })
    await env.waitFor(sid, (_o, s) => connected(s))
    env.manager.write(sid, 'exit\n')
    await env.waitFor(sid, (_o, s) => last(s)?.status === 'disconnected')
    expect(env.manager.has(sid)).toBe(false)
  })

  it('reports connection refused', async () => {
    const hostId = env.hostsRepo.upsertHost({
      label: 'closed',
      hostname: '127.0.0.1',
      port: 1,
      username: 'x',
      authType: 'password',
      password: 'x',
      keyId: null,
      jumpHostId: null,
      groupId: null,
      tags: [],
      color: null
    }).id
    const sid = randomUUID()
    env.manager.open({ sessionId: sid, hostId, ...size })
    await env.waitFor(sid, (_o, s) => last(s)?.status === 'error')
    expect(last(env.statuses(sid))?.message).toMatch(/ditolak/)
  })

  it('runs 10 sessions concurrently and closes them silently', async () => {
    const hostId = passwordHost()
    const ids = Array.from({ length: 10 }, () => randomUUID())
    for (const sid of ids) env.manager.open({ sessionId: sid, hostId, ...size })
    await Promise.all(ids.map((sid) => env.waitFor(sid, (_o, s) => connected(s))))
    ids.forEach((sid, i) => env.manager.write(sid, `echo tab-${i}-ok\n`))
    await Promise.all(ids.map((sid, i) => env.waitFor(sid, (o) => o.includes(`tab-${i}-ok`))))
    expect(env.manager.size).toBe(10)

    const before = ids.map((sid) => env.statuses(sid).length)
    env.manager.closeAll()
    await new Promise((r) => setTimeout(r, 300))
    expect(env.manager.size).toBe(0)
    expect(ids.map((sid) => env.statuses(sid).length)).toEqual(before)
  })

  it('streams large output in batches', async () => {
    const sid = randomUUID()
    env.manager.open({ sessionId: sid, hostId: passwordHost(), ...size })
    await env.waitFor(sid, (_o, s) => connected(s))
    env.manager.write(sid, 'seq 1 100000; echo DONE-MARK\n')
    await env.waitFor(sid, (o) => /\n100000\r?\nDONE-MARK/.test(o))
  })
})
