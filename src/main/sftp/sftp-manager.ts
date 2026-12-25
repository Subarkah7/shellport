import { randomUUID } from 'node:crypto'
import { mkdir, readdir, stat, unlink } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { posix } from 'node:path'
import type { Client, ConnectConfig, FileEntryWithStats, SFTPWrapper, Stats } from 'ssh2'
import {
  formatPermissions,
  sortEntries,
  type FileEntry,
  type FileKind,
  type SftpStatus,
  type TransferDirection,
  type TransferInfo
} from '../../shared/sftp'
import { connectClient } from '../ssh/connect'
import { SessionError, type ConnectTarget } from '../ssh/target'
import { describeFsError } from './local-fs'

const S_IFMT = 0o170000
const S_IFDIR = 0o040000
const S_IFREG = 0o100000
const S_IFLNK = 0o120000

/** Transfer berjalan bersamaan per koneksi. */
export const MAX_CONCURRENT_TRANSFERS = 2
const PROGRESS_INTERVAL_MS = 200
/**
 * fastGet/fastPut: 32 request paralel × 32 KiB. Kecepatan sama dengan 64 di uji lokal (~220 MB/s)
 * dengan buffer lebih kecil; memori tidak bergantung pada ukuran file.
 */
const FAST_OPTS = { concurrency: 32, chunkSize: 32 * 1024 }

export interface SftpEvents {
  status: (sftpId: string, status: SftpStatus) => void
  transfer: (sftpId: string, info: TransferInfo) => void
}

export interface SftpManagerDeps {
  events: SftpEvents
  resolveTarget: (hostId: string, oneTimePassword?: string) => ConnectTarget
  verifyHostKey: (sftpId: string, hostname: string, port: number, key: Buffer) => Promise<boolean>
  connectOverrides?: Partial<ConnectConfig>
}

interface Transfer {
  info: TransferInfo
  channel: SFTPWrapper | null
  canceled: boolean
  lastEmit: number
  /** Sampel (waktu, byte) untuk menghitung kecepatan. */
  samples: { t: number; bytes: number }[]
}

interface Connection {
  id: string
  client: Client
  sftp: SFTPWrapper
  transfers: Map<string, Transfer>
  queue: string[]
  running: number
  closed: boolean
}

/** Koneksi SFTP + antrean transfer. Tidak bergantung pada Electron (bisa diuji langsung). */
export class SftpManager {
  private readonly conns = new Map<string, Connection>()

  constructor(private readonly deps: SftpManagerDeps) {}

  has(sftpId: string): boolean {
    return this.conns.has(sftpId)
  }

  /** @returns direktori home remote. Melempar SessionError. */
  async open(sftpId: string, hostId: string, password?: string): Promise<{ home: string }> {
    if (this.conns.has(sftpId)) this.close(sftpId)
    this.deps.events.status(sftpId, { status: 'connecting' })
    try {
      const target = this.deps.resolveTarget(hostId, password)
      const client = await connectClient(
        target,
        (host, port, key) => this.deps.verifyHostKey(sftpId, host, port, key),
        this.deps.connectOverrides
      )
      const sftp = await openChannel(client)
      const conn: Connection = {
        id: sftpId,
        client,
        sftp,
        transfers: new Map(),
        queue: [],
        running: 0,
        closed: false
      }
      this.conns.set(sftpId, conn)
      client.on('close', () => {
        if (conn.closed) return
        this.teardown(conn)
        this.deps.events.status(sftpId, { status: 'disconnected', message: 'Koneksi terputus' })
      })
      client.on('error', () => {
        /* ditangani oleh 'close' */
      })
      const home = await call<string>((cb) => sftp.realpath('.', cb))
      this.deps.events.status(sftpId, { status: 'connected' })
      return { home }
    } catch (e) {
      const message = e instanceof SessionError ? e.message : 'Gagal membuka SFTP'
      this.deps.events.status(sftpId, { status: 'error', message })
      throw new SessionError(message)
    }
  }

  close(sftpId: string): void {
    const conn = this.conns.get(sftpId)
    if (!conn) return
    this.teardown(conn)
    conn.client.end()
  }

  closeAll(): void {
    for (const id of [...this.conns.keys()]) this.close(id)
  }

  /** Jumlah transfer yang masih antre/berjalan di semua koneksi. */
  activeTransferCount(): number {
    let n = 0
    for (const conn of this.conns.values()) {
      for (const t of conn.transfers.values()) {
        if (t.info.status === 'queued' || t.info.status === 'running') n++
      }
    }
    return n
  }

  // ── Browsing ─────────────────────────────────────────────────────────────

  async list(sftpId: string, dir: string): Promise<FileEntry[]> {
    const { sftp } = this.require(sftpId)
    const list = await call<FileEntryWithStats[]>((cb) => sftp.readdir(dir, cb))
    const entries = await Promise.all(
      list.map(async (f): Promise<FileEntry> => {
        const kind = kindOf(f.attrs.mode)
        let isDirLike = kind === 'dir'
        let size = f.attrs.size
        const path = posix.join(dir, f.filename)
        if (kind === 'symlink') {
          try {
            const t = await call<Stats>((cb) => sftp.stat(path, cb))
            isDirLike = kindOf(t.mode) === 'dir'
            size = t.size
          } catch {
            /* symlink rusak */
          }
        }
        return {
          name: f.filename,
          path,
          kind,
          isDirLike,
          size: isDirLike ? 0 : size,
          mtime: f.attrs.mtime * 1000,
          permissions: formatPermissions(f.attrs.mode, kind),
          hidden: f.filename.startsWith('.')
        }
      })
    )
    return sortEntries(entries.filter((e) => e.name !== '.' && e.name !== '..'))
  }

  async mkdir(sftpId: string, dir: string, name: string): Promise<string> {
    const { sftp } = this.require(sftpId)
    const path = posix.join(dir, name)
    await call<void>((cb) => sftp.mkdir(path, cb))
    return path
  }

  async rename(sftpId: string, path: string, newName: string): Promise<string> {
    const { sftp } = this.require(sftpId)
    const target = posix.join(posix.dirname(path), newName)
    await call<void>((cb) => sftp.rename(path, target, cb))
    return target
  }

  /** Hapus file/folder (folder secara rekursif). */
  async remove(sftpId: string, paths: string[]): Promise<void> {
    const { sftp } = this.require(sftpId)
    const rm = async (p: string): Promise<void> => {
      const st = await call<Stats>((cb) => sftp.lstat(p, cb))
      if (kindOf(st.mode) === 'dir') {
        const children = await call<FileEntryWithStats[]>((cb) => sftp.readdir(p, cb))
        for (const c of children) {
          if (c.filename !== '.' && c.filename !== '..') await rm(posix.join(p, c.filename))
        }
        await call<void>((cb) => sftp.rmdir(p, cb))
      } else {
        await call<void>((cb) => sftp.unlink(p, cb))
      }
    }
    for (const p of paths) await rm(p)
  }

  // ── Transfer ─────────────────────────────────────────────────────────────

  /** Antrekan upload (folder diekspansi rekursif). @returns transfer yang dibuat. */
  async upload(sftpId: string, localPaths: string[], remoteDir: string): Promise<TransferInfo[]> {
    const conn = this.require(sftpId)
    const items: { local: string; remote: string; size: number }[] = []
    const walk = async (local: string, remote: string): Promise<void> => {
      const st = await stat(local)
      if (st.isDirectory()) {
        await this.ensureRemoteDir(conn.sftp, remote)
        for (const name of await readdir(local))
          await walk(join(local, name), posix.join(remote, name))
      } else if (st.isFile()) {
        items.push({ local, remote, size: st.size })
      }
    }
    for (const p of localPaths) await walk(p, posix.join(remoteDir, basename(p)))
    return items.map((it) => this.enqueue(conn, 'upload', it.local, it.remote, it.size))
  }

  async download(sftpId: string, remotePaths: string[], localDir: string): Promise<TransferInfo[]> {
    const conn = this.require(sftpId)
    const items: { local: string; remote: string; size: number }[] = []
    const walk = async (remote: string, local: string): Promise<void> => {
      const st = await call<Stats>((cb) => conn.sftp.stat(remote, cb))
      if (kindOf(st.mode) === 'dir') {
        await mkdir(local, { recursive: true })
        const children = await call<FileEntryWithStats[]>((cb) => conn.sftp.readdir(remote, cb))
        for (const c of children) {
          if (c.filename !== '.' && c.filename !== '..') {
            await walk(posix.join(remote, c.filename), join(local, c.filename))
          }
        }
      } else if (kindOf(st.mode) === 'file') {
        items.push({ local, remote, size: st.size })
      }
    }
    for (const p of remotePaths) await walk(p, join(localDir, posix.basename(p)))
    return items.map((it) => this.enqueue(conn, 'download', it.local, it.remote, it.size))
  }

  cancel(transferId: string): void {
    for (const conn of this.conns.values()) {
      const t = conn.transfers.get(transferId)
      if (!t) continue
      if (t.info.status === 'queued') {
        conn.queue = conn.queue.filter((id) => id !== transferId)
        this.finish(conn, t, 'canceled')
      } else if (t.info.status === 'running') {
        t.canceled = true
        // Menutup channel membatalkan fastGet/fastPut; callback-nya menangani sisa.
        t.channel?.end()
      }
      return
    }
  }

  /** Hapus transfer yang sudah selesai/gagal/batal dari daftar. */
  clearFinished(sftpId: string): void {
    const conn = this.conns.get(sftpId)
    if (!conn) return
    for (const [id, t] of conn.transfers) {
      if (t.info.status !== 'queued' && t.info.status !== 'running') conn.transfers.delete(id)
    }
  }

  // ── internal ─────────────────────────────────────────────────────────────

  private enqueue(
    conn: Connection,
    direction: TransferDirection,
    localPath: string,
    remotePath: string,
    size: number
  ): TransferInfo {
    const info: TransferInfo = {
      id: randomUUID(),
      sftpId: conn.id,
      direction,
      name: direction === 'upload' ? basename(localPath) : posix.basename(remotePath),
      localPath,
      remotePath,
      size,
      transferred: 0,
      speed: 0,
      status: 'queued'
    }
    conn.transfers.set(info.id, { info, channel: null, canceled: false, lastEmit: 0, samples: [] })
    conn.queue.push(info.id)
    this.emit(conn, info)
    queueMicrotask(() => this.pump(conn))
    return info
  }

  private pump(conn: Connection): void {
    while (!conn.closed && conn.running < MAX_CONCURRENT_TRANSFERS && conn.queue.length > 0) {
      const id = conn.queue.shift()!
      const t = conn.transfers.get(id)
      if (t && t.info.status === 'queued') {
        conn.running++
        void this.run(conn, t).finally(() => {
          conn.running--
          this.pump(conn)
        })
      }
    }
  }

  private async run(conn: Connection, t: Transfer): Promise<void> {
    t.info.status = 'running'
    t.samples = [{ t: Date.now(), bytes: 0 }]
    this.emit(conn, t.info)
    try {
      const channel = await openChannel(conn.client)
      t.channel = channel
      if (t.canceled) throw new Error('canceled')
      const step = (transferred: number): void => this.progress(conn, t, transferred)
      if (t.info.direction === 'upload') {
        await call<void>((cb) =>
          channel.fastPut(t.info.localPath, t.info.remotePath, { ...FAST_OPTS, step }, cb)
        )
      } else {
        await mkdir(dirname(t.info.localPath), { recursive: true })
        await call<void>((cb) =>
          channel.fastGet(t.info.remotePath, t.info.localPath, { ...FAST_OPTS, step }, cb)
        )
      }
      t.info.transferred = t.info.size
      this.finish(conn, t, 'done')
    } catch (e) {
      if (t.canceled) {
        await this.removePartial(conn, t)
        this.finish(conn, t, 'canceled')
      } else {
        this.finish(conn, t, 'error', describeFsError(e))
      }
    } finally {
      t.channel?.end()
      t.channel = null
    }
  }

  private progress(conn: Connection, t: Transfer, transferred: number): void {
    t.info.transferred = transferred
    const now = Date.now()
    if (now - t.lastEmit < PROGRESS_INTERVAL_MS) return
    t.samples.push({ t: now, bytes: transferred })
    // Kecepatan dari jendela ~3 detik terakhir.
    while (t.samples.length > 2 && now - t.samples[0]!.t > 3000) t.samples.shift()
    const first = t.samples[0]!
    const dt = (now - first.t) / 1000
    // Sampel < 1 detik terlalu bising (handshake channel) → belum tampilkan kecepatan/ETA.
    t.info.speed = dt >= 1 ? (transferred - first.bytes) / dt : 0
    t.lastEmit = now
    this.emit(conn, t.info)
  }

  private finish(
    conn: Connection,
    t: Transfer,
    status: TransferInfo['status'],
    error?: string
  ): void {
    t.info.status = status
    t.info.error = error
    t.info.speed = 0
    this.emit(conn, t.info)
  }

  private async removePartial(conn: Connection, t: Transfer): Promise<void> {
    try {
      if (t.info.direction === 'download') await unlink(t.info.localPath)
      else await call<void>((cb) => conn.sftp.unlink(t.info.remotePath, cb))
    } catch {
      /* tidak ada file parsial */
    }
  }

  private async ensureRemoteDir(sftp: SFTPWrapper, dir: string): Promise<void> {
    try {
      const st = await call<Stats>((cb) => sftp.stat(dir, cb))
      if (kindOf(st.mode) !== 'dir') throw new Error(`${dir} bukan folder`)
    } catch (e) {
      if ((e as { code?: number }).code !== 2) throw e
      await this.ensureRemoteDir(sftp, posix.dirname(dir))
      await call<void>((cb) => sftp.mkdir(dir, cb))
    }
  }

  private emit(conn: Connection, info: TransferInfo): void {
    this.deps.events.transfer(conn.id, { ...info })
  }

  private teardown(conn: Connection): void {
    if (conn.closed) return
    conn.closed = true
    for (const t of conn.transfers.values()) {
      if (t.info.status === 'queued' || t.info.status === 'running') {
        t.canceled = true
        t.channel?.end()
        if (t.info.status === 'queued') this.finish(conn, t, 'canceled')
      }
    }
    conn.queue = []
    this.conns.delete(conn.id)
  }

  private require(sftpId: string): Connection {
    const conn = this.conns.get(sftpId)
    if (!conn) throw new SessionError('Koneksi SFTP tidak aktif')
    return conn
  }
}

function kindOf(mode: number): FileKind {
  switch (mode & S_IFMT) {
    case S_IFDIR:
      return 'dir'
    case S_IFREG:
      return 'file'
    case S_IFLNK:
      return 'symlink'
    default:
      return 'other'
  }
}

function openChannel(client: Client): Promise<SFTPWrapper> {
  return new Promise((resolve, reject) =>
    client.sftp((err, sftp) =>
      err ? reject(new SessionError('Server tidak mendukung SFTP')) : resolve(sftp)
    )
  )
}

/** Promisify callback gaya ssh2 `(err, value)`. */
function call<T>(fn: (cb: (err: Error | undefined | null, value: T) => void) => void): Promise<T> {
  return new Promise((resolve, reject) => fn((err, value) => (err ? reject(err) : resolve(value))))
}
