import { describe, expect, it } from 'vitest'
import {
  leaf,
  leaves,
  nextLeaf,
  removeLeaf,
  setRatio,
  splitLeaf,
  type PaneNode
} from '../../src/renderer/lib/panes'
import { reconnectDelay, RECONNECT_MAX_ATTEMPTS } from '../../src/renderer/lib/backoff'

describe('pane tree', () => {
  // A | (B / C)
  const build = (): PaneNode => {
    let t = leaf('A')
    t = splitLeaf(t, 'A', 'B', 'row', 's1')
    t = splitLeaf(t, 'B', 'C', 'column', 's2')
    return t
  }

  it('splits leaves into nested splits in reading order', () => {
    const t = build()
    expect(leaves(t)).toEqual(['A', 'B', 'C'])
    expect(t).toMatchObject({
      type: 'split',
      direction: 'row',
      a: { id: 'A' },
      b: { type: 'split', direction: 'column' }
    })
  })

  it('ignores splitting an unknown leaf', () => {
    expect(splitLeaf(leaf('A'), 'X', 'B', 'row', 's')).toEqual(leaf('A'))
  })

  it('removes a leaf and promotes its sibling', () => {
    const t = build()
    const noB = removeLeaf(t, 'B')
    expect(leaves(noB!)).toEqual(['A', 'C'])
    expect(noB).toMatchObject({
      type: 'split',
      id: 's1',
      a: { id: 'A' },
      b: { type: 'leaf', id: 'C' }
    })
    expect(removeLeaf(removeLeaf(noB!, 'A')!, 'C')).toBeNull()
  })

  it('keeps identity when nothing changes', () => {
    const t = build()
    expect(removeLeaf(t, 'nope')).toBe(t)
  })

  it('clamps ratios', () => {
    const t = setRatio(build(), 's1', 2)
    expect(t.type === 'split' && t.ratio).toBe(0.9)
    const u = setRatio(t, 's2', -1)
    expect(u.type === 'split' && u.b.type === 'split' && u.b.ratio).toBe(0.1)
  })

  it('cycles focus through leaves', () => {
    const t = build()
    expect(nextLeaf(t, 'A')).toBe('B')
    expect(nextLeaf(t, 'C')).toBe('A')
  })
})

describe('reconnect backoff', () => {
  it('doubles up to a 30 s cap', () => {
    expect(
      Array.from({ length: RECONNECT_MAX_ATTEMPTS + 1 }, (_, i) => reconnectDelay(i + 1))
    ).toEqual([1000, 2000, 4000, 8000, 16000, 30000, 30000])
  })
})
