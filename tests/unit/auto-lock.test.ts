import { describe, expect, it, vi } from 'vitest'
import { AutoLock } from '../../src/main/vault/auto-lock'

function setup(
  idle: number,
  minutes: number,
  unlocked = true
): { auto: AutoLock; lock: ReturnType<typeof vi.fn> } {
  const lock = vi.fn()
  const auto = new AutoLock({
    getIdleSeconds: () => idle,
    getTimeoutMinutes: () => minutes,
    isUnlocked: () => unlocked,
    lock
  })
  return { auto, lock }
}

describe('AutoLock', () => {
  it('locks once idle time reaches the timeout', () => {
    const { auto, lock } = setup(15 * 60, 15)
    expect(auto.check()).toBe(true)
    expect(lock).toHaveBeenCalledOnce()
  })

  it('does not lock before the timeout', () => {
    const { auto, lock } = setup(15 * 60 - 1, 15)
    expect(auto.check()).toBe(false)
    expect(lock).not.toHaveBeenCalled()
  })

  it('does nothing when disabled (0 minutes) or already locked', () => {
    expect(setup(99_999, 0).auto.check()).toBe(false)
    expect(setup(99_999, 15, false).auto.check()).toBe(false)
  })
})
