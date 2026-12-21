import { lstat, mkdir, readdir, rename, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { formatPermissions, sortEntries, type FileEntry, type FileKind } from '../../shared/sftp'

/** Batasi jumlah stat paralel agar folder besar tidak membanjiri file descriptor. */
async function mapLimit<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>
): Promise<R[]> {
  const out: R[] = new Array(items.length)
  let next = 0
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++
        out[i] = await fn(items[i]!)
      }
    })
  )
  return out
}

export function localHome(): string {
  return homedir()
}

export async function listLocal(dir: string): Promise<FileEntry[]> {
  const names = await readdir(dir)
  const entries = await mapLimit(names, 32, async (name): Promise<FileEntry | null> => {
    const path = join(dir, name)
    try {
      const l = await lstat(path)
      let kind: FileKind = l.isDirectory()
        ? 'dir'
        : l.isFile()
          ? 'file'
          : l.isSymbolicLink()
            ? 'symlink'
            : 'other'
      let isDirLike = kind === 'dir'
      let size = l.size
      if (kind === 'symlink') {
        try {
          const t = await stat(path)
          isDirLike = t.isDirectory()
          size = t.size
        } catch {
          // symlink rusak: tampilkan apa adanya
        }
      }
      if (kind === 'other' && l.isDirectory()) kind = 'dir'
      return {
        name,
        path,
        kind,
        isDirLike,
        size: isDirLike ? 0 : size,
        mtime: l.mtimeMs,
        permissions: formatPermissions(l.mode, kind),
        hidden: name.startsWith('.')
      }
    } catch {
      return null // tidak bisa dibaca (izin): lewati
    }
  })
  return sortEntries(entries.filter((e): e is FileEntry => e !== null))
}

export async function mkdirLocal(dir: string, name: string): Promise<string> {
  const path = join(dir, name)
  await mkdir(path)
  return path
}

export async function renameLocal(path: string, newName: string): Promise<string> {
  const target = join(dirname(path), newName)
  if (basename(target) !== newName) throw new Error('Nama tidak valid')
  await rename(path, target)
  return target
}

/** Pesan error fs yang aman dan dapat dipahami. */
export function describeFsError(e: unknown): string {
  const code = (e as { code?: string | number })?.code
  switch (code) {
    case 'ENOENT':
    case 2:
      return 'File atau folder tidak ditemukan'
    case 'EACCES':
    case 'EPERM':
    case 3:
      return 'Akses ditolak'
    case 'EEXIST':
      return 'Nama sudah dipakai'
    case 'ENOTDIR':
      return 'Bukan folder'
    case 'ENOTEMPTY':
      return 'Folder tidak kosong'
    case 4:
      return 'Operasi gagal di server'
    default:
      return e instanceof Error && e.message.length < 120 ? e.message : 'Operasi gagal'
  }
}
