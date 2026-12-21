import { randomUUID } from 'node:crypto'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { knownHosts } from '../../src/main/db/schema'
import { SftpManager } from '../../src/main/sftp/sftp-manager'
import { HostKeyVerifier } from '../../src/main/ssh/hostkey'
import { resolveTarget } from '../../src/main/ssh/target'
import { last, serverReachable, sshEnv, TEST_SSH } from '../helpers/ssh'

let env: Awaited<ReturnType<typeof sshEnv>>
const size = { cols: 80, rows: 24 }

beforeAll(async () => {
  if (!(await serverReachable())) throw new Error('Server uji SSH tidak jalan: npm run test:ssh:up')
})
beforeEach(async () => {
  env = await sshEnv()
})
afterEach(() => {
  env.manager.closeAll()
  env.h.close()
})

function hosts(): { bastion: string; target: string } {
  const common = {
    username: TEST_SSH.username,
    authType: 'password' as const,
    password: TEST_SSH.password,
    keyId: null,
    groupId: null,
    tags: [],
    color: null
  }
  const bastion = env.hostsRepo.upsertHost({
    ...common,
    label: 'bastion',
    hostname: TEST_SSH.hostname,
    port: TEST_SSH.port,
    jumpHostId: null
  }).id
  // ssh-target tidak dibuka ke laptop: hanya bisa dicapai lewat bastion.
  const target = env.hostsRepo.upsertHost({
    ...common,
    label: 'internal',
    hostname: 'ssh-target',
    port: 2222,
    jumpHostId: bastion
  }).id
  return { bastion, target }
}

describe('jump host (ProxyJump)', () => {
  it('opens a shell on an internal host through the jump host, verifying both host keys', async () => {
    const { target } = hosts()
    const sid = randomUUID()
    env.manager.open({ sessionId: sid, hostId: target, ...size })
    await env.waitFor(sid, (_o, s) => s.some((x) => x.status === 'connected'))
    env.manager.write(sid, 'echo "on $(hostname)"\n')
    await env.waitFor(sid, (o) => o.includes('on ssh-target'))

    expect(env.prompts.map((p) => `${p.hostname}:${p.port} ${p.check}`)).toEqual([
      '127.0.0.1:2222 new',
      'ssh-target:2222 new'
    ])
    // Kedua server punya host key berbeda (container berbeda).
    expect(env.prompts[0]!.fingerprint).not.toBe(env.prompts[1]!.fingerprint)
  })

  it('blocks the connection when the jump host key changed and is rejected', async () => {
    const { target } = hosts()
    const s1 = randomUUID()
    env.manager.open({ sessionId: s1, hostId: target, ...size })
    await env.waitFor(s1, (_o, s) => s.some((x) => x.status === 'connected'))
    env.manager.close(s1)

    env.h.db.update(knownHosts).set({ fingerprintSha256: 'SHA256:old' }).run()
    env.setHostKeyAnswer(false)
    const s2 = randomUUID()
    env.manager.open({ sessionId: s2, hostId: target, ...size })
    await env.waitFor(s2, (_o, s) => last(s)?.status === 'error')
    expect(last(env.statuses(s2))?.message).toMatch(/^Jump host "bastion": Host key ditolak/)
  })

  it('reports an unreachable destination clearly', async () => {
    const { bastion } = hosts()
    const bad = env.hostsRepo.upsertHost({
      label: 'nowhere',
      hostname: 'does-not-exist.invalid',
      port: 22,
      username: 'x',
      authType: 'password',
      password: 'x',
      keyId: null,
      jumpHostId: bastion,
      groupId: null,
      tags: [],
      color: null
    }).id
    const sid = randomUUID()
    env.manager.open({ sessionId: sid, hostId: bad, ...size })
    await env.waitFor(sid, (_o, s) => last(s)?.status === 'error')
    expect(last(env.statuses(sid))?.message).toBe(
      'Jump host "bastion" tidak bisa membuka koneksi ke does-not-exist.invalid:22'
    )
  })

  it('works for SFTP too', async () => {
    const { target } = hosts()
    const verifier = new HostKeyVerifier(env.knownHosts, async () => true)
    const sftp = new SftpManager({
      events: { status: () => {}, transfer: () => {} },
      resolveTarget: (id, pw) => resolveTarget(env.h.db, env.vault, id, pw),
      verifyHostKey: (id, host, port, key) => verifier.verify(id, host, port, key)
    })
    const id = randomUUID()
    const { home } = await sftp.open(id, target)
    expect(home).toBe('/config')
    expect((await sftp.list(id, home)).map((e) => e.name)).toContain('ssh_host_keys')
    sftp.closeAll()
  })
})
