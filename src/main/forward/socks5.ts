import type { Socket } from 'node:net'
import type { Duplex } from 'node:stream'

/** Membuka koneksi ke tujuan (lewat SSH forwardOut). */
export type SocksConnect = (host: string, port: number) => Promise<Duplex>

const VERSION = 0x05
const NO_AUTH = 0x00
const NO_ACCEPTABLE = 0xff
const CMD_CONNECT = 0x01
const ATYP_IPV4 = 0x01
const ATYP_DOMAIN = 0x03
const ATYP_IPV6 = 0x04

export const REPLY = {
  succeeded: 0x00,
  generalFailure: 0x01,
  hostUnreachable: 0x04,
  commandNotSupported: 0x07,
  addressNotSupported: 0x08
} as const

function reply(code: number): Buffer {
  // VER REP RSV ATYP(IPv4) BND.ADDR(0.0.0.0) BND.PORT(0)
  return Buffer.from([VERSION, code, 0x00, ATYP_IPV4, 0, 0, 0, 0, 0, 0])
}

/**
 * Server SOCKS5 minimal (RFC 1928): tanpa autentikasi, hanya perintah CONNECT,
 * alamat IPv4/IPv6/domain. Cukup untuk browser/curl lewat tunnel dinamis (-D).
 */
export function handleSocks5(
  socket: Socket,
  connect: SocksConnect,
  onOpen?: (s: Duplex) => void
): void {
  let buf = Buffer.alloc(0)
  let stage: 'greeting' | 'request' | 'connecting' = 'greeting'

  const fail = (code: number): void => {
    socket.end(reply(code))
  }

  const onData = (chunk: Buffer): void => {
    buf = Buffer.concat([buf, chunk])
    if (stage === 'greeting') {
      if (buf.length < 2) return
      if (buf[0] !== VERSION) return void socket.destroy()
      const n = buf[1]!
      if (buf.length < 2 + n) return
      const methods = buf.subarray(2, 2 + n)
      buf = buf.subarray(2 + n)
      if (!methods.includes(NO_AUTH)) {
        socket.end(Buffer.from([VERSION, NO_ACCEPTABLE]))
        return
      }
      socket.write(Buffer.from([VERSION, NO_AUTH]))
      stage = 'request'
    }
    if (stage === 'request') {
      if (buf.length < 4) return
      if (buf[0] !== VERSION) return void socket.destroy()
      const cmd = buf[1]!
      const atyp = buf[3]!
      let host: string
      let offset: number
      if (atyp === ATYP_IPV4) {
        if (buf.length < 10) return
        host = [...buf.subarray(4, 8)].join('.')
        offset = 8
      } else if (atyp === ATYP_DOMAIN) {
        if (buf.length < 5) return
        const len = buf[4]!
        if (buf.length < 5 + len + 2) return
        host = buf.subarray(5, 5 + len).toString('utf8')
        offset = 5 + len
      } else if (atyp === ATYP_IPV6) {
        if (buf.length < 22) return
        const b = buf.subarray(4, 20)
        host = Array.from({ length: 8 }, (_, i) => b.readUInt16BE(i * 2).toString(16)).join(':')
        offset = 20
      } else {
        return fail(REPLY.addressNotSupported)
      }
      const port = buf.readUInt16BE(offset)
      const rest = buf.subarray(offset + 2)
      if (cmd !== CMD_CONNECT) return fail(REPLY.commandNotSupported)

      stage = 'connecting'
      socket.off('data', onData)
      socket.pause()
      connect(host, port).then(
        (upstream) => {
          if (socket.destroyed) return void upstream.destroy()
          socket.write(reply(REPLY.succeeded))
          if (rest.length) upstream.write(rest)
          socket.pipe(upstream).pipe(socket)
          const close = (): void => {
            socket.destroy()
            upstream.destroy()
          }
          socket.on('error', close).on('close', close)
          upstream.on('error', close).on('close', close)
          socket.resume()
          onOpen?.(upstream)
        },
        () => fail(REPLY.hostUnreachable)
      )
    }
  }

  socket.on('data', onData)
  socket.on('error', () => socket.destroy())
}
