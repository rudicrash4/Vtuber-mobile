// Deteksi bagian sprite otomatis: connected-component labeling berbasis "run" per baris.
// Memproses gambar per pita baris (band) sehingga memori tetap kecil walau sheet besar,
// dan memberi kesempatan UI bernapas di antara pita.

import { rectsTouch, unionRects, type Rect } from './geometry';

export interface SliceOptions {
  /** Piksel dianggap solid bila alpha > ambang (0-254). */
  alphaThreshold: number;
  /** Buang hasil dengan jumlah piksel solid di bawah nilai ini (setelah penggabungan). */
  minArea: number;
  /** Gabungkan kotak yang jaraknya <= nilai ini (piksel). 0 = tidak menggabungkan. */
  mergeGap: number;
}

export const DEFAULT_SLICE_OPTIONS: SliceOptions = {
  alphaThreshold: 8,
  minArea: 16,
  mergeGap: 0,
};

export interface Candidate extends Rect {
  /** Jumlah piksel solid di dalam komponen. */
  area: number;
}

/** Mengembalikan data RGBA untuk `rows` baris mulai dari y0 (panjang = width * rows * 4). */
export type BandReader = (y0: number, rows: number) => Uint8ClampedArray | Promise<Uint8ClampedArray>;

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

export async function detectPartsStreaming(
  width: number,
  height: number,
  readBand: BandReader,
  options: Partial<SliceOptions> = {},
  onProgress?: (fraction: number) => void,
  bandRows = 256,
): Promise<Candidate[]> {
  const opts = { ...DEFAULT_SLICE_OPTIONS, ...options };
  const thr = Math.max(0, Math.min(254, opts.alphaThreshold));

  const parent: number[] = [];
  const minX: number[] = [];
  const minY: number[] = [];
  const maxX: number[] = [];
  const maxY: number[] = [];
  const area: number[] = [];

  const find = (a: number): number => {
    let root = a;
    while (parent[root] !== root) root = parent[root];
    while (parent[a] !== root) {
      const next = parent[a];
      parent[a] = root;
      a = next;
    }
    return root;
  };

  const union = (a: number, b: number): number => {
    const ra = find(a);
    const rb = find(b);
    if (ra === rb) return ra;
    parent[rb] = ra;
    minX[ra] = Math.min(minX[ra], minX[rb]);
    minY[ra] = Math.min(minY[ra], minY[rb]);
    maxX[ra] = Math.max(maxX[ra], maxX[rb]);
    maxY[ra] = Math.max(maxY[ra], maxY[rb]);
    area[ra] += area[rb];
    return ra;
  };

  let prevS: number[] = [];
  let prevE: number[] = [];
  let prevL: number[] = [];

  for (let y0 = 0; y0 < height; y0 += bandRows) {
    const rows = Math.min(bandRows, height - y0);
    const data = await readBand(y0, rows);
    if (data.length < width * rows * 4) {
      throw new Error('Data piksel tidak lengkap saat membaca pita gambar.');
    }

    for (let r = 0; r < rows; r++) {
      const y = y0 + r;
      const base = r * width * 4;
      const curS: number[] = [];
      const curE: number[] = [];
      const curL: number[] = [];
      let jb = 0;

      let x = 0;
      while (x < width) {
        if (data[base + x * 4 + 3] <= thr) {
          x++;
          continue;
        }
        const s = x;
        while (x < width && data[base + x * 4 + 3] > thr) x++;
        const e = x - 1;

        // Cari run baris sebelumnya yang bersentuhan (konektivitas 8 arah).
        while (jb < prevS.length && prevE[jb] < s - 1) jb++;
        let label = -1;
        for (let j = jb; j < prevS.length && prevS[j] <= e + 1; j++) {
          label = label === -1 ? find(prevL[j]) : union(label, prevL[j]);
        }

        const len = e - s + 1;
        if (label === -1) {
          label = parent.length;
          parent.push(label);
          minX.push(s);
          minY.push(y);
          maxX.push(e);
          maxY.push(y);
          area.push(len);
        } else {
          label = find(label);
          minX[label] = Math.min(minX[label], s);
          maxX[label] = Math.max(maxX[label], e);
          maxY[label] = y;
          area[label] += len;
        }
        curS.push(s);
        curE.push(e);
        curL.push(label);
      }

      prevS = curS;
      prevE = curE;
      prevL = curL;
    }

    onProgress?.(Math.min(1, (y0 + rows) / height));
    await tick();
  }

  let result: Candidate[] = [];
  for (let i = 0; i < parent.length; i++) {
    if (parent[i] !== i) continue;
    result.push({
      x: minX[i],
      y: minY[i],
      w: maxX[i] - minX[i] + 1,
      h: maxY[i] - minY[i] + 1,
      area: area[i],
    });
  }

  if (opts.mergeGap > 0) result = mergeNearby(result, opts.mergeGap);
  result = result.filter((c) => c.area >= opts.minArea);
  return sortReadingOrder(result);
}

/** Versi untuk data RGBA yang sudah lengkap di memori (dipakai tes dan gambar kecil). */
export function detectParts(
  image: { width: number; height: number; data: Uint8ClampedArray },
  options: Partial<SliceOptions> = {},
): Promise<Candidate[]> {
  const { width, height, data } = image;
  return detectPartsStreaming(
    width,
    height,
    (y0, rows) => data.subarray(y0 * width * 4, (y0 + rows) * width * 4),
    options,
  );
}

/** Menggabungkan kandidat yang berdekatan (<= gap) sampai tidak ada lagi yang bisa digabung. */
export function mergeNearby(items: Candidate[], gap: number): Candidate[] {
  const list = items.map((c) => ({ ...c }));
  let merged = true;
  while (merged) {
    merged = false;
    outer: for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        if (rectsTouch(list[i], list[j], gap)) {
          const u = unionRects(list[i], list[j]);
          list[i] = { ...u, area: list[i].area + list[j].area };
          list.splice(j, 1);
          merged = true;
          break outer;
        }
      }
    }
  }
  return list;
}

/** Urutan baca: baris dari atas ke bawah (pita setinggi median tinggi bagian), lalu kiri ke kanan. */
export function sortReadingOrder<T extends Rect>(items: T[]): T[] {
  if (items.length < 2) return [...items];
  const heights = items.map((i) => i.h).sort((a, b) => a - b);
  const band = Math.max(1, heights[Math.floor(heights.length / 2)]);
  return [...items].sort((a, b) => {
    const ra = Math.floor((a.y + a.h / 2) / band);
    const rb = Math.floor((b.y + b.h / 2) / band);
    return ra !== rb ? ra - rb : a.x - b.x;
  });
}

/**
 * Batas piksel solid di dalam data RGBA suatu area (koordinat relatif terhadap area).
 * Mengembalikan null bila tidak ada piksel solid.
 */
export function opaqueBounds(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  alphaThreshold = DEFAULT_SLICE_OPTIONS.alphaThreshold,
): Rect | null {
  let x1 = width;
  let y1 = height;
  let x2 = -1;
  let y2 = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * 4 + 3] > alphaThreshold) {
        if (x < x1) x1 = x;
        if (x > x2) x2 = x;
        if (y < y1) y1 = y;
        if (y > y2) y2 = y;
      }
    }
  }
  if (x2 < 0) return null;
  return { x: x1, y: y1, w: x2 - x1 + 1, h: y2 - y1 + 1 };
}

export function defaultPartName(index: number): string {
  return `bagian-${index + 1}`;
}
