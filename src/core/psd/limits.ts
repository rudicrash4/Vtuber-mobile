// Batas PSD Importer. Dasar: LIMITS PNG yang ada (dimensi/piksel) + anggaran khusus PSD.
// Angka dipilih konservatif untuk Android kelas entry-level; BELUM diukur di perangkat fisik.

import { LIMITS as PNG } from '../validation';
import { boundsSize, flatten } from './tree';
import type { PsdDoc } from './types';

export const PSD_LIMITS = {
  /** ukuran berkas */
  maxFileBytes: 100 * 1024 * 1024,
  /** sisi dokumen (sama dengan batas PNG) */
  maxDocDimension: PNG.maxDimension,
  maxDocPixels: 64_000_000,
  /** jumlah layer (tidak termasuk grup) */
  maxLayers: 300,
  /** satu layer */
  maxLayerPixels: PNG.maxPixels,
  /** total piksel layer terpilih (layer didekode satu per satu; angka ini membatasi total pekerjaan) */
  maxSelectedPixels: 80_000_000,
  warnSelectedPixels: 24_000_000,
  /** sisi maksimum satu atlas hasil (sprite sheet) */
  atlasMaxSide: 4096,
  atlasPadding: 2,
  maxBitsPerChannel: 16,
} as const;

export interface LimitReport {
  errors: string[];
  warnings: string[];
}

export const mb = (b: number) => `${(b / 1024 / 1024).toFixed(1).replace('.', ',')} MB`;

export function validatePsdFile(file: { name: string; size: number }): LimitReport {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!/\.psd$/i.test(file.name)) errors.push('Format tidak didukung. Pilih berkas berekstensi .psd (PSB belum didukung).');
  if (file.size === 0) errors.push('Berkas kosong.');
  if (file.size > PSD_LIMITS.maxFileBytes) {
    errors.push(`Berkas terlalu besar (${mb(file.size)}). Batas ${mb(PSD_LIMITS.maxFileBytes)}. Kecilkan PSD atau ekspor sebagian layer.`);
  }
  return { errors, warnings };
}

/** Memeriksa dokumen hasil analisis struktur (belum ada piksel yang didekode). */
export function validatePsdDoc(doc: PsdDoc): LimitReport {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (doc.width < 1 || doc.height < 1) errors.push('Dimensi dokumen tidak valid.');
  if (doc.width > PSD_LIMITS.maxDocDimension || doc.height > PSD_LIMITS.maxDocDimension) {
    errors.push(`Dokumen ${doc.width}×${doc.height} melebihi batas ${PSD_LIMITS.maxDocDimension}×${PSD_LIMITS.maxDocDimension} piksel. Perkecil kanvas PSD.`);
  }
  if (doc.width * doc.height > PSD_LIMITS.maxDocPixels) errors.push('Total piksel dokumen terlalu besar untuk perangkat ini.');
  if (doc.bitsPerChannel > PSD_LIMITS.maxBitsPerChannel) {
    errors.push(`Kedalaman warna ${doc.bitsPerChannel}-bit belum didukung. Ubah ke 8-bit atau 16-bit di Photoshop.`);
  }
  const layers = flatten(doc.roots).filter((e) => e.node.kind === 'layer');
  if (layers.length === 0) errors.push('PSD tidak berisi layer.');
  if (layers.length > PSD_LIMITS.maxLayers) {
    errors.push(`Jumlah layer ${layers.length} melebihi batas ${PSD_LIMITS.maxLayers}. Gabungkan layer atau pecah PSD.`);
  }
  for (const e of layers) {
    const { w, h } = boundsSize(e.node.bounds);
    if (w * h > PSD_LIMITS.maxLayerPixels) {
      warnings.push(`Layer "${e.node.name}" sangat besar (${w}×${h}) dan tidak dapat diimpor.`);
    }
  }
  return { errors, warnings };
}

/** Jumlah piksel (dan estimasi byte RGBA) untuk sekumpulan ukuran layer. */
export function estimateSelected(sizes: ReadonlyArray<{ w: number; h: number }>): { pixels: number; bytes: number; peakBytes: number } {
  let pixels = 0;
  let peak = 0;
  for (const s of sizes) {
    const p = s.w * s.h;
    pixels += p;
    peak = Math.max(peak, p);
  }
  // puncak: satu layer terdekode (RGBA) + atlas yang sedang disusun (maks atlasMaxSide^2)
  const atlas = Math.min(pixels, PSD_LIMITS.atlasMaxSide * PSD_LIMITS.atlasMaxSide);
  return { pixels, bytes: pixels * 4, peakBytes: (peak + atlas) * 4 };
}

export function checkSelected(sizes: ReadonlyArray<{ w: number; h: number }>): LimitReport {
  const errors: string[] = [];
  const warnings: string[] = [];
  const est = estimateSelected(sizes);
  if (est.pixels > PSD_LIMITS.maxSelectedPixels) {
    errors.push(`Layer terpilih terlalu besar (${(est.pixels / 1e6).toFixed(1).replace('.', ',')} juta piksel; batas ${PSD_LIMITS.maxSelectedPixels / 1e6} juta). Pilih lebih sedikit layer atau impor sebagian saja.`);
  } else if (est.pixels > PSD_LIMITS.warnSelectedPixels) {
    warnings.push('Layer terpilih besar; proses bisa lama dan memakai banyak memori. Pertimbangkan mengimpor sebagian layer.');
  }
  if (sizes.some((s) => s.w * s.h > PSD_LIMITS.maxLayerPixels)) {
    errors.push('Ada layer terpilih yang melebihi batas ukuran satu layer; batalkan pilihan layer tersebut.');
  }
  return { errors, warnings };
}
