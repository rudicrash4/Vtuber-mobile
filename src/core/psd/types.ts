// Tipe PSD Importer (Fase 6.1). Murni: tidak bergantung pada parser, DOM, maupun penyimpanan.
// Adaptor parser (src/platform/web/psdReader.ts) menerjemahkan keluaran library ke tipe ini.

/** Fitur Photoshop yang tidak direproduksi persis oleh importer; dilaporkan sebagai peringatan. */
export type PsdFeature =
  | 'blend-mode' // mode campur selain normal/pass through
  | 'clipping' // clipping mask
  | 'adjustment' // adjustment layer (tidak punya piksel)
  | 'smart-object' // smart object (hanya hasil render yang tersimpan)
  | 'effects' // layer effects (bayangan, stroke, dll.): tidak ikut diekspor
  | 'text' // layer teks (piksel hasil render)
  | 'vector' // shape vektor (piksel hasil render)
  | 'mask' // layer mask: tidak diterapkan pada piksel
  | 'cmyk-or-gray'; // mode warna bukan RGB dikonversi parser

export interface PsdBounds {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface PsdNode {
  /** id stabil di dalam satu sesi analisis (urutan penelusuran), bukan id penyimpanan */
  id: string;
  name: string;
  kind: 'layer' | 'group';
  /** visibilitas milik layer/grup itu sendiri */
  hidden: boolean;
  /** 0..1 */
  opacity: number;
  blendMode: string;
  bounds: PsdBounds;
  /** true bila parser mengizinkan membaca piksel (grup dan adjustment layer: false) */
  hasPixels: boolean;
  features: PsdFeature[];
  /** anak, urutan tampil: indeks 0 = paling BELAKANG (sama dengan urutan di berkas PSD) */
  children: PsdNode[];
}

export interface PsdDoc {
  fileName: string;
  fileBytes: number;
  width: number;
  height: number;
  /** kedalaman bit per kanal (8/16/32) */
  bitsPerChannel: number;
  roots: PsdNode[];
}

export const PSD_FEATURE_TEXT: Record<PsdFeature, string> = {
  'blend-mode': 'mode campur (blend mode) tidak diterapkan; piksel diekspor apa adanya',
  clipping: 'clipping mask tidak diterapkan; layer diekspor tanpa dipotong oleh layer di bawahnya',
  adjustment: 'adjustment layer tidak punya piksel sendiri dan dilewati',
  'smart-object': 'smart object: hanya hasil render yang diekspor, bukan isi aslinya',
  effects: 'layer effects (bayangan, stroke, dll.) tidak ikut diekspor',
  text: 'layer teks diekspor sebagai piksel hasil render, bukan teks yang bisa diedit',
  vector: 'shape vektor diekspor sebagai piksel hasil render',
  mask: 'layer mask tidak diterapkan pada piksel layer',
  'cmyk-or-gray': 'mode warna bukan RGB; warna dikonversi parser dan bisa sedikit berbeda dari Photoshop',
};

/** Kata kunci pilihan pengguna per layer. */
export interface PsdEntryOptions {
  name: string;
  category: string;
}
