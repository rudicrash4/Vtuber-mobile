import { describe, expect, it } from 'vitest';
import { placePsdParts } from './psdPlacement';
import type { Layer, LayerGroup, Part, PartSource } from './model';
import { newLayerFromPart } from './model';

let n = 0;
const id = () => `id${n++}`;
function part(name: string, stack: number, left: number, top: number, w: number, h: number, over: Partial<PartSource> = {}): Part {
  const source: PartSource = { kind: 'psd', file: 'a.psd', docW: 200, docH: 300, left, top, stack, path: [], layerName: name, opacity: 1, blendMode: 'normal', ...over };
  return { id: `p-${name}`, projectId: 'pr', assetId: 'as', name, category: 'custom', x: 0, y: 0, w, h, order: stack, createdAt: 1, source };
}
const plain: Part = { id: 'png', projectId: 'pr', assetId: 'as2', name: 'png', category: 'eyes', x: 0, y: 0, w: 4, h: 4, order: 0, createdAt: 1 };

describe('placePsdParts', () => {
  const parts = [
    part('Front', 2, 60, 40, 80, 80, { opacity: 0.5 }),
    part('Back', 0, 0, 0, 200, 300),
    part('Eye', 1, -10, 70, 20, 10, { path: ['Wajah', 'Dalam'], hidden: true }),
  ];
  it('posisi dokumen (pusat dokumen = 0,0), urutan tumpukan, opacity, visibilitas, grup', () => {
    const r = placePsdParts(parts, [], [], id);
    expect(r.added.map((l) => l.partId)).toEqual(['p-Back', 'p-Eye', 'p-Front']);
    const by = new Map(r.added.map((l) => [l.partId, l]));
    expect([by.get('p-Back')!.x, by.get('p-Back')!.y]).toEqual([0, 0]);
    expect([by.get('p-Front')!.x, by.get('p-Front')!.y]).toEqual([60 + 40 - 100, 40 + 40 - 150]);
    expect(by.get('p-Eye')!.x).toBe(-10 + 10 - 100); // offset negatif dipertahankan
    expect(by.get('p-Front')!.opacity).toBe(0.5);
    expect(by.get('p-Eye')!.visible).toBe(false);
    expect(by.get('p-Back')!.visible).toBe(true);
    expect(by.get('p-Eye')!.groupId).toBe(r.groups[0].id);
    expect(r.groups[0].name).toBe('Wajah / Dalam');
    expect(by.get('p-Back')!.groupId).toBe(null);
    for (const l of r.added) {
      const p = parts.find((x) => x.id === l.partId)!;
      expect([l.pivotX, l.pivotY, l.rotation, l.scaleX]).toEqual([p.w / 2, p.h / 2, 0, 1]);
    }
  });
  it('tidak menimpa rakitan yang ada, tidak menggandakan, dan melewati bagian non-PSD', () => {
    const ex = newLayerFromPart('old', plain, 5, 5);
    const exGroups: LayerGroup[] = [{ id: 'g0', name: 'Lama' }];
    const first = placePsdParts([...parts, plain], [ex], exGroups, id);
    expect(first.layers[0]).toBe(ex);
    expect(first.layers).toHaveLength(4);
    expect(first.groups[0]).toEqual(exGroups[0]);
    expect(first.added.every((l) => l.partId !== 'png')).toBe(true);
    const again = placePsdParts(parts, first.layers, first.groups, id);
    expect(again.added).toHaveLength(0);
    expect(again.alreadyPresent).toBe(3);
    expect(again.layers).toEqual(first.layers);
    const _typed: Layer[] = again.layers;
    expect(_typed.length).toBe(4);
  });
  it('bagian lama tanpa field hidden dianggap terlihat', () => {
    const r = placePsdParts([part('X', 0, 0, 0, 10, 10)], [], [], id);
    expect(r.added[0].visible).toBe(true);
  });
});
