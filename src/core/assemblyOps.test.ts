import { describe, expect, it } from 'vitest';
import {
  alignLayers,
  clampScale,
  expandSelection,
  groupLayers,
  insertByZ,
  moveLayerToIndex,
  moveLayers,
  reorderLayer,
  repivot,
  setGroupVisible,
  transformOf,
  ungroupLayers,
} from './assemblyOps';
import { localToWorld } from './geometry';
import { newLayerFromPart, type Layer } from './model';

const L = (id: string, x = 0, y = 0, over: Partial<Layer> = {}): Layer => ({
  ...newLayerFromPart(id, { id: `part-${id}`, w: 10, h: 10 }, x, y),
  ...over,
});
const ids = (layers: Layer[]) => layers.map((l) => l.id);

describe('moveLayers', () => {
  it('menggeser terpilih dan melewati layer terkunci', () => {
    const layers = [L('a'), L('b'), L('c', 0, 0, { locked: true })];
    const out = moveLayers(layers, new Set(['a', 'c']), 5, -2);
    expect(out[0]).toMatchObject({ x: 5, y: -2 });
    expect(out[1]).toMatchObject({ x: 0, y: 0 });
    expect(out[2]).toMatchObject({ x: 0, y: 0 });
    expect(layers[0].x).toBe(0); // tidak memutasi asal
  });
});

describe('expandSelection', () => {
  it('menyertakan seluruh anggota kelompok', () => {
    const layers = [L('a', 0, 0, { groupId: 'g' }), L('b', 0, 0, { groupId: 'g' }), L('c')];
    expect([...expandSelection(layers, new Set(['a']))].sort()).toEqual(['a', 'b']);
    expect([...expandSelection(layers, new Set(['c']))]).toEqual(['c']);
  });
});

describe('reorderLayer', () => {
  const base = [L('a'), L('b'), L('c')];
  it('maju/mundur satu langkah', () => {
    expect(ids(reorderLayer(base, 'a', 'maju'))).toEqual(['b', 'a', 'c']);
    expect(ids(reorderLayer(base, 'c', 'mundur'))).toEqual(['a', 'c', 'b']);
  });
  it('ke depan/belakang', () => {
    expect(ids(reorderLayer(base, 'a', 'depan'))).toEqual(['b', 'c', 'a']);
    expect(ids(reorderLayer(base, 'c', 'belakang'))).toEqual(['c', 'a', 'b']);
  });
  it('tidak berubah di batas atau id tak dikenal', () => {
    expect(reorderLayer(base, 'c', 'maju')).toBe(base);
    expect(reorderLayer(base, 'zzz', 'maju')).toBe(base);
  });
});

describe('insertByZ', () => {
  it('menyisipkan sesuai urutan z kategori', () => {
    const z: Record<string, number> = { a: 0, b: 5, c: 11 };
    const zOf = (l: Layer) => z[l.id];
    const out = insertByZ([L('a'), L('b'), L('c')], L('n'), 6, zOf);
    expect(ids(out)).toEqual(['a', 'b', 'n', 'c']);
    expect(ids(insertByZ([L('a')], L('n'), -1, zOf))).toEqual(['n', 'a']);
    expect(ids(insertByZ([], L('n'), 3, zOf))).toEqual(['n']);
  });
});

describe('grup', () => {
  it('mengelompokkan minimal dua layer', () => {
    const layers = [L('a'), L('b'), L('c')];
    const one = groupLayers(layers, [], new Set(['a']), 'G', 'g1');
    expect(one.groups).toEqual([]);
    const two = groupLayers(layers, [], new Set(['a', 'b']), 'Rambut', 'g1');
    expect(two.groups).toEqual([{ id: 'g1', name: 'Rambut' }]);
    expect(two.layers.map((l) => l.groupId)).toEqual(['g1', 'g1', null]);
  });

  it('melepas kelompok dan membuang grup kosong', () => {
    const grouped = groupLayers([L('a'), L('b')], [], new Set(['a', 'b']), 'G', 'g1');
    const partial = ungroupLayers(grouped.layers, grouped.groups, new Set(['a']));
    expect(partial.groups).toHaveLength(1); // b masih di g1
    const all = ungroupLayers(grouped.layers, grouped.groups, new Set(['a', 'b']));
    expect(all.groups).toEqual([]);
    expect(all.layers.every((l) => l.groupId === null)).toBe(true);
  });

  it('setGroupVisible hanya memengaruhi anggota kelompok', () => {
    const layers = [L('a', 0, 0, { groupId: 'g' }), L('b')];
    const out = setGroupVisible(layers, 'g', false);
    expect(out.map((l) => l.visible)).toEqual([false, true]);
  });
});

describe('alignLayers', () => {
  const size = () => ({ w: 10, h: 10 });
  // newLayerFromPart: pivot di tengah, jadi (x,y) = pusat layer.
  it('rata kiri menggeser layer ke tepi kiri paling kiri', () => {
    const layers = [L('a', 5, 5), L('b', 50, 5)];
    const out = alignLayers(layers, new Set(['a', 'b']), 'left', size);
    expect(out[1].x).toBe(5);
    expect(out[0].x).toBe(5);
  });

  it('tengah horizontal dan layer terkunci tidak bergerak', () => {
    const layers = [L('a', 0, 0), L('b', 40, 0, { locked: true }), L('c', 20, 0)];
    const out = alignLayers(layers, new Set(['a', 'b', 'c']), 'hcenter', size);
    expect(out[1].x).toBe(40);
    expect(out[0].x).toBe(20);
    expect(out[2].x).toBe(20);
  });

  it('butuh minimal dua layer', () => {
    const layers = [L('a', 3, 3)];
    expect(alignLayers(layers, new Set(['a']), 'left', size)).toBe(layers);
  });
});

describe('repivot', () => {
  it('memindahkan pivot tanpa mengubah posisi titik-titik layer di dunia', () => {
    const size = { w: 10, h: 10 };
    const layer = L('a', 100, 50, { rotation: 0.7, scaleX: 2, scaleY: 1.5 });
    const moved = repivot(layer, size, 2, 9);
    expect(moved.pivotX).toBe(2);
    expect(moved.pivotY).toBe(9);
    for (const [lx, ly] of [[0, 0], [10, 0], [10, 10], [3, 4]]) {
      const before = localToWorld(transformOf(layer, size), lx, ly);
      const after = localToWorld(transformOf(moved, size), lx, ly);
      expect(after.x).toBeCloseTo(before.x, 9);
      expect(after.y).toBeCloseTo(before.y, 9);
    }
  });

  it('pivot baru berada di (x,y) layer', () => {
    const moved = repivot(L('a', 0, 0, { rotation: 1 }), { w: 10, h: 10 }, 10, 0);
    const corner = localToWorld(transformOf(moved, { w: 10, h: 10 }), 10, 0);
    expect(corner.x).toBeCloseTo(moved.x, 9);
    expect(corner.y).toBeCloseTo(moved.y, 9);
  });
});

describe('clampScale', () => {
  it('membatasi tetapi mempertahankan tanda (cermin)', () => {
    expect(clampScale(100)).toBe(20);
    expect(clampScale(0.0001)).toBe(0.05);
    expect(clampScale(-100)).toBe(-20);
    expect(clampScale(1.5)).toBe(1.5);
  });
});

describe('moveLayerToIndex', () => {
  it('memindahkan ke indeks tujuan', () => {
    const layers = [L('a'), L('b'), L('c'), L('d')];
    expect(ids(moveLayerToIndex(layers, 'a', 2))).toEqual(['b', 'c', 'a', 'd']);
    expect(ids(moveLayerToIndex(layers, 'd', 0))).toEqual(['d', 'a', 'b', 'c']);
  });
  it('membatasi indeks dan mengabaikan id tak dikenal atau tanpa perubahan', () => {
    const layers = [L('a'), L('b'), L('c')];
    expect(ids(moveLayerToIndex(layers, 'a', 99))).toEqual(['b', 'c', 'a']);
    expect(moveLayerToIndex(layers, 'b', 1)).toBe(layers);
    expect(moveLayerToIndex(layers, 'zzz', 0)).toBe(layers);
  });
});
