/**
 * Pohon pane dalam satu tab. Daun = satu sesi SSH (id daun = sessionId).
 * Semua fungsi murni (mengembalikan pohon baru) agar mudah diuji dan aman untuk Zustand.
 */
export type SplitDirection = 'row' | 'column'

export type PaneNode =
  | { type: 'leaf'; id: string }
  | {
      type: 'split'
      id: string
      direction: SplitDirection
      ratio: number
      a: PaneNode
      b: PaneNode
    }

export const MIN_RATIO = 0.1

export function leaf(id: string): PaneNode {
  return { type: 'leaf', id }
}

/** Urutan daun kiri→kanan / atas→bawah. */
export function leaves(node: PaneNode): string[] {
  return node.type === 'leaf' ? [node.id] : [...leaves(node.a), ...leaves(node.b)]
}

/** Pecah daun `target` menjadi dua: daun lama di kiri/atas, `newId` di kanan/bawah. */
export function splitLeaf(
  node: PaneNode,
  target: string,
  newId: string,
  direction: SplitDirection,
  splitId: string
): PaneNode {
  if (node.type === 'leaf') {
    if (node.id !== target) return node
    return { type: 'split', id: splitId, direction, ratio: 0.5, a: node, b: leaf(newId) }
  }
  return {
    ...node,
    a: splitLeaf(node.a, target, newId, direction, splitId),
    b: splitLeaf(node.b, target, newId, direction, splitId)
  }
}

/** Hapus daun; saudaranya naik menggantikan split. null jika pohon jadi kosong. */
export function removeLeaf(node: PaneNode, target: string): PaneNode | null {
  if (node.type === 'leaf') return node.id === target ? null : node
  const a = removeLeaf(node.a, target)
  const b = removeLeaf(node.b, target)
  if (!a) return b
  if (!b) return a
  return a === node.a && b === node.b ? node : { ...node, a, b }
}

export function setRatio(node: PaneNode, splitId: string, ratio: number): PaneNode {
  if (node.type === 'leaf') return node
  if (node.id === splitId) {
    return { ...node, ratio: Math.min(1 - MIN_RATIO, Math.max(MIN_RATIO, ratio)) }
  }
  return { ...node, a: setRatio(node.a, splitId, ratio), b: setRatio(node.b, splitId, ratio) }
}

/** Daun berikutnya (berputar), untuk pindah fokus. */
export function nextLeaf(node: PaneNode, current: string): string {
  const all = leaves(node)
  const i = all.indexOf(current)
  return all[(i + 1) % all.length] ?? current
}
