import { shell, webContents } from 'electron'
import { z } from 'zod'
import { IpcChannels, sftpChannels } from '../../shared/channels'
import {
  LocalListSchema,
  LocalMkdirSchema,
  LocalRenameSchema,
  LocalTrashSchema,
  SftpDeleteSchema,
  SftpDownloadSchema,
  SftpIdSchema,
  SftpMkdirSchema,
  SftpOpenSchema,
  SftpPathSchema,
  SftpRenameSchema,
  SftpUploadSchema,
  TransferIdSchema,
  type FsResult,
  type SftpStatus,
  type TransferInfo
} from '../../shared/sftp'
import { describeFsError, listLocal, localHome, mkdirLocal, renameLocal } from '../sftp/local-fs'
import type { SftpManager } from '../sftp/sftp-manager'
import { SessionError } from '../ssh/target'
import type { Vault } from '../vault/vault'
import { handle } from './handle'
import type { SessionBridge } from './session'

/** Jalankan operasi fs dan ubah error menjadi pesan yang aman untuk UI. */
async function attempt<T>(fn: () => Promise<T>): Promise<FsResult<T>> {
  try {
    return { ok: true, value: await fn() }
  } catch (e) {
    return { ok: false, error: e instanceof SessionError ? e.message : describeFsError(e) }
  }
}

/** Jembatan Electron ↔ SftpManager: event ke jendela pemilik + handler IPC. */
export class SftpBridge {
  private readonly owners = new Map<string, number>()
  private manager: SftpManager | null = null

  constructor(private readonly sessions: SessionBridge) {
    sessions.onOwnerGone((ownerId) => {
      for (const [id, owner] of this.owners) if (owner === ownerId) this.close(id)
    })
  }

  attach(manager: SftpManager): void {
    this.manager = manager
  }

  sendStatus = (sftpId: string, status: SftpStatus): void => {
    this.owner(sftpId)?.send(sftpChannels.status(sftpId), status)
  }

  sendTransfer = (sftpId: string, info: TransferInfo): void => {
    this.owner(sftpId)?.send(sftpChannels.progress(sftpId), info)
  }

  close(sftpId: string): void {
    this.manager?.close(sftpId)
    this.owners.delete(sftpId)
    this.sessions.releaseOwner(sftpId)
  }

  closeAll(): void {
    for (const id of [...this.owners.keys()]) this.close(id)
  }

  activeTransferCount(): number {
    return this.manager?.activeTransferCount() ?? 0
  }

  register(vault: Vault): void {
    const opts = { guard: () => vault.isUnlocked() }
    const m = (): SftpManager => {
      if (!this.manager) throw new Error('SftpManager not attached')
      return this.manager
    }
    /** Hanya pemilik koneksi yang boleh memakainya. */
    const owns = (sftpId: string, senderId: number): boolean => this.owners.get(sftpId) === senderId
    const denied: FsResult<never> = { ok: false, error: 'Koneksi SFTP tidak aktif' }

    handle(
      IpcChannels.sftpOpen,
      SftpOpenSchema,
      ({ sftpId, hostId, password }, event) => {
        this.owners.set(sftpId, event.sender.id)
        this.sessions.registerOwner(sftpId, event.sender)
        return attempt(async () => (await m().open(sftpId, hostId, password)).home)
      },
      opts
    )
    handle(
      IpcChannels.sftpClose,
      SftpIdSchema,
      ({ sftpId }, e) => {
        if (owns(sftpId, e.sender.id)) this.close(sftpId)
      },
      opts
    )
    handle(
      IpcChannels.sftpList,
      SftpPathSchema,
      ({ sftpId, path }, e) =>
        owns(sftpId, e.sender.id) ? attempt(() => m().list(sftpId, path)) : denied,
      opts
    )
    handle(
      IpcChannels.sftpMkdir,
      SftpMkdirSchema,
      ({ sftpId, dir, name }, e) =>
        owns(sftpId, e.sender.id) ? attempt(() => m().mkdir(sftpId, dir, name)) : denied,
      opts
    )
    handle(
      IpcChannels.sftpRename,
      SftpRenameSchema,
      ({ sftpId, path, newName }, e) =>
        owns(sftpId, e.sender.id) ? attempt(() => m().rename(sftpId, path, newName)) : denied,
      opts
    )
    handle(
      IpcChannels.sftpDelete,
      SftpDeleteSchema,
      ({ sftpId, paths }, e) =>
        owns(sftpId, e.sender.id)
          ? attempt(async () => {
              await m().remove(sftpId, paths)
              return null
            })
          : denied,
      opts
    )
    handle(
      IpcChannels.sftpUpload,
      SftpUploadSchema,
      ({ sftpId, localPaths, remoteDir }, e) =>
        owns(sftpId, e.sender.id)
          ? attempt(async () => (await m().upload(sftpId, localPaths, remoteDir)).length)
          : denied,
      opts
    )
    handle(
      IpcChannels.sftpDownload,
      SftpDownloadSchema,
      ({ sftpId, remotePaths, localDir }, e) =>
        owns(sftpId, e.sender.id)
          ? attempt(async () => (await m().download(sftpId, remotePaths, localDir)).length)
          : denied,
      opts
    )
    handle(
      IpcChannels.sftpCancel,
      TransferIdSchema,
      ({ transferId }) => m().cancel(transferId),
      opts
    )
    handle(
      IpcChannels.sftpClear,
      SftpIdSchema,
      ({ sftpId }, e) => {
        if (owns(sftpId, e.sender.id)) m().clearFinished(sftpId)
      },
      opts
    )

    // ── File lokal ─────────────────────────────────────────────────────────
    handle(IpcChannels.localHome, z.undefined(), () => localHome(), opts)
    handle(
      IpcChannels.localList,
      LocalListSchema,
      ({ path }) => attempt(() => listLocal(path)),
      opts
    )
    handle(
      IpcChannels.localMkdir,
      LocalMkdirSchema,
      ({ dir, name }) => attempt(() => mkdirLocal(dir, name)),
      opts
    )
    handle(
      IpcChannels.localRename,
      LocalRenameSchema,
      ({ path, newName }) => attempt(() => renameLocal(path, newName)),
      opts
    )
    handle(
      IpcChannels.localTrash,
      LocalTrashSchema,
      ({ paths }) =>
        attempt(async () => {
          for (const p of paths) await shell.trashItem(p)
          return null
        }),
      opts
    )
  }

  private owner(sftpId: string): Electron.WebContents | undefined {
    const id = this.owners.get(sftpId)
    const wc = id !== undefined ? webContents.fromId(id) : undefined
    return wc && !wc.isDestroyed() ? wc : undefined
  }
}
