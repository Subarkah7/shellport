import { describe, expect, it } from 'vitest'
import { aboutInfoText, platformLabel } from '@renderer/features/about/info'

describe('about info', () => {
  it('formats version and platform details for bug reports', () => {
    const text = aboutInfoText({
      name: 'Shellport',
      version: '1.2.3',
      platform: 'darwin',
      arch: 'arm64',
      osVersion: '15.2.0',
      versions: { electron: '39.0.0', chrome: '142.0.0', node: '22.20.0' }
    })
    expect(text).toBe(
      [
        'Shellport 1.2.3',
        'Electron 39.0.0',
        'Chrome 142.0.0',
        'Node 22.20.0',
        'OS macOS 15.2.0 (arm64)'
      ].join('\n')
    )
  })

  it('falls back to the raw platform name', () => {
    expect(platformLabel('win32')).toBe('Windows')
    expect(platformLabel('freebsd')).toBe('freebsd')
  })
})
