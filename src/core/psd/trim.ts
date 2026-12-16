// Operasi piksel murni (tanpa canvas): batas piksel tidak transparan dan konversi kedalaman bit.

export interface Pixels {
  width: number;
  height: number;
  /** RGBA; 8-bit (Uint8*) atau 16-bit (Uint16Array) */
  data: Uint8Array | Uint8ClampedArray | Uint16Array;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Kotak terkecil yang memuat semua piksel dengan alpha > 0. null bila layer benar-benar transparan. */
export function opaqueBounds(p: Pixels): Rect | null {
  const { width: w, height: h, data } = p;
  let minX = w;
  let minY = h;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < h; y++) {
    const row = y * w * 4;
    for (let x = 0; x < w; x++) {
      if (data[row + x * 4 + 3] !== 0) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        maxY = y;
      }
    }
  }
  if (maxX < 0) return null;
  return { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
}

/** 8-bit RGBA dari data 8/16-bit (16-bit: byte tinggi). Data 8-bit dikembalikan tanpa salinan. */
export function to8bit(p: Pixels): Uint8ClampedArray {
  const d = p.data;
  if (d instanceof Uint16Array) {
    const out = new Uint8ClampedArray(d.length);
    for (let i = 0; i < out.length; i++) out[i] = d[i] >> 8;
    return out;
  }
  return d instanceof Uint8ClampedArray ? d : new Uint8ClampedArray(d.buffer, d.byteOffset, d.byteLength);
}
