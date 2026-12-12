import type { VideoSurface } from '../../platform/ports';
// Antarmuka detektor (MediaPipe di produksi; detektor palsu pada tes). Memisahkan pipeline dari pustaka.

import type { DetectionFrame } from './types';

export type ModelErrorCode = 'unsupported' | 'lib' | 'assets-missing' | 'download' | 'init';

export const MODEL_MESSAGES: Record<ModelErrorCode, string> = {
  unsupported: 'Browser ini tidak mendukung WebAssembly yang dibutuhkan model tracking.',
  lib: 'Pustaka tracking gagal dimuat. Muat ulang halaman; bila berulang, kemungkinan situs belum lengkap ter-deploy.',
  'assets-missing': 'File model tracking tidak ditemukan di situs ini (belum ikut ter-deploy). Hubungi pemilik situs atau coba lagi nanti.',
  download: 'Model tracking gagal diunduh. Periksa koneksi internet lalu coba lagi. Setelah berhasil sekali, model tersimpan untuk dipakai offline.',
  init: 'Model tracking gagal diinisialisasi pada perangkat ini (WebGL/GPU atau memori tidak cukup).',
};

export class ModelLoadError extends Error {
  constructor(
    readonly code: ModelErrorCode,
    detail?: string,
  ) {
    super(MODEL_MESSAGES[code] + (detail ? ` (${detail})` : ''));
    this.name = 'ModelLoadError';
  }
}

export interface Want {
  face: boolean;
  pose: boolean;
}

export interface Detector {
  /** 'GPU' | 'CPU' */
  readonly delegate: string;
  readonly hasPose: boolean;
  /** Memuat model pose bila belum dimuat (dipanggil saat pengguna mengaktifkan tracking badan). */
  ensurePose(): Promise<void>;
  /** Menjalankan model pada frame video saat ini (sinkron). */
  detect(video: VideoSurface, tMs: number, want: Want): DetectionFrame;
  close(): void;
}

/** Tahap pemuatan yang diukur (ms): manifest, pustaka JS, unduh/baca model, inisialisasi detektor. */
export type LoadPhase = 'manifest' | 'library' | 'download' | 'init';

export interface LoaderOptions {
  pose: boolean;
  onProgress?: (text: string, fraction?: number) => void;
  onTiming?: (phase: LoadPhase, ms: number) => void;
}

export type DetectorLoader = (opts: LoaderOptions) => Promise<Detector>;
