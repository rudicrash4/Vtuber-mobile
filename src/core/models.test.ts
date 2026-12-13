import { describe, expect, it } from 'vitest';
import type { Assembly, Layer } from './model';
import {
  MAX_MODELS_PER_PROJECT, activeAfterDelete, canCreateModel, canDeleteModel, cleanModelName, cloneAssembly, cloneRig,
  copyName, groupPartsBySheet, nextModelName, partUsageCount, usedPartIds, type Model,
} from './models';
import { makeBone, type Rig } from './rig';

const M = (id: string, name = id): Model => ({ id, projectId: 'p', name, createdAt: 1, updatedAt: 1 });
const L = (id: string, partId: string, groupId: string | null = null): Layer => ({ id, partId, x: 1, y: 2, rotation: 0, scaleX: 1, scaleY: 1, pivotX: 0, pivotY: 0, opacity: 1, visible: true, locked: false, groupId });
const asm = (layers: Layer[]): Assembly => ({ projectId: 'p', layers, groups: [{ id: 'g', name: 'G', collapsed: false } as never], updatedAt: 1 });

describe('nama model', () => {
  it('nama otomatis dan salinan tidak bentrok', () => {
    expect(nextModelName([])).toBe('Model 1');
    expect(nextModelName(['Model 1', 'model 2'])).toBe('Model 3');
    expect(copyName('A', ['A'])).toBe('A (salinan)');
    expect(copyName('A', ['A', 'A (salinan)'])).toBe('A (salinan 2)');
  });
  it('menolak nama kosong dan merapikan spasi', () => {
    expect(() => cleanModelName('   ')).toThrow('kosong');
    expect(cleanModelName('  Halo   dunia ')).toBe('Halo dunia');
  });
});

describe('aturan jumlah dan penghapusan', () => {
  it('model terakhir tidak boleh dihapus; ada batas jumlah', () => {
    expect(canDeleteModel([M('a')])).toBe(false);
    expect(canDeleteModel([M('a'), M('b')])).toBe(true);
    expect(canCreateModel(Array.from({ length: MAX_MODELS_PER_PROJECT }, (_, i) => M(String(i))))).toBe(false);
  });
  it('model aktif setelah hapus', () => {
    const ms = [M('a'), M('b'), M('c')];
    expect(activeAfterDelete(ms, 'b', 'a')).toBe('a');
    expect(activeAfterDelete(ms, 'a', 'a')).toBe('b');
    expect(activeAfterDelete([M('a')], 'a', 'a')).toBeNull();
  });
});

describe('menggandakan model tidak membagi state', () => {
  it('perubahan salinan rakitan/rig tidak memengaruhi asli, partId sama (aset dipakai bersama)', () => {
    const a = asm([L('l1', 'part-1', 'g')]);
    const c = cloneAssembly(a);
    c.layers[0].x = 999;
    c.layers.push(L('l2', 'part-1'));
    expect(a.layers).toHaveLength(1);
    expect(a.layers[0].x).toBe(1);
    expect(c.layers[0].partId).toBe(a.layers[0].partId);
    const rig: Rig = { projectId: 'p', template: 'kosong' as never, bones: [makeBone({ id: 'b', name: 'B' })], bindings: [{ layerId: 'l1', boneId: 'b' }], updatedAt: 1 };
    const r = cloneRig(rig);
    r.bones[0].name = 'X';
    r.bindings.pop();
    expect(rig.bones[0].name).toBe('B');
    expect(rig.bindings).toHaveLength(1);
  });
  it('cloneAssembly dapat membuang layer yang bagiannya tidak valid', () => {
    const c = cloneAssembly(asm([L('l1', 'ada'), L('l2', 'hantu')]), new Set(['ada']));
    expect(c.layers.map((l) => l.id)).toEqual(['l1']);
  });
});

describe('pustaka aset dikelompokkan per sprite sheet', () => {
  const parts = [
    { id: 'p1', assetId: 'A', name: 'Mata kiri', category: 'eyes' },
    { id: 'p2', assetId: 'B', name: 'Rambut', category: 'hair' },
    { id: 'p3', assetId: 'A', name: 'Mulut', category: 'mouth' },
  ];
  it('mengelompokkan per sheet mengikuti urutan sheet', () => {
    const g = groupPartsBySheet(parts, ['B', 'A']);
    expect(g.map((x) => x.assetId)).toEqual(['B', 'A']);
    expect(g[1].parts.map((p) => p.id)).toEqual(['p1', 'p3']);
  });
  it('filter sheet, kategori, dan pencarian', () => {
    expect(groupPartsBySheet(parts, ['A', 'B'], { assetId: 'B' }).map((x) => x.assetId)).toEqual(['B']);
    expect(groupPartsBySheet(parts, ['A', 'B'], { category: 'mouth' })[0].parts[0].id).toBe('p3');
    expect(groupPartsBySheet(parts, ['A', 'B'], { query: 'RAMB' })[0].parts[0].id).toBe('p2');
    expect(groupPartsBySheet(parts, ['A', 'B'], { query: 'zzz' })).toEqual([]);
  });
  it('bagian yang sama dipakai dua model dihitung per model', () => {
    const m1 = asm([L('l1', 'p1'), L('l2', 'p1')]);
    const m2 = asm([L('x', 'p1')]);
    expect(partUsageCount(m1).get('p1')).toBe(2);
    expect(partUsageCount(m2).get('p1')).toBe(1);
    expect(usedPartIds(undefined).size).toBe(0);
    expect([...usedPartIds(m1)]).toEqual(['p1']);
  });
});
