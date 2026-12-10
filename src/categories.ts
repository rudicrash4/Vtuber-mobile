/**
 * Kategori/slot karakter awal (SPECIFICATION 2.2 dan master prompt bagian 4).
 * Slot boleh kosong dan kategori kustom diperbolehkan: nilai `custom` dipakai untuk bagian bebas.
 * `z` adalah urutan layer awal (kecil = di belakang). Hanya saran awal; pengguna dapat mengubah urutan.
 */
export interface CategoryDef {
  id: string;
  label: string;
  z: number;
}

export const CATEGORIES: readonly CategoryDef[] = [
  { id: 'hair_back', label: 'Rambut belakang', z: 0 },
  { id: 'waist', label: 'Pinggang', z: 1 },
  { id: 'abdomen', label: 'Perut', z: 2 },
  { id: 'chest', label: 'Dada', z: 3 },
  { id: 'neck', label: 'Leher', z: 4 },
  { id: 'head', label: 'Kepala/wajah', z: 5 },
  { id: 'eyes', label: 'Mata', z: 6 },
  { id: 'pupils', label: 'Pupil', z: 7 },
  { id: 'eyebrows', label: 'Alis', z: 8 },
  { id: 'mouth', label: 'Mulut', z: 9 },
  { id: 'hair_side', label: 'Rambut samping', z: 10 },
  { id: 'hair_front', label: 'Rambut depan', z: 11 },
  { id: 'accessory', label: 'Aksesori', z: 12 },
  { id: 'custom', label: 'Kustom/lainnya', z: 13 },
] as const;

export const DEFAULT_CATEGORY = 'custom';

const BY_ID = new Map(CATEGORIES.map((c) => [c.id, c]));

export function categoryLabel(id: string): string {
  return BY_ID.get(id)?.label ?? id;
}

export function categoryZ(id: string): number {
  return BY_ID.get(id)?.z ?? CATEGORIES.length;
}

export function isKnownCategory(id: string): boolean {
  return BY_ID.has(id);
}
