import { createConnection, createServer, type Server, type Socket } from 'node:net'
import type { Duplex } from 'node:stream'
import type { Client, ConnectConfig, TcpConnectionDetails } from 'ssh2'
import type { ForwardStatus, ForwardType } from '../../shared/forwards'
import { connectClient } from '../ssh/connect'
import { SessionError, type ConnectTarget } from '../ssh/target'
import { handleSocks5 } from './socks5'

export interface ForwardSpec {
  id: string
  hostId: string
  type: ForwardType
  bindAddress: string
  bindPort: number
  destHost: string | null
  destPort: number | null
}

export interface ForwardManagerDeps {
  onStatus: (id: string, status: ForwardStatus) => void
  resolveTarget: (hostId: string, oneTimePassword?: string) => ConnectTarget
  verifyHostKey: (
    forwardId: string,
    hostname: string,
    port: number,
    key: Buffer
  ) => Promise<boolean>
  connectOverrides?: Partial<ConnectConfig>
}

interface Runtime {
  spec: ForwardSpec
  client: Client | null
  server: Server | null
  sockets: Set<Duplex>
  status: ForwardStatus
  stopping: boolean
}

/** Menjalankan tunnel -L / -R / -D, masing-masing dengan koneksi SSH sendiri. */
export class ForwardManager {
  private readonly runtimes = new Map<string, Runtime>()

  constructor(private readonly deps: ForwardManagerDeps) {}

  status(id: string): ForwardStatus {
    return this.runtimes.get(id)?.status ?? { state: 'stopped', connections: 0 }
  }

  isRunning(id: string): boolean {
    const s = this.runtimes.get(id)?.status.state
    return s === 'starting' || s === 'active'
  }

  /** Mulai tunnel. Melempar SessionError dengan pesan untuk UI bila gagal. */
  async start(spec: ForwardSpec, password?: string): Promise<void> {
    if (this.isRunning(spec.id)) return
    const rt: Runtime = {
      spec,
      client: null,
      server: null,
      sockets: new Set(),
      status: { state: 'starting', connections: 0 },
      stopping: false
    }
    this.runtimes.set(spec.id, rt)
    this.emit(rt)
    try {
      const target = this.deps.resolveTarget(spec.hostId, password)
      rt.client = await connectClient(
        target,
        (host, port, key) => this.deps.verifyHostKey(spec.id, host, port, key),
        this.deps.connectOverrides
      )
      if (rt.stopping) throw new SessionError('Dihentikan')
      rt.client.on('close', () => {
        if (!rt.stopping) this.fail(rt, 'Koneksi SSH terputus')
      })
      rt.client.on('error', () => {
        /* ditangani oleh 'close' */
      })
      if (spec.type === 'remote') await this.startRemote(rt)
      else await this.startListener(rt)
      rt.status = { state: 'active', connections: 0 }
      this.emit(rt)
    } catch (e) {
      const message = e instanceof SessionError ? e.message : 'Gagal memulai tunnel'
      if (!rt.stopping) this.fail(rt, message)
      throw new SessionError(message)
    }
  }

  stop(id: string): void {
    const rt = this.runtimes.get(id)
    if (!rt) return
    rt.stopping = true
    this.cleanup(rt)
    this.runtimes.delete(id)
    this.deps.onStatus(id, { state: 'stopped', connections: 0 })
  }

  stopAll(): void {
    for (const id of [...this.runtimes.keys()]) this.stop(id)
  }

  runningCount(): number {
    let n = 0
    for (const id of this.runtimes.keys()) if (this.isRunning(id)) n++
    return n
  }

  // ── -L dan -D: listener lokal ───────────────────────────────────────────

  private startListener(rt: Runtime): Promise<void> {
    const { spec } = rt
    const server = createServer((socket) => {
      if (spec.type === 'local') {
        this.forwardOut(rt, spec.destHost!, spec.destPort!, socket).then(
          (ch) => this.pipe(rt, socket, ch),
          () => socket.destroy()
        )
      } else {
        // -D: SOCKS5 menentukan tujuan per koneksi.
        handleSocks5(
          socket,
          (host, port) => this.forwardOut(rt, host, port, socket),
          (ch) => this.track(rt, socket, ch)
        )
      }
    })
    rt.server = server
    return new Promise((resolve, reject) => {
      server.once('error', (err: NodeJS.ErrnoException) =>
        reject(new SessionError(describeListenError(err, spec.bindAddress, spec.bindPort)))
      )
      server.listen(spec.bindPort, spec.bindAddress.replace(/^\[|\]$/g, ''), () => resolve())
    })
  }

  private forwardOut(rt: Runtime, host: string, port: number, from: Socket): Promise<Duplex> {
    return new Promise((resolve, reject) => {
      if (!rt.client) return reject(new Error('no client'))
      rt.client.forwardOut(
        from.remoteAddress ?? '127.0.0.1',
        from.remotePort ?? 0,
        host,
        port,
        (err, ch) => (err ? reject(err) : resolve(ch))
      )
    })
  }

  // ── -R: port di server diteruskan ke tujuan dari komputer ini ────────────

  private startRemote(rt: Runtime): Promise<void> {
    const { spec } = rt
    const client = rt.client!
    client.on('tcp connection', (info: TcpConnectionDetails, accept, reject) => {
      if (info.destPort !== spec.bindPort) return reject()
      const local = createConnection(spec.destPort!, spec.destHost!)
      local.once('connect', () => this.pipe(rt, local, accept()))
      local.once('error', () => reject())
    })
    return new Promise((resolve, reject) => {
      client.forwardIn(spec.bindAddress, spec.bindPort, (err) =>
        err
          ? reject(
              new SessionError(
                `Server menolak membuka port ${spec.bindPort} (sudah dipakai atau tidak diizinkan)`
              )
            )
          : resolve()
      )
    })
  }

  // ── internal ─────────────────────────────────────────────────────────────

  private pipe(rt: Runtime, a: Duplex, b: Duplex): void {
    a.pipe(b).pipe(a)
    this.track(rt, a, b)
  }

  /** Hitung koneksi aktif dan bersihkan saat salah satu sisi tertutup. */
  private track(rt: Runtime, a: Duplex, b: Duplex): void {
    rt.sockets.add(a)
    rt.sockets.add(b)
    this.setConnections(rt)
    let done = false
    const close = (): void => {
      if (done) return
      done = true
      a.destroy()
      b.destroy()
      rt.sockets.delete(a)
      rt.sockets.delete(b)
      this.setConnections(rt)
    }
    a.on('close', close).on('error', close)
    b.on('close', close).on('error', close)
  }

  private setConnections(rt: Runtime): void {
    if (rt.status.state !== 'active') return
    const connections = Math.floor(rt.sockets.size / 2)
    if (connections === rt.status.connections) return
    rt.status = { ...rt.status, connections }
    this.emit(rt)
  }

  private fail(rt: Runtime, message: string): void {
    this.cleanup(rt)
    rt.status = { state: 'error', message, connections: 0 }
    this.emit(rt)
  }

  private cleanup(rt: Runtime): void {
    for (const s of rt.sockets) s.destroy()
    rt.sockets.clear()
    rt.server?.close()
    rt.server = null
    const client = rt.client
    rt.client = null
    client?.removeAllListeners('close')
    client?.end()
  }

  private emit(rt: Runtime): void {
    this.deps.onStatus(rt.spec.id, { ...rt.status })
  }
}

export function describeListenError(
  err: NodeJS.ErrnoException,
  address: string,
  port: number
): string {
  switch (err.code) {
    case 'EADDRINUSE':
      return `Port ${port} di ${address} sudah dipakai aplikasi lain`
    case 'EACCES':
      return `Port ${port} butuh izin administrator — gunakan port ≥ 1024`
    case 'EADDRNOTAVAIL':
      return `Alamat ${address} tidak tersedia di komputer ini`
    default:
      return `Gagal membuka port ${port}`
  }
}
