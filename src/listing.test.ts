import { describe, expect, it } from 'vitest';
import { ALL_CATEGORIES, filterSort, matchesLayerFilter, matchesQuery } from './listing';

const items = [
  { name: 'bagian-10', category: 'head', w: 10, h: 10 },
  { name: 'Mata kiri', category: 'eyes', w: 20, h: 10 },
  { name: 'bagian-2', category: 'hair_front', w: 50, h: 40 },
  { name: 'mata kanan', category: 'eyes', w: 20, h: 12 },
];

describe('filterSort', () => {
  const base = { query: '', category: ALL_CATEGORIES, sort: 'urut' as const };
  it('urut mempertahankan urutan asal', () => {
    expect(filterSort(items, base).map((i) => i.name)).toEqual(items.map((i) => i.name));
  });
  it('pencarian tidak peka huruf besar dan kecil', () => {
    expect(filterSort(items, { ...base, query: ' MATA ' }).map((i) => i.name)).toEqual(['Mata kiri', 'mata kanan']);
    expect(matchesQuery('abc', '')).toBe(true);
    expect(matchesQuery('abc', 'x')).toBe(false);
  });
  it('filter kategori', () => {
    expect(filterSort(items, { ...base, category: 'eyes' })).toHaveLength(2);
    expect(filterSort(items, { ...base, category: 'mouth' })).toHaveLength(0);
  });
  it('urut nama memakai urutan numerik alami', () => {
    expect(filterSort(items, { ...base, sort: 'nama' }).map((i) => i.name)).toEqual([
      'bagian-2', 'bagian-10', 'mata kanan', 'Mata kiri',
    ]);
  });
  it('urut ukuran dari terbesar', () => {
    expect(filterSort(items, { ...base, sort: 'ukuran' })[0].name).toBe('bagian-2');
  });
  it('urut kategori mengikuti urutan z kategori', () => {
    const out = filterSort(items, { ...base, sort: 'kategori' }).map((i) => i.category);
    expect(out).toEqual(['head', 'eyes', 'eyes', 'hair_front']);
  });
  it('tidak mengubah array asli', () => {
    const copy = [...items];
    filterSort(items, { ...base, sort: 'nama' });
    expect(items).toEqual(copy);
  });
});

describe('matchesLayerFilter', () => {
  const l = { visible: true, locked: false, groupId: null };
  it('menyaring berdasarkan status', () => {
    expect(matchesLayerFilter(l, 'terlihat')).toBe(true);
    expect(matchesLayerFilter(l, 'tersembunyi')).toBe(false);
    expect(matchesLayerFilter({ ...l, locked: true }, 'terkunci')).toBe(true);
    expect(matchesLayerFilter({ ...l, groupId: 'g' }, 'berkelompok')).toBe(true);
    expect(matchesLayerFilter(l, 'berkelompok')).toBe(false);
  });
});
