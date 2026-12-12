// Operasi murni pada layer rakitan karakter (tanpa DOM) agar mudah diuji.
// Semua fungsi tidak mengubah argumen; hasilnya array/objek baru.

import { alignOffsets, layerBounds, localToWorld, type AlignMode, type Transform } from './geometry';
import type { Layer, LayerGroup } from './model';

export interface Size {
  w: number;
  h: number;
}

export function transformOf(layer: Layer, size: Size): Transform {
  return {
    x: layer.x,
    y: layer.y,
    rotation: layer.rotation,
    scaleX: layer.scaleX,
    scaleY: layer.scaleY,
    pivotX: layer.pivotX,
    pivotY: layer.pivotY,
    w: size.w,
    h: size.h,
  };
}

/** Menambahkan seluruh anggota kelompok dari layer yang dipilih. */
export function expandSelection(layers: Layer[], ids: Set<string>): Set<string> {
  const groups = new Set<string>();
  for (const l of layers) if (ids.has(l.id) && l.groupId) groups.add(l.groupId);
  const out = new Set(ids);
  for (const l of layers) if (l.groupId && groups.has(l.groupId)) out.add(l.id);
  return out;
}

/** Menggeser layer terpilih; layer terkunci tidak bergerak. */
export function moveLayers(layers: Layer[], ids: Set<string>, dx: number, dy: number): Layer[] {
  return layers.map((l) => (ids.has(l.id) && !l.locked ? { ...l, x: l.x + dx, y: l.y + dy } : l));
}

export type OrderMove = 'maju' | 'mundur' | 'depan' | 'belakang';

/** Mengubah urutan layer. Indeks 0 = paling belakang; 'maju' = satu langkah ke depan. */
export function reorderLayer(layers: Layer[], id: string, move: OrderMove): Layer[] {
  const i = layers.findIndex((l) => l.id === id);
  if (i < 0) return layers;
  const target =
    move === 'maju'
      ? Math.min(layers.length - 1, i + 1)
      : move === 'mundur'
        ? Math.max(0, i - 1)
        : move === 'depan'
          ? layers.length - 1
          : 0;
  if (target === i) return layers;
  const next = [...layers];
  const [item] = next.splice(i, 1);
  next.splice(target, 0, item);
  return next;
}

/**
 * Menyisipkan layer baru sesuai urutan z kategori: setelah layer terakhir
 * yang z-nya <= z baru, sehingga rambut depan otomatis di atas kepala, dst.
 */
export function insertByZ(layers: Layer[], layer: Layer, z: number, zOf: (l: Layer) => number): Layer[] {
  let at = 0;
  for (let i = 0; i < layers.length; i++) if (zOf(layers[i]) <= z) at = i + 1;
  const next = [...layers];
  next.splice(at, 0, layer);
  return next;
}

export function groupLayers(
  layers: Layer[],
  groups: LayerGroup[],
  ids: Set<string>,
  name: string,
  newId: string,
): { layers: Layer[]; groups: LayerGroup[] } {
  const members = layers.filter((l) => ids.has(l.id));
  if (members.length < 2) return { layers, groups };
  const next = layers.map((l) => (ids.has(l.id) ? { ...l, groupId: newId } : l));
  return { layers: next, groups: dropEmptyGroups(next, [...groups, { id: newId, name }]) };
}

export function ungroupLayers(
  layers: Layer[],
  groups: LayerGroup[],
  ids: Set<string>,
): { layers: Layer[]; groups: LayerGroup[] } {
  const next = layers.map((l) => (ids.has(l.id) && l.groupId ? { ...l, groupId: null } : l));
  return { layers: next, groups: dropEmptyGroups(next, groups) };
}

export function dropEmptyGroups(layers: Layer[], groups: LayerGroup[]): LayerGroup[] {
  const used = new Set(layers.map((l) => l.groupId).filter((g): g is string => !!g));
  return groups.filter((g) => used.has(g.id));
}

export function setGroupVisible(layers: Layer[], groupId: string, visible: boolean): Layer[] {
  return layers.map((l) => (l.groupId === groupId ? { ...l, visible } : l));
}

/** Meratakan layer terpilih (min. 2) menurut kotak pembatas gabungannya. Layer terkunci tidak bergerak. */
export function alignLayers(
  layers: Layer[],
  ids: Set<string>,
  mode: AlignMode,
  sizeOf: (l: Layer) => Size | undefined,
): Layer[] {
  const picked = layers.filter((l) => ids.has(l.id) && sizeOf(l));
  if (picked.length < 2) return layers;
  const offsets = alignOffsets(
    picked.map((l) => layerBounds(transformOf(l, sizeOf(l)!))),
    mode,
  );
  const byId = new Map(picked.map((l, i) => [l.id, offsets[i]]));
  return layers.map((l) => {
    const o = byId.get(l.id);
    return o && !l.locked ? { ...l, x: l.x + o.x, y: l.y + o.y } : l;
  });
}

/**
 * Memindahkan pivot ke titik lokal (px,py) tanpa mengubah tampilan: posisi (x,y) layer
 * disesuaikan sehingga titik tersebut tetap berada di tempat yang sama di dunia.
 */
export function repivot(layer: Layer, size: Size, px: number, py: number): Layer {
  const world = localToWorld(transformOf(layer, size), px, py);
  return { ...layer, pivotX: px, pivotY: py, x: world.x, y: world.y };
}

export function clampScale(s: number): number {
  const sign = s < 0 ? -1 : 1;
  return sign * Math.min(20, Math.max(0.05, Math.abs(s)));
}

/**
 * Memindahkan layer ke indeks array tertentu (0 = paling belakang). Indeks dibatasi ke rentang valid.
 * Mengembalikan array yang sama bila tidak ada perubahan.
 */
export function moveLayerToIndex(layers: Layer[], id: string, index: number): Layer[] {
  const from = layers.findIndex((l) => l.id === id);
  if (from < 0 || layers.length < 2) return layers;
  const to = Math.max(0, Math.min(layers.length - 1, Math.round(index)));
  if (to === from) return layers;
  const next = layers.slice();
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}
