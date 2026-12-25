import { describe, expect, it } from 'vitest'
import { AppInfoSchema, IpcChannels } from '@shared/ipc'

describe('shared IPC contract', () => {
  it('accepts a valid AppInfo payload', () => {
    const payload = {
      name: 'shellport',
      version: '0.1.0',
      platform: 'darwin',
      arch: 'arm64',
      osVersion: '15.2.0',
      versions: { electron: '45.0.0', chrome: '140.0.0', node: '22.0.0' }
    }
    expect(AppInfoSchema.parse(payload)).toEqual(payload)
  })

  it('rejects an incomplete AppInfo payload', () => {
    expect(AppInfoSchema.safeParse({ name: 'shellport' }).success).toBe(false)
  })

  it('uses domain:action channel names', () => {
    for (const channel of Object.values(IpcChannels)) {
      expect(channel).toMatch(/^[a-z]+:[a-z]+$/)
    }
  })
})
