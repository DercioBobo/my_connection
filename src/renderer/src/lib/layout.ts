// Pure helpers for the split-pane tree of a tab.
export type SplitDir = 'row' | 'column'

export type PaneNode =
  | { type: 'leaf'; id: string; sessionId: string }
  | { type: 'split'; id: string; dir: SplitDir; ratio: number; a: PaneNode; b: PaneNode }

export type Leaf = Extract<PaneNode, { type: 'leaf' }>

export function leaves(node: PaneNode): Leaf[] {
  return node.type === 'leaf' ? [node] : [...leaves(node.a), ...leaves(node.b)]
}

export function findLeaf(node: PaneNode, id: string): Leaf | null {
  return leaves(node).find((l) => l.id === id) ?? null
}

export function splitLeaf(node: PaneNode, leafId: string, dir: SplitDir, newLeaf: Leaf, splitId: string): PaneNode {
  if (node.type === 'leaf') {
    return node.id === leafId ? { type: 'split', id: splitId, dir, ratio: 0.5, a: node, b: newLeaf } : node
  }
  return { ...node, a: splitLeaf(node.a, leafId, dir, newLeaf, splitId), b: splitLeaf(node.b, leafId, dir, newLeaf, splitId) }
}

/** Removes a leaf; its sibling takes the parent's place. Returns null if the tree becomes empty. */
export function removeLeaf(node: PaneNode, leafId: string): PaneNode | null {
  if (node.type === 'leaf') return node.id === leafId ? null : node
  const a = removeLeaf(node.a, leafId)
  const b = removeLeaf(node.b, leafId)
  if (!a) return b
  if (!b) return a
  return { ...node, a, b }
}

export function setRatio(node: PaneNode, splitId: string, ratio: number): PaneNode {
  if (node.type === 'leaf') return node
  if (node.id === splitId) return { ...node, ratio: Math.min(0.9, Math.max(0.1, ratio)) }
  return { ...node, a: setRatio(node.a, splitId, ratio), b: setRatio(node.b, splitId, ratio) }
}
