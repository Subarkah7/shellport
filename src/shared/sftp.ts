import { z } from 'zod'

export type FileKind = 'file' | 'dir' | 'symlink' | 'other'

export interface FileEntry {
  name: string
  /** Path absolut (posix untuk remote, native untuk lokal). */
  path: string
  kind: FileKind
  /** Untuk symlink: apakah target-nya direktori (bisa dibuka). */
  isDirLike: boolean
  size: number
  /** Epoch ms. */
  mtime: number
  /** Mis. "drwxr-xr-x". */
  permissions: string
  hidden: boolean
}

export type SftpStatusKind = 'connecting' | 'connected' | 'disconnected' | 'error'
export interface SftpStatus {
  status: SftpStatusKind
  message?: string
}

export type TransferDirection = 'upload' | 'download'
export type TransferStatus = 'queued' | 'running' | 'done' | 'error' | 'canceled'

export interface TransferInfo {
  id: string
  sftpId: string
  direction: TransferDirection
  name: string
  localPath: string
  remotePath: string
  size: number
  transferred: number
  /** byte/detik (rata-rata bergulir). */
  speed: number
  status: TransferStatus
  error?: string
}

const id = z.string().uuid()
/** Path: string tanpa NUL, panjang wajar. */
const path = z
  .string()
  .min(1)
  .max(4096)
  .refine((p) => !p.includes('\0'), 'Path tidak valid')
const name = z
  .string()
  .trim()
  .min(1)
  .max(255)
  .refine((n) => !/[/\\\0]/.test(n) && n !== '.' && n !== '..', 'Nama tidak valid')
const paths = z.array(path).min(1).max(10_000)

export const SftpOpenSchema = z.object({
  sftpId: id,
  hostId: id,
  password: z.string().max(4096).optional()
})
export const SftpIdSchema = z.object({ sftpId: id })
export const SftpPathSchema = z.object({ sftpId: id, path })
export const SftpMkdirSchema = z.object({ sftpId: id, dir: path, name })
export const SftpRenameSchema = z.object({ sftpId: id, path, newName: name })
export const SftpDeleteSchema = z.object({ sftpId: id, paths })
export const SftpUploadSchema = z.object({ sftpId: id, localPaths: paths, remoteDir: path })
export const SftpDownloadSchema = z.object({ sftpId: id, remotePaths: paths, localDir: path })
export const TransferIdSchema = z.object({ transferId: id })

export const LocalListSchema = z.object({ path })
export const LocalMkdirSchema = z.object({ dir: path, name })
export const LocalRenameSchema = z.object({ path, newName: name })
export const LocalTrashSchema = z.object({ paths })

export type FsResult<T> = { ok: true; value: T } | { ok: false; error: string }

/** "drwxr-xr-x" dari mode POSIX. */
export function formatPermissions(mode: number, kind: FileKind): string {
  const type = kind === 'dir' ? 'd' : kind === 'symlink' ? 'l' : kind === 'other' ? '?' : '-'
  const bits = ['r', 'w', 'x']
  let out = type
  for (let shift = 6; shift >= 0; shift -= 3) {
    for (let i = 0; i < 3; i++) out += mode & (1 << (shift + 2 - i)) ? bits[i] : '-'
  }
  return out
}

/** Urutan tampilan: direktori dulu, lalu nama (natural, tak peka huruf). */
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
export function sortEntries(entries: FileEntry[]): FileEntry[] {
  return [...entries].sort((a, b) => {
    if (a.isDirLike !== b.isDirLike) return a.isDirLike ? -1 : 1
    return collator.compare(a.name, b.name)
  })
}
