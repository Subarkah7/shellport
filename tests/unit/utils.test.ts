import { describe, expect, it } from 'vitest'
import { cn } from '@renderer/lib/utils'

describe('cn', () => {
  it('merges conflicting tailwind classes', () => {
    expect(cn('px-2 py-1', 'px-4')).toBe('py-1 px-4')
  })

  it('drops falsy values', () => {
    expect(cn('a', null, undefined, false, 'c')).toBe('a c')
  })
})
