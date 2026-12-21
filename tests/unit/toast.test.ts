import { describe, expect, it } from 'vitest'
import { friendlyError } from '../../src/renderer/lib/toast'

describe('friendlyError', () => {
  it('strips the Electron IPC prefix', () => {
    expect(
      friendlyError(
        new Error("Error invoking remote method 'hosts:delete': Error: Terjadi kesalahan internal")
      )
    ).toBe('Terjadi kesalahan internal')
  })
  it('hides access-denied internals and empty messages', () => {
    expect(
      friendlyError(
        new Error("Error invoking remote method 'hosts:list': Error: Access denied for hosts:list")
      )
    ).toBe('Terjadi kesalahan. Coba lagi.')
    expect(friendlyError(undefined)).toBe('Terjadi kesalahan. Coba lagi.')
  })
})
