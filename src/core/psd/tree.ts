import type { PsdBounds, PsdDoc, PsdNode } from './types';

export interface FlatEntry {
  node: PsdNode;
  /** nama grup induk, terluar dulu */
  path: string[];
  depth: number;
  parentId: string | null;
  /** tersembunyi bila dirinya atau salah satu induknya tersembunyi */
  effectiveHidden: boolean;
  /** urutan tumpukan global, 0 = paling belakang (hanya bermakna untuk layer) */
  stack: number;
}

export function boundsSize(b: PsdBounds): { w: number; h: number } {
  return { w: Math.max(0, b.right - b.left), h: Math.max(0, b.bottom - b.top) };
}

export function isEmptyBounds(b: PsdBounds): boolean {
  const { w, h } = boundsSize(b);
  return w === 0 || h === 0;
}

/** Layer yang bisa diimpor: bukan grup, punya piksel, ukuran tidak nol. */
export function isSelectable(n: PsdNode): boolean {
  return n.kind === 'layer' && n.hasPixels && !isEmptyBounds(n.bounds);
}

/** Penelusuran dalam urutan dokumen (anak indeks 0 dulu = dari belakang ke depan). */
export function flatten(roots: readonly PsdNode[]): FlatEntry[] {
  const out: FlatEntry[] = [];
  let stack = 0;
  const visit = (nodes: readonly PsdNode[], path: string[], depth: number, parentId: string | null, hidden: boolean) => {
    for (const node of nodes) {
      const eff = hidden || node.hidden;
      out.push({ node, path, depth, parentId, effectiveHidden: eff, stack: node.kind === 'layer' ? stack++ : -1 });
      if (node.kind === 'group') visit(node.children, [...path, node.name], depth + 1, node.id, eff);
    }
  };
  visit(roots, [], 0, null, false);
  return out;
}

export function countNodes(doc: Pick<PsdDoc, 'roots'>): { layers: number; groups: number } {
  let layers = 0;
  let groups = 0;
  for (const e of flatten(doc.roots)) {
    if (e.node.kind === 'layer') layers++;
    else groups++;
  }
  return { layers, groups };
}

export function findNode(roots: readonly PsdNode[], id: string): PsdNode | undefined {
  for (const e of flatten(roots)) if (e.node.id === id) return e.node;
  return undefined;
}

/** Layer anak (rekursif) yang dapat dipilih di bawah sebuah node (atau node itu sendiri bila layer). */
export function selectableLeaves(node: PsdNode): PsdNode[] {
  if (node.kind === 'layer') return isSelectable(node) ? [node] : [];
  return node.children.flatMap(selectableLeaves);
}

export type NodeState = 'all' | 'some' | 'none' | 'disabled';

export function nodeState(node: PsdNode, selected: ReadonlySet<string>): NodeState {
  const leaves = selectableLeaves(node);
  if (leaves.length === 0) return 'disabled';
  const n = leaves.filter((l) => selected.has(l.id)).length;
  return n === 0 ? 'none' : n === leaves.length ? 'all' : 'some';
}

/**
 * Mengubah pilihan sebuah node. Hanya LAYER yang pernah masuk pilihan: memilih grup berarti memilih anak-anaknya,
 * sehingga isi grup tidak pernah diimpor ganda (sebagai grup + sebagai anak).
 */
export function setNodeSelected(node: PsdNode, selected: ReadonlySet<string>, on: boolean): Set<string> {
  const next = new Set(selected);
  for (const leaf of selectableLeaves(node)) {
    if (on) next.add(leaf.id);
    else next.delete(leaf.id);
  }
  return next;
}

export function toggleNode(node: PsdNode, selected: ReadonlySet<string>): Set<string> {
  return setNodeSelected(node, selected, nodeState(node, selected) !== 'all');
}

/** Pilihan awal: layer terlihat (efektif), berpiksel, tidak kosong, dan tidak disarankan diabaikan. */
export function defaultSelection(roots: readonly PsdNode[], ignored: ReadonlySet<string> = new Set()): Set<string> {
  const sel = new Set<string>();
  for (const e of flatten(roots)) {
    if (isSelectable(e.node) && !e.effectiveHidden && !ignored.has(e.node.id)) sel.add(e.node.id);
  }
  return sel;
}

/** Layer terpilih sesuai urutan tumpukan (belakang -> depan); id yang tidak valid dibuang. */
export function selectedInOrder(roots: readonly PsdNode[], selected: ReadonlySet<string>): FlatEntry[] {
  return flatten(roots).filter((e) => e.node.kind === 'layer' && isSelectable(e.node) && selected.has(e.node.id));
}
