// Model data editor sprite (Fase 2). Sumber sprite sheet tidak pernah diubah:
// sebuah Part hanya merujuk kotak (x,y,w,h) pada sheet aslinya.

/** Asal bagian yang diimpor dari PSD (Fase 6.1). Opsional: bagian dari PNG/slicing tidak memilikinya. */
export interface PartSource {
  kind: 'psd';
  file: string;
  /** ukuran kanvas dokumen PSD */
  docW: number;
  docH: number;
  /** posisi pojok kiri-atas bagian pada kanvas dokumen (piksel) */
  left: number;
  top: number;
  /** urutan tumpukan di PSD, 0 = paling belakang */
  stack: number;
  /** nama grup induk, terluar dulu */
  path: string[];
  layerName: string;
  opacity: number;
  blendMode: string;
  /** tersembunyi di PSD (termasuk lewat grup induk); layer rakitan dibuat tidak terlihat */
  hidden?: boolean;
}

export interface Part {
  id: string;
  projectId: string;
  assetId: string;
  name: string;
  /** id kategori (lihat categories.ts); 'custom' untuk bebas */
  category: string;
  x: number;
  y: number;
  w: number;
  h: number;
  /** urutan tampil dalam daftar (reading order) */
  order: number;
  createdAt: number;
  /** hanya ada pada bagian hasil impor PSD */
  source?: PartSource;
}

export interface Layer {
  id: string;
  partId: string;
  /** posisi pivot di dunia */
  x: number;
  y: number;
  /** radian */
  rotation: number;
  scaleX: number;
  scaleY: number;
  /** pivot dalam piksel lokal bagian */
  pivotX: number;
  pivotY: number;
  opacity: number;
  visible: boolean;
  locked: boolean;
  groupId: string | null;
}

export interface LayerGroup {
  id: string;
  name: string;
}

/** Rakitan karakter satu proyek. Urutan `layers`: indeks 0 = paling belakang. */
export interface Assembly {
  projectId: string;
  layers: Layer[];
  groups: LayerGroup[];
  updatedAt: number;
}

export function newLayerFromPart(
  id: string,
  part: Pick<Part, 'id' | 'w' | 'h'>,
  x: number,
  y: number,
): Layer {
  return {
    id,
    partId: part.id,
    x,
    y,
    rotation: 0,
    scaleX: 1,
    scaleY: 1,
    pivotX: part.w / 2,
    pivotY: part.h / 2,
    opacity: 1,
    visible: true,
    locked: false,
    groupId: null,
  };
}
