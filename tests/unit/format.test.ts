import { describe, expect, it } from 'vitest'
import { formatBytes, formatEta, formatSpeed, parentPath } from '../../src/renderer/lib/format'
import { formatPermissions, sortEntries, type FileEntry } from '../../src/shared/sftp'

describe('format helpers', () => {
  it('formats byte sizes', () => {
    expect(formatBytes(0)).toBe('0 B')
    expect(formatBytes(512)).toBe('512 B')
    expect(formatBytes(1536)).toBe('1.5 KB')
    expect(formatBytes(1024 ** 3)).toBe('1.0 GB')
    expect(formatBytes(250 * 1024 ** 2)).toBe('250 MB')
    expect(formatSpeed(0)).toBe('')
    expect(formatSpeed(2 * 1024 ** 2)).toBe('2.0 MB/s')
  })

  it('formats ETA', () => {
    expect(formatEta(100, 0)).toBe('')
    expect(formatEta(10_000, 1000)).toBe('10s')
    expect(formatEta(65_000, 1000)).toBe('1m 05s')
    expect(formatEta(7_300_000, 1000)).toBe('2j 01m')
  })

  it('finds parent paths for posix and windows', () => {
    expect(parentPath('/config/a/b', '/')).toBe('/config/a')
    expect(parentPath('/config', '/')).toBe('/')
    expect(parentPath('/', '/')).toBe('/')
    expect(parentPath('/a/b/', '/')).toBe('/a')
    expect(parentPath('C:\\Users\\me', '\\')).toBe('C:\\Users')
    expect(parentPath('C:\\Users', '\\')).toBe('C:\\')
  })
})

describe('file entries', () => {
  it('formats POSIX permissions', () => {
    expect(formatPermissions(0o755, 'dir')).toBe('drwxr-xr-x')
    expect(formatPermissions(0o644, 'file')).toBe('-rw-r--r--')
    expect(formatPermissions(0o777, 'symlink')).toBe('lrwxrwxrwx')
    expect(formatPermissions(0o600, 'file')).toBe('-rw-------')
  })

  it('sorts folders first, then natural name order', () => {
    const e = (name: string, isDirLike: boolean): FileEntry => ({
      name,
      path: `/${name}`,
      kind: isDirLike ? 'dir' : 'file',
      isDirLike,
      size: 0,
      mtime: 0,
      permissions: '',
      hidden: false
    })
    expect(
      sortEntries([e('b10.txt', false), e('zeta', true), e('b2.txt', false), e('Alpha', true)]).map(
        (x) => x.name
      )
    ).toEqual(['Alpha', 'zeta', 'b2.txt', 'b10.txt'])
  })
})
