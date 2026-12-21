import {
  createConnection,
  createServer,
  type AddressInfo,
  type Server,
  type Socket
} from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { handleSocks5, REPLY } from '../../src/main/forward/socks5'

const servers: Server[] = []
afterEach(() => {
  for (const s of servers.splice(0)) s.close()
})

function listen(onConn: (s: Socket) => void): Promise<number> {
  const srv = createServer(onConn)
  servers.push(srv)
  return new Promise((r) =>
    srv.listen(0, '127.0.0.1', () => r((srv.address() as AddressInfo).port))
  )
}

/** Jalankan dialog SOCKS5 mentah, kembalikan [balasan request, socket]. */
async function socksConnect(port: number, request: Buffer): Promise<{ rep: number; sock: Socket }> {
  const sock = createConnection(port, '127.0.0.1')
  await new Promise((r) => sock.once('connect', r))
  const read = (): Promise<Buffer> => new Promise((r) => sock.once('data', r))
  sock.write(Buffer.from([5, 1, 0]))
  expect([...(await read())]).toEqual([5, 0])
  sock.write(request)
  const res = await read()
  return { rep: res[1]!, sock }
}

const domainReq = (host: string, port: number): Buffer =>
  Buffer.concat([
    Buffer.from([5, 1, 0, 3, host.length]),
    Buffer.from(host),
    Buffer.from([port >> 8, port & 0xff])
  ])

describe('SOCKS5 server', () => {
  it('connects by domain name and relays data both ways', async () => {
    const echoPort = await listen((s) => s.pipe(s))
    const targets: string[] = []
    const proxyPort = await listen((s) =>
      handleSocks5(s, async (host, port) => {
        targets.push(`${host}:${port}`)
        return createConnection(echoPort, '127.0.0.1')
      })
    )
    const { rep, sock } = await socksConnect(proxyPort, domainReq('db.internal', 5432))
    expect(rep).toBe(REPLY.succeeded)
    expect(targets).toEqual(['db.internal:5432'])
    sock.write('ping')
    expect((await new Promise<Buffer>((r) => sock.once('data', r))).toString()).toBe('ping')
    sock.destroy()
  })

  it('parses IPv4 and IPv6 targets', async () => {
    const targets: string[] = []
    const proxyPort = await listen((s) =>
      handleSocks5(s, async (host, port) => {
        targets.push(`${host}:${port}`)
        throw new Error('stop here')
      })
    )
    const v4 = await socksConnect(proxyPort, Buffer.from([5, 1, 0, 1, 10, 0, 0, 7, 0x1f, 0x90]))
    expect(v4.rep).toBe(REPLY.hostUnreachable)
    const v6 = await socksConnect(
      proxyPort,
      Buffer.from([5, 1, 0, 4, 0xfe, 0x80, ...Array(13).fill(0), 1, 0, 22])
    )
    expect(v6.rep).toBe(REPLY.hostUnreachable)
    expect(targets).toEqual(['10.0.0.7:8080', 'fe80:0:0:0:0:0:0:1:22'])
  })

  it('rejects unsupported commands and auth-only clients', async () => {
    const proxyPort = await listen((s) =>
      handleSocks5(s, async () => createConnection(1, '127.0.0.1'))
    )
    const bind = await socksConnect(proxyPort, Buffer.from([5, 2, 0, 1, 1, 2, 3, 4, 0, 80]))
    expect(bind.rep).toBe(REPLY.commandNotSupported)

    const sock = createConnection(proxyPort, '127.0.0.1')
    await new Promise((r) => sock.once('connect', r))
    sock.write(Buffer.from([5, 1, 2])) // hanya username/password
    expect([...(await new Promise<Buffer>((r) => sock.once('data', r)))]).toEqual([5, 0xff])
  })
})
