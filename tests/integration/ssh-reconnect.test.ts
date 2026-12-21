import { randomUUID } from 'node:crypto'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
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

function host(password = TEST_SSH.password): string {
  return env.hostsRepo.upsertHost({
    label: 'docker',
    hostname: TEST_SSH.hostname,
    port: TEST_SSH.port,
    username: TEST_SSH.username,
    authType: 'password',
    password,
    keyId: null,
    jumpHostId: null,
    groupId: null,
    tags: [],
    color: null
  }).id
}

const ended = (s: { status: string }[]): boolean =>
  ['disconnected', 'error'].includes(last(s as never)?.status ?? '')

describe('reconnect semantics', () => {
  it('marks a dropped connection as reconnectable and can reopen the same session id', async () => {
    const hostId = host()
    const sid = randomUUID()
    env.manager.open({ sessionId: sid, hostId, ...size })
    await env.waitFor(sid, (_o, s) => s.some((x) => x.status === 'connected'))

    // Matikan proses sshd milik sesi ini dari dalam shell: dari sisi client = koneksi hilang.
    env.manager.write(sid, 'kill -9 $PPID\n')
    await env.waitFor(sid, (_o, s) => ended(s))
    expect(last(env.statuses(sid))).toMatchObject({ reconnectable: true })
    expect(env.manager.has(sid)).toBe(false)

    // Reconnect memakai id yang sama.
    const before = env.statuses(sid).length
    env.manager.open({ sessionId: sid, hostId, ...size })
    await env.waitFor(sid, (_o, s) => s.slice(before).some((x) => x.status === 'connected'))
    env.manager.write(sid, 'echo back-$((20+1))\n')
    await env.waitFor(sid, (o) => o.includes('back-21'))
  })

  it('does not mark a normal `exit` as reconnectable', async () => {
    const sid = randomUUID()
    env.manager.open({ sessionId: sid, hostId: host(), ...size })
    await env.waitFor(sid, (_o, s) => s.some((x) => x.status === 'connected'))
    env.manager.write(sid, 'exit 3\n')
    await env.waitFor(sid, (_o, s) => ended(s))
    expect(last(env.statuses(sid))).toEqual({
      status: 'disconnected',
      message: 'Sesi berakhir',
      reconnectable: false
    })
  })

  it('does not mark an authentication failure as reconnectable', async () => {
    const sid = randomUUID()
    env.manager.open({ sessionId: sid, hostId: host('wrong'), ...size })
    await env.waitFor(sid, (_o, s) => ended(s))
    expect(last(env.statuses(sid))).toMatchObject({ status: 'error', reconnectable: false })
  })
})
