// Pemuatan sprite sheet ke ImageBitmap dan pembacaan piksel per pita/area.
// Byte PNG asli di IndexedDB tidak pernah diubah; semua pemrosesan hanya membaca.

import type { SpriteAsset } from './storage/db';
import type { Rect } from './core/geometry';
import type { BandReader } from './core/slicing';

const cache = new Map<string, Promise<ImageBitmap>>();

export function loadSheet(asset: SpriteAsset): Promise<ImageBitmap> {
  let p = cache.get(asset.id);
  if (!p) {
    p = createImageBitmap(new Blob([asset.data], { type: asset.mime }));
    cache.set(asset.id, p);
    p.catch(() => cache.delete(asset.id));
  }
  return p;
}

/** Melepas bitmap dari memori (panggil saat meninggalkan halaman editor). */
export function releaseSheets(): void {
  for (const p of cache.values()) p.then((b) => b.close()).catch(() => undefined);
  cache.clear();
}

/** Pembaca pita baris yang hemat memori: hanya `bandRows` baris sekaligus yang didekode ke RGBA. */
export function makeBandReader(bitmap: ImageBitmap, bandRows = 256): BandReader {
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = Math.min(bandRows, bitmap.height);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas 2D tidak tersedia di browser ini.');
  return (y0, rows) => {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, y0, bitmap.width, rows, 0, 0, bitmap.width, rows);
    return ctx.getImageData(0, 0, bitmap.width, rows).data;
  };
}

/** Data RGBA suatu area sheet (untuk "rapatkan kotak"). */
export function readRegion(bitmap: ImageBitmap, rect: Rect): ImageData {
  const canvas = document.createElement('canvas');
  canvas.width = rect.w;
  canvas.height = rect.h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas 2D tidak tersedia di browser ini.');
  ctx.drawImage(bitmap, rect.x, rect.y, rect.w, rect.h, 0, 0, rect.w, rect.h);
  return ctx.getImageData(0, 0, rect.w, rect.h);
}

/** Kanvas pratinjau satu bagian (dipotong dari sheet), muat dalam kotak `size`. */
export function partThumbnail(bitmap: ImageBitmap, rect: Rect, size = 72): HTMLCanvasElement {
  const scale = Math.min(size / rect.w, size / rect.h, 1);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(rect.w * scale));
  canvas.height = Math.max(1, Math.round(rect.h * scale));
  canvas.className = 'part-thumb';
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap, rect.x, rect.y, rect.w, rect.h, 0, 0, canvas.width, canvas.height);
  }
  return canvas;
}

let probe: CanvasRenderingContext2D | null = null;

/** Alpha (0-255) piksel pada koordinat sheet; 0 bila di luar gambar. Dipakai untuk memilih layer yang akurat. */
export function alphaAt(bitmap: ImageBitmap, x: number, y: number): number {
  const px = Math.floor(x);
  const py = Math.floor(y);
  if (px < 0 || py < 0 || px >= bitmap.width || py >= bitmap.height) return 0;
  if (!probe) {
    const c = document.createElement('canvas');
    c.width = c.height = 1;
    probe = c.getContext('2d', { willReadFrequently: true });
  }
  if (!probe) return 255;
  probe.clearRect(0, 0, 1, 1);
  probe.drawImage(bitmap, px, py, 1, 1, 0, 0, 1, 1);
  return probe.getImageData(0, 0, 1, 1).data[3];
}

/** Pola kotak-kotak untuk menandai area transparan. */
export function checkerPattern(ctx: CanvasRenderingContext2D, cell = 12): CanvasPattern | null {
  const c = document.createElement('canvas');
  c.width = c.height = cell * 2;
  const g = c.getContext('2d');
  if (!g) return null;
  g.fillStyle = '#2a2940';
  g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = '#34334d';
  g.fillRect(0, 0, cell, cell);
  g.fillRect(cell, cell, cell, cell);
  return ctx.createPattern(c, 'repeat');
}
