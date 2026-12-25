import { describe, expect, it } from 'vitest'
import { mergeLatestMac } from '../../scripts/merge-latest-mac'

const yml = (arch: string, version = '0.2.0'): string => `version: ${version}
files:
  - url: shellport-${version}-mac-${arch}.zip
    sha512: zip${arch}==
    size: 100
  - url: shellport-${version}-mac-${arch}.dmg
    sha512: dmg${arch}==
    size: 200
path: shellport-${version}-mac-${arch}.zip
sha512: zip${arch}==
releaseDate: '2026-12-25T00:00:00.000Z'
`

describe('mergeLatestMac', () => {
  it('menggabungkan daftar files dari kedua arsitektur', () => {
    const out = mergeLatestMac([yml('arm64'), yml('x64')])
    expect(out.startsWith('version: 0.2.0\nfiles:\n')).toBe(true)
    for (const f of ['arm64.zip', 'arm64.dmg', 'x64.zip', 'x64.dmg']) {
      expect(out).toContain(`url: shellport-0.2.0-mac-${f}`)
    }
    expect(out).toContain("releaseDate: '2026-12-25T00:00:00.000Z'")
    expect(out.match(/^path:/gm)).toHaveLength(1)
    expect(out.endsWith('\n')).toBe(true)
  })

  it('menolak versi berbeda', () => {
    expect(() => mergeLatestMac([yml('arm64', '0.2.0'), yml('x64', '0.3.0')])).toThrow(/mismatch/)
  })

  it('menolak input kosong/rusak', () => {
    expect(() => mergeLatestMac([])).toThrow()
    expect(() => mergeLatestMac(['version: 1.0.0\n'])).toThrow(/files/)
  })
})
