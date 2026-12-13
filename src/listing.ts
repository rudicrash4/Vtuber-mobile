// Pencarian, filter kategori, dan pengurutan daftar (bagian maupun layer). Fungsi murni agar mudah diuji.

import { categoryZ } from './core/categories';

export type PartSort = 'urut' | 'nama' | 'ukuran' | 'kategori';

export interface Listable {
  name: string;
  category: string;
  w: number;
  h: number;
}

export interface ListQuery {
  query: string;
  /** 'semua' = tanpa filter kategori */
  category: string;
  sort: PartSort;
}

export const ALL_CATEGORIES = 'semua';

const collator = new Intl.Collator('id', { numeric: true, sensitivity: 'base' });

/** Mencocokkan teks tanpa memperhatikan huruf besar/kecil dan spasi ganda. */
export function matchesQuery(name: string, query: string): boolean {
  const q = query.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!q) return true;
  return name.toLowerCase().includes(q);
}

/** Mengembalikan salinan daftar yang sudah difilter dan diurutkan; urutan asal dipertahankan untuk 'urut' (stabil). */
export function filterSort<T extends Listable>(items: readonly T[], o: ListQuery): T[] {
  const indexed = items
    .map((item, i) => ({ item, i }))
    .filter(({ item }) => (o.category === ALL_CATEGORIES || item.category === o.category) && matchesQuery(item.name, o.query));
  const cmp: Record<PartSort, (a: { item: T; i: number }, b: { item: T; i: number }) => number> = {
    urut: (a, b) => a.i - b.i,
    nama: (a, b) => collator.compare(a.item.name, b.item.name) || a.i - b.i,
    ukuran: (a, b) => b.item.w * b.item.h - a.item.w * a.item.h || a.i - b.i,
    kategori: (a, b) =>
      categoryZ(a.item.category) - categoryZ(b.item.category) || collator.compare(a.item.name, b.item.name) || a.i - b.i,
  };
  return indexed.sort(cmp[o.sort]).map((x) => x.item);
}

export type LayerFilter = 'semua' | 'terlihat' | 'tersembunyi' | 'terkunci' | 'berkelompok';

export interface LayerLike {
  visible: boolean;
  locked: boolean;
  groupId: string | null;
}

export function matchesLayerFilter(l: LayerLike, f: LayerFilter): boolean {
  switch (f) {
    case 'semua': return true;
    case 'terlihat': return l.visible;
    case 'tersembunyi': return !l.visible;
    case 'terkunci': return l.locked;
    case 'berkelompok': return l.groupId !== null;
  }
}
