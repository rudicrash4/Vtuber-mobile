// Penyusun atlas (sprite sheet) sederhana: rak (shelf) dengan padding. Murni dan deterministik.

export interface AtlasItem {
  key: string;
  w: number;
  h: number;
}

export interface Placed {
  key: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Atlas {
  width: number;
  height: number;
  items: Placed[];
}

export interface PackResult {
  atlases: Atlas[];
  /** item yang tidak muat (lebih besar dari sisi maksimum) */
  oversized: string[];
}

/**
 * Menyusun item ke satu atau beberapa atlas dengan sisi <= maxSide. Urutan masukan dipertahankan
 * (tidak diurutkan ulang per tinggi) supaya urutan layer tetap terbaca di pustaka; bila atlas penuh,
 * atlas baru dimulai.
 */
export function packAtlases(items: readonly AtlasItem[], maxSide: number, padding: number): PackResult {
  const atlases: Atlas[] = [];
  const oversized: string[] = [];
  let cur: Atlas | null = null;
  let x = 0;
  let y = 0;
  let rowH = 0;

  const start = (): Atlas => {
    const a: Atlas = { width: 0, height: 0, items: [] };
    atlases.push(a);
    cur = a;
    x = 0;
    y = 0;
    rowH = 0;
    return a;
  };

  for (const it of items) {
    if (it.w > maxSide || it.h > maxSide) {
      oversized.push(it.key);
      continue;
    }
    let a: Atlas = cur ?? start();
    if (x > 0 && x + it.w > maxSide) {
      x = 0;
      y += rowH + padding;
      rowH = 0;
    }
    if (y + it.h > maxSide) a = start();
    a.items.push({ key: it.key, x, y, w: it.w, h: it.h });
    a.width = Math.max(a.width, x + it.w);
    a.height = Math.max(a.height, y + it.h);
    x += it.w + padding;
    rowH = Math.max(rowH, it.h);
  }
  return { atlases, oversized };
}
