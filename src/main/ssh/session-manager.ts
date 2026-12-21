import { Client, type ClientChannel, type ConnectConfig } from 'ssh2'
import type { SessionStatus } from '../../shared/session'
import { SessionError, type ConnectTarget } from './target'

/** Interval batching output terminal ke renderer (lihat PLAN › Arsitektur). */
export const FLUSH_INTERVAL_MS = 16
const FLUSH_MAX_BYTES = 256 * 1024

export interface SessionEvents {
  data: (sessionId: string, chunk: Buffer) => void
  status: (sessionId: string, status: SessionStatus) => void
}

export interface SessionManagerDeps {
  events: SessionEvents
  /** Menyusun target (dekripsi rahasia). Melempar SessionError untuk pesan ke pengguna. */
  resolveTarget: (hostId: string, oneTimePassword?: string) => ConnectTarget
  verifyHostKey: (
    sessionId: string,
    hostname: string,
    port: number,
    key: Buffer
  ) => Promise<boolean>
  onConnected?: (hostId: string) => void
  /** Opsi tambahan ssh2 (mis. timeout di test). */
  connectOverrides?: Partial<ConnectConfig>
}

export interface OpenOptions {
  sessionId: string
  hostId: string
  password?: string
  cols: number
  rows: number
}

interface Session {
  id: string
  client: Client
  stream: ClientChannel | null
  /** Ukuran terakhir yang diminta; dipakai saat shell dibuka (resize bisa datang saat connecting). */
  size: { cols: number; rows: number }
  pending: Buffer[]
  pendingBytes: number
  flushTimer: ReturnType<typeof setTimeout> | null
  /** Status akhir sudah dilaporkan; event berikutnya diabaikan. */
  ended: boolean
  /** Shell sempat terbuka (dipakai untuk menentukan `reconnectable`). */
  wasConnected: boolean
  /** Server mengirim exit-status/exit-signal (pengguna keluar dari shell). */
  exited: boolean
  closedByUser: boolean
}

/**
 * Mengelola koneksi SSH + shell per tab. Tidak bergantung pada Electron sehingga
 * bisa diuji langsung terhadap server Docker.
 */
export class SessionManager {
  private readonly sessions = new Map<string, Session>()

  constructor(private readonly deps: SessionManagerDeps) {}

  has(sessionId: string): boolean {
    return this.sessions.has(sessionId)
  }

  get size(): number {
    return this.sessions.size
  }

  open(opts: OpenOptions): void {
    if (this.sessions.has(opts.sessionId)) throw new Error('Session already exists')

    const client = new Client()
    const session: Session = {
      id: opts.sessionId,
      client,
      stream: null,
      size: { cols: opts.cols, rows: opts.rows },
      pending: [],
      pendingBytes: 0,
      flushTimer: null,
      ended: false,
      wasConnected: false,
      exited: false,
      closedByUser: false
    }
    this.sessions.set(session.id, session)
    this.emitStatus(session, { status: 'connecting' })

    let target: ConnectTarget
    try {
      target = this.deps.resolveTarget(opts.hostId, opts.password)
    } catch (e) {
      this.fail(session, e instanceof SessionError ? e.message : 'Gagal menyiapkan koneksi')
      return
    }

    const password = target.auth.type === 'password' ? target.auth.password : undefined

    client.on('keyboard-interactive', (_name, _instr, _lang, prompts, finish) => {
      // Server yang hanya menerima keyboard-interactive: jawab prompt dengan password.
      finish(prompts.map(() => password ?? ''))
    })

    client.on('ready', () => {
      this.deps.onConnected?.(target.hostId)
      client.shell({ term: 'xterm-256color', ...session.size }, (err, stream) => {
        if (err) {
          this.fail(session, 'Server menolak membuka shell')
          return
        }
        if (session.ended) {
          stream.close()
          return
        }
        session.stream = stream
        session.wasConnected = true
        this.emitStatus(session, { status: 'connected' })
        // Ukuran bisa berubah selama shell dibuka.
        stream.setWindow(session.size.rows, session.size.cols, 0, 0)
        const onData = (chunk: Buffer): void => this.queue(session, chunk)
        stream.on('data', onData)
        stream.stderr.on('data', onData)
        stream.on('exit', () => {
          session.exited = true
        })
        stream.on('close', () => {
          this.flush(session)
          this.end(
            session,
            session.exited
              ? { status: 'disconnected', message: 'Sesi berakhir', reconnectable: false }
              : { status: 'disconnected', message: 'Koneksi terputus', reconnectable: true }
          )
        })
      })
    })

    client.on('error', (err) => {
      // Error setelah sempat tersambung = koneksi hilang → boleh reconnect.
      this.end(session, {
        status: 'error',
        message: describeError(err),
        reconnectable: session.wasConnected
      })
    })

    client.on('close', () => {
      this.flush(session)
      this.end(session, {
        status: 'disconnected',
        message: 'Koneksi terputus',
        reconnectable: session.wasConnected && !session.exited
      })
    })

    const config: ConnectConfig = {
      host: target.hostname,
      port: target.port,
      username: target.username,
      readyTimeout: 20_000,
      keepaliveInterval: 15_000,
      keepaliveCountMax: 4,
      hostVerifier: (key: Buffer, verify: (valid: boolean) => void) => {
        this.deps
          .verifyHostKey(session.id, target.hostname, target.port, key)
          .then(verify, () => verify(false))
      },
      ...authConfig(target),
      ...this.deps.connectOverrides
    }

    try {
      client.connect(config)
    } catch (e) {
      // ssh2 melempar sinkron untuk private key yang tidak bisa dibaca.
      this.fail(session, describeError(e))
    }
  }

  write(sessionId: string, data: string): void {
    const s = this.sessions.get(sessionId)
    if (s?.stream && !s.ended) s.stream.write(data)
  }

  resize(sessionId: string, cols: number, rows: number): void {
    const s = this.sessions.get(sessionId)
    if (!s || s.ended) return
    s.size = { cols, rows }
    s.stream?.setWindow(rows, cols, 0, 0)
  }

  /** Ditutup oleh pengguna (tab ditutup): bersihkan tanpa event status lagi. */
  close(sessionId: string): void {
    const s = this.sessions.get(sessionId)
    if (!s) return
    s.closedByUser = true
    s.ended = true
    this.dispose(s)
  }

  closeAll(): void {
    for (const id of [...this.sessions.keys()]) this.close(id)
  }

  // ── internal ───────────────────────────────────────────────────────────────

  private queue(s: Session, chunk: Buffer): void {
    if (s.ended) return
    s.pending.push(chunk)
    s.pendingBytes += chunk.length
    if (s.pendingBytes >= FLUSH_MAX_BYTES) {
      this.flush(s)
    } else if (!s.flushTimer) {
      s.flushTimer = setTimeout(() => this.flush(s), FLUSH_INTERVAL_MS)
    }
  }

  private flush(s: Session): void {
    if (s.flushTimer) clearTimeout(s.flushTimer)
    s.flushTimer = null
    if (s.pending.length === 0 || s.closedByUser) {
      s.pending = []
      s.pendingBytes = 0
      return
    }
    const chunk = s.pending.length === 1 ? s.pending[0]! : Buffer.concat(s.pending)
    s.pending = []
    s.pendingBytes = 0
    this.deps.events.data(s.id, chunk)
  }

  private fail(s: Session, message: string): void {
    this.end(s, { status: 'error', message, reconnectable: false })
  }

  private end(s: Session, status: SessionStatus): void {
    if (s.ended) return
    s.ended = true
    this.emitStatus(s, status, true)
    this.dispose(s)
  }

  private emitStatus(s: Session, status: SessionStatus, force = false): void {
    if (s.closedByUser || (s.ended && !force)) return
    this.deps.events.status(s.id, status)
  }

  private dispose(s: Session): void {
    if (s.flushTimer) clearTimeout(s.flushTimer)
    s.flushTimer = null
    s.pending = []
    try {
      s.stream?.close()
    } catch {
      /* sudah tertutup */
    }
    s.client.removeAllListeners('ready')
    s.client.end()
    this.sessions.delete(s.id)
  }
}

function authConfig(target: ConnectTarget): Partial<ConnectConfig> {
  switch (target.auth.type) {
    case 'password':
      return { password: target.auth.password, tryKeyboard: true }
    case 'key':
      return { privateKey: target.auth.privateKey, passphrase: target.auth.passphrase }
    case 'agent':
      return { agent: target.auth.agent }
  }
}

/** Ubah error ssh2/jaringan menjadi pesan yang aman dan dapat dipahami. */
export function describeError(err: unknown): string {
  if (!(err instanceof Error)) return 'Koneksi gagal'
  const e = err as Error & { level?: string; code?: string }
  if (e.level === 'client-authentication') return 'Autentikasi gagal'
  if (e.level === 'client-timeout') return 'Timeout saat menghubungkan'
  switch (e.code) {
    case 'ECONNREFUSED':
      return 'Koneksi ditolak (port tertutup atau server mati)'
    case 'ENOTFOUND':
    case 'EAI_AGAIN':
      return 'Hostname tidak ditemukan'
    case 'EHOSTUNREACH':
    case 'ENETUNREACH':
      return 'Host tidak dapat dijangkau'
    case 'ETIMEDOUT':
      return 'Timeout saat menghubungkan'
    case 'ECONNRESET':
      return 'Koneksi diputus oleh server'
  }
  if (/host denied|verification failed/i.test(e.message)) return 'Host key ditolak'
  if (/privateKey|private key|passphrase/i.test(e.message)) {
    return 'Private key tidak bisa dibaca atau passphrase salah'
  }
  if (/agent/i.test(e.message)) return 'Gagal memakai SSH agent'
  return 'Koneksi gagal'
}
