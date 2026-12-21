import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { randomUUID } from 'node:crypto'
import {
  createConnection,
  createServer,
  type AddressInfo,
  type Server,
  type Socket
} from 'node:net'
import { resolve } from 'node:path'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { ForwardManager, type ForwardSpec } from '../../src/main/forward/forward-manager'
import { HostKeyVerifier } from '../../src/main/ssh/hostkey'
import { SessionError, resolveTarget } from '../../src/main/ssh/target'
import type { ForwardStatus } from '../../src/shared/forwards'
import { serverReachable, sshEnv, TEST_SSH } from '../helpers/ssh'

let env: Awaited<ReturnType<typeof sshEnv>>
let fm: ForwardManager
let bastion: string
let internal: string
const statuses = new Map<string, ForwardStatus[]>()
const servers: Server[] = []

/** Async (bukan execFileSync): event loop harus tetap jalan agar tunnel -R bisa melayani koneksi. */
async function remote(cmd: string): Promise<string> {
  const { stdout } = await promisify(execFile)(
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
    { encoding: 'utf8', timeout: 15_000 }
  )
  return stdout.trim()
}

async function freePort(): Promise<number> {
  const srv = createServer()
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()))
  const port = (srv.address() as AddressInfo).port
  await new Promise((r) => srv.close(r))
  return port
}

/** Baca baris pertama dari socket (mis. banner SSH). */
function firstLine(sock: Socket): Promise<string> {
  return new Promise((res, rej) => {
    let buf = ''
    sock.on('data', (d) => {
      buf += d.toString()
      if (buf.includes('\n')) res(buf.split(/\r?\n/)[0]!)
    })
    sock.on('error', rej)
  })
}

const spec = (p: Partial<ForwardSpec>): ForwardSpec => ({
  id: randomUUID(),
  hostId: bastion,
  type: 'local',
  bindAddress: '127.0.0.1',
  bindPort: 0,
  destHost: null,
  destPort: null,
  ...p
})

beforeAll(async () => {
  if (!(await serverReachable())) throw new Error('Server uji SSH tidak jalan: npm run test:ssh:up')
})
beforeEach(async () => {
  env = await sshEnv()
  const common = {
    username: TEST_SSH.username,
    authType: 'password' as const,
    password: TEST_SSH.password,
    keyId: null,
    groupId: null,
    tags: [],
    color: null
  }
  bastion = env.hostsRepo.upsertHost({
    ...common,
    label: 'bastion',
    hostname: TEST_SSH.hostname,
    port: TEST_SSH.port,
    jumpHostId: null
  }).id
  internal = env.hostsRepo.upsertHost({
    ...common,
    label: 'internal',
    hostname: 'ssh-target',
    port: 2222,
    jumpHostId: bastion
  }).id
  const verifier = new HostKeyVerifier(env.knownHosts, async () => true)
  statuses.clear()
  fm = new ForwardManager({
    onStatus: (id, s) => statuses.set(id, [...(statuses.get(id) ?? []), s]),
    resolveTarget: (id, pw) => resolveTarget(env.h.db, env.vault, id, pw),
    verifyHostKey: (id, host, port, key) => verifier.verify(id, host, port, key)
  })
})
afterEach(() => {
  fm.stopAll()
  for (const s of servers.splice(0)) s.close()
  env.h.close()
})

describe('port forwarding', () => {
  it('local (-L): reaches an internal-only server through the SSH host', async () => {
    const port = await freePort()
    const s = spec({ bindPort: port, destHost: 'ssh-target', destPort: 2222 })
    await fm.start(s)
    expect(fm.status(s.id)).toEqual({ state: 'active', connections: 0 })

    const sock = createConnection(port, '127.0.0.1')
    expect(await firstLine(sock)).toMatch(/^SSH-2\.0-OpenSSH/)
    await new Promise((r) => setTimeout(r, 100))
    expect(fm.status(s.id).connections).toBe(1)
    sock.destroy()
    await new Promise((r) => setTimeout(r, 200))
    expect(fm.status(s.id).connections).toBe(0)
  })

  it('reports a port already in use clearly', async () => {
    const port = await freePort()
    const blocker = createServer()
    servers.push(blocker)
    await new Promise<void>((r) => blocker.listen(port, '127.0.0.1', () => r()))
    const s = spec({ bindPort: port, destHost: '127.0.0.1', destPort: 2222 })
    await expect(fm.start(s)).rejects.toThrow(
      `Port ${port} di 127.0.0.1 sudah dipakai aplikasi lain`
    )
    expect(fm.status(s.id)).toMatchObject({
      state: 'error',
      message: expect.stringContaining('sudah dipakai')
    })
  })

  it('dynamic (-D): SOCKS5 proxy resolves internal hostnames on the server side', async () => {
    const port = await freePort()
    const s = spec({ type: 'dynamic', bindPort: port })
    await fm.start(s)
    const sock = createConnection(port, '127.0.0.1')
    await new Promise((r) => sock.once('connect', r))
    const read = (): Promise<Buffer> => new Promise((r) => sock.once('data', r))
    sock.write(Buffer.from([5, 1, 0]))
    expect([...(await read())]).toEqual([5, 0])
    const host = Buffer.from('ssh-target')
    sock.write(
      Buffer.concat([Buffer.from([5, 1, 0, 3, host.length]), host, Buffer.from([0x08, 0xae])])
    )
    const rep = await read()
    expect(rep[1]).toBe(0) // succeeded
    const banner = rep.length > 10 ? rep.subarray(10).toString() : (await read()).toString()
    expect(banner).toMatch(/^SSH-2\.0-OpenSSH/)
    sock.destroy()
  })

  it('remote (-R): the server reaches a service on this computer', async () => {
    const echo = createServer((s) => s.on('data', (d) => s.end(`echo:${d.toString().trim()}`)))
    servers.push(echo)
    await new Promise<void>((r) => echo.listen(0, '127.0.0.1', () => r()))
    const localPort = (echo.address() as AddressInfo).port
    const remotePort = 20000 + Math.floor(Math.random() * 20000)
    const s = spec({
      type: 'remote',
      bindPort: remotePort,
      destHost: '127.0.0.1',
      destPort: localPort
    })
    await fm.start(s)
    const out = await remote(
      `bash -c 'exec 3<>/dev/tcp/127.0.0.1/${remotePort}; echo halo >&3; cat <&3'`
    )
    expect(out).toBe('echo:halo')
  })

  it('works through a jump host and releases the port on stop', async () => {
    const port = await freePort()
    // Host "internal" sendiri hanya terjangkau lewat bastion; tunnel menuju sshd di internal.
    const s = spec({ hostId: internal, bindPort: port, destHost: '127.0.0.1', destPort: 2222 })
    await fm.start(s)
    expect(await firstLine(createConnection(port, '127.0.0.1'))).toMatch(/^SSH-2\.0-OpenSSH/)

    fm.stop(s.id)
    expect(fm.status(s.id).state).toBe('stopped')
    const again = createServer()
    servers.push(again)
    await new Promise<void>((r, j) => again.once('error', j).listen(port, '127.0.0.1', () => r()))
  })

  it('fails with a clear message when credentials are wrong', async () => {
    env.hostsRepo.upsertHost({
      id: bastion,
      label: 'bastion',
      hostname: TEST_SSH.hostname,
      port: TEST_SSH.port,
      username: TEST_SSH.username,
      authType: 'password',
      password: 'wrong',
      keyId: null,
      jumpHostId: null,
      groupId: null,
      tags: [],
      color: null
    })
    const s = spec({ bindPort: await freePort(), destHost: '127.0.0.1', destPort: 22 })
    const err = await fm.start(s).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(SessionError)
    expect((err as Error).message).toBe('Autentikasi gagal')
  })
})
