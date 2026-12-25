import { randomUUID } from 'node:crypto'
import { ipcMain, webContents, type IpcMainEvent, type WebContents } from 'electron'
import { IpcChannels, IpcEvents, sessionChannels } from '../../shared/channels'
import {
  CloseSessionSchema,
  HostKeyResponseSchema,
  MAX_WRITE_LENGTH,
  OpenSessionSchema,
  ResizeSessionSchema,
  type HostKeyPrompt,
  type SessionStatus
} from '../../shared/session'
import type { HostKeyRequest } from '../ssh/hostkey'
import type { SessionManager } from '../ssh/session-manager'
import type { Vault } from '../vault/vault'
import { handle } from './handle'

const HOSTKEY_PROMPT_TIMEOUT_MS = 120_000

/**
 * Jembatan Electron ↔ SessionManager. Melacak webContents pemilik tiap sesi,
 * mengirim event per sesi, dan menangani dialog host key.
 */
export class SessionBridge {
  private readonly owners = new Map<string, number>()
  private readonly writeListeners = new Map<string, (e: IpcMainEvent, data: unknown) => void>()
  private readonly pendingHostKeys = new Map<
    string,
    { ownerId: number; resolve: (accept: boolean) => void; timer: ReturnType<typeof setTimeout> }
  >()
  private manager: SessionManager | null = null
  private readonly trackedContents = new Set<number>()
  private readonly ownerGoneListeners: ((ownerId: number) => void)[] = []

  attach(manager: SessionManager): void {
    this.manager = manager
  }

  // Dipanggil oleh SessionManager ─────────────────────────────────────────────

  sendData = (sessionId: string, chunk: Buffer): void => {
    this.owner(sessionId)?.send(sessionChannels.data(sessionId), new Uint8Array(chunk))
  }

  sendStatus = (sessionId: string, status: SessionStatus): void => {
    this.owner(sessionId)?.send(sessionChannels.status(sessionId), status)
    if (status.status === 'error' || status.status === 'disconnected') {
      this.removeWriteListener(sessionId)
    }
  }

  promptHostKey = (req: HostKeyRequest): Promise<boolean> => {
    const ownerId = this.owners.get(req.sessionId)
    if (ownerId === undefined) return Promise.resolve(false)
    const wc = webContents.fromId(ownerId)
    if (!wc || wc.isDestroyed()) return Promise.resolve(false)
    const requestId = randomUUID()
    return new Promise<boolean>((resolve) => {
      const timer = setTimeout(
        () => this.resolveHostKey(requestId, false),
        HOSTKEY_PROMPT_TIMEOUT_MS
      )
      this.pendingHostKeys.set(requestId, { ownerId, resolve, timer })
      const prompt: HostKeyPrompt = { requestId, ...req }
      wc.send(IpcEvents.hostkeyVerify, prompt)
    })
  }

  /** Daftarkan pemilik id lain (mis. koneksi SFTP) agar dialog host key sampai ke jendelanya. */
  registerOwner(id: string, wc: WebContents): void {
    this.owners.set(id, wc.id)
    this.track(wc)
  }

  releaseOwner(id: string): void {
    this.owners.delete(id)
  }

  /** Dipanggil saat jendela pemilik ditutup / di-reload. */
  onOwnerGone(listener: (ownerId: number) => void): void {
    this.ownerGoneListeners.push(listener)
  }

  // Siklus hidup ─────────────────────────────────────────────────────────────

  register(vault: Vault): void {
    const opts = { guard: () => vault.isUnlocked() }

    handle(
      IpcChannels.sessionOpen,
      OpenSessionSchema,
      (input, event) => {
        const manager = this.requireManager()
        const wc = event.sender
        // Reconnect memakai id yang sama: pastikan sisa sesi lama sudah bersih.
        if (manager.has(input.sessionId)) manager.close(input.sessionId)
        this.removeWriteListener(input.sessionId)
        this.owners.set(input.sessionId, wc.id)
        this.addWriteListener(input.sessionId, wc.id)
        this.track(wc)
        manager.open(input)
      },
      opts
    )

    handle(
      IpcChannels.sessionResize,
      ResizeSessionSchema,
      ({ sessionId, cols, rows }, event) => {
        if (this.owners.get(sessionId) !== event.sender.id) return
        this.requireManager().resize(sessionId, cols, rows)
      },
      opts
    )

    handle(
      IpcChannels.sessionClose,
      CloseSessionSchema,
      ({ sessionId }, event) => {
        if (this.owners.get(sessionId) !== event.sender.id) return
        this.close(sessionId)
      },
      opts
    )

    handle(IpcChannels.hostkeyRespond, HostKeyResponseSchema, ({ requestId, accept }, event) => {
      const pending = this.pendingHostKeys.get(requestId)
      if (pending && pending.ownerId === event.sender.id) this.resolveHostKey(requestId, accept)
    })
  }

  close(sessionId: string): void {
    this.manager?.close(sessionId)
    this.removeWriteListener(sessionId)
    this.owners.delete(sessionId)
  }

  closeAll(): void {
    for (const id of [...this.owners.keys()]) this.close(id)
    for (const id of [...this.pendingHostKeys.keys()]) this.resolveHostKey(id, false)
  }

  /** Jumlah sesi terminal yang masih hidup (connecting/connected). */
  activeCount(): number {
    return this.manager?.size ?? 0
  }

  // ── internal ───────────────────────────────────────────────────────────────

  /** Tutup sesi milik jendela yang ditutup atau di-reload (renderer baru tidak mengenalnya). */
  private track(wc: WebContents): void {
    if (this.trackedContents.has(wc.id)) return
    this.trackedContents.add(wc.id)
    const id = wc.id
    wc.on('did-start-navigation', (details) => {
      if (details.isMainFrame && !details.isSameDocument) this.closeOwnedBy(id)
    })
    wc.once('destroyed', () => {
      this.closeOwnedBy(id)
      this.trackedContents.delete(id)
    })
  }

  private closeOwnedBy(ownerId: number): void {
    for (const l of this.ownerGoneListeners) l(ownerId)
    for (const [id, owner] of this.owners) if (owner === ownerId) this.close(id)
    for (const [id, p] of this.pendingHostKeys)
      if (p.ownerId === ownerId) this.resolveHostKey(id, false)
  }

  private resolveHostKey(requestId: string, accept: boolean): void {
    const pending = this.pendingHostKeys.get(requestId)
    if (!pending) return
    clearTimeout(pending.timer)
    this.pendingHostKeys.delete(requestId)
    pending.resolve(accept)
  }

  private addWriteListener(sessionId: string, ownerId: number): void {
    const listener = (e: IpcMainEvent, data: unknown): void => {
      if (e.sender.id !== ownerId) return
      if (typeof data !== 'string' || data.length > MAX_WRITE_LENGTH) return
      this.manager?.write(sessionId, data)
    }
    this.writeListeners.set(sessionId, listener)
    ipcMain.on(sessionChannels.write(sessionId), listener)
  }

  private removeWriteListener(sessionId: string): void {
    const listener = this.writeListeners.get(sessionId)
    if (!listener) return
    ipcMain.removeListener(sessionChannels.write(sessionId), listener)
    this.writeListeners.delete(sessionId)
  }

  private owner(sessionId: string): WebContents | undefined {
    const id = this.owners.get(sessionId)
    const wc = id !== undefined ? webContents.fromId(id) : undefined
    return wc && !wc.isDestroyed() ? wc : undefined
  }

  private requireManager(): SessionManager {
    if (!this.manager) throw new Error('SessionManager not attached')
    return this.manager
  }
}
