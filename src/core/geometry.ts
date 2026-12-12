// Geometri murni untuk editor sprite: kotak (slice) dan transform layer.
// Tidak bergantung pada DOM agar dapat diuji di CI.

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Point {
  x: number;
  y: number;
}

export function normalizeRect(a: Point, b: Point): Rect {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) };
}

export function roundRect(r: Rect): Rect {
  const x = Math.round(r.x);
  const y = Math.round(r.y);
  return { x, y, w: Math.max(1, Math.round(r.x + r.w) - x), h: Math.max(1, Math.round(r.y + r.h) - y) };
}

/** Membatasi kotak agar berada di dalam area [0,width]x[0,height]. Mengembalikan null bila hasilnya kosong. */
export function clampRect(r: Rect, width: number, height: number): Rect | null {
  const x1 = Math.max(0, r.x);
  const y1 = Math.max(0, r.y);
  const x2 = Math.min(width, r.x + r.w);
  const y2 = Math.min(height, r.y + r.h);
  if (x2 - x1 < 1 || y2 - y1 < 1) return null;
  return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
}

export function pointInRect(p: Point, r: Rect): boolean {
  return p.x >= r.x && p.y >= r.y && p.x < r.x + r.w && p.y < r.y + r.h;
}

export function unionRects(a: Rect, b: Rect): Rect {
  const x1 = Math.min(a.x, b.x);
  const y1 = Math.min(a.y, b.y);
  const x2 = Math.max(a.x + a.w, b.x + b.w);
  const y2 = Math.max(a.y + a.h, b.y + b.h);
  return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
}

/** Apakah dua kotak (setelah diperluas `gap` piksel) saling bersinggungan/tumpang tindih. */
export function rectsTouch(a: Rect, b: Rect, gap = 0): boolean {
  return (
    a.x - gap < b.x + b.w &&
    b.x - gap < a.x + a.w &&
    a.y - gap < b.y + b.h &&
    b.y - gap < a.y + a.h
  );
}

/**
 * Membelah kotak pada koordinat `at` (dalam piksel sheet).
 * axis 'x' = garis vertikal (kiri/kanan), axis 'y' = garis horizontal (atas/bawah).
 * Mengembalikan null bila garis di luar kotak atau menghasilkan sisi kosong.
 */
export function splitRect(r: Rect, axis: 'x' | 'y', at: number): [Rect, Rect] | null {
  const cut = Math.round(at);
  if (axis === 'x') {
    if (cut <= r.x || cut >= r.x + r.w) return null;
    return [
      { x: r.x, y: r.y, w: cut - r.x, h: r.h },
      { x: cut, y: r.y, w: r.x + r.w - cut, h: r.h },
    ];
  }
  if (cut <= r.y || cut >= r.y + r.h) return null;
  return [
    { x: r.x, y: r.y, w: r.w, h: cut - r.y },
    { x: r.x, y: cut, w: r.w, h: r.y + r.h - cut },
  ];
}

export type Corner = 'nw' | 'ne' | 'sw' | 'se';

/** Menggeser satu sudut kotak ke titik `to`, sudut berlawanan tetap. */
export function resizeFromCorner(r: Rect, corner: Corner, to: Point, minSize = 1): Rect {
  const left = corner === 'nw' || corner === 'sw';
  const top = corner === 'nw' || corner === 'ne';
  const fixedX = left ? r.x + r.w : r.x;
  const fixedY = top ? r.y + r.h : r.y;
  let nx = to.x;
  let ny = to.y;
  if (left) nx = Math.min(nx, fixedX - minSize);
  else nx = Math.max(nx, fixedX + minSize);
  if (top) ny = Math.min(ny, fixedY - minSize);
  else ny = Math.max(ny, fixedY + minSize);
  return normalizeRect({ x: fixedX, y: fixedY }, { x: nx, y: ny });
}

// ---------------------------------------------------------------------------
// Transform layer (perakitan karakter)
// ---------------------------------------------------------------------------

/** Transform 2D sebuah layer. (x,y) adalah posisi pivot di dunia. */
export interface Transform {
  x: number;
  y: number;
  /** radian */
  rotation: number;
  scaleX: number;
  scaleY: number;
  /** pivot dalam piksel lokal bagian (0..w, 0..h) */
  pivotX: number;
  pivotY: number;
  /** ukuran bagian dalam piksel sheet */
  w: number;
  h: number;
}

/** Titik lokal (piksel bagian) -> dunia. */
export function localToWorld(t: Transform, lx: number, ly: number): Point {
  const dx = (lx - t.pivotX) * t.scaleX;
  const dy = (ly - t.pivotY) * t.scaleY;
  const cos = Math.cos(t.rotation);
  const sin = Math.sin(t.rotation);
  return { x: t.x + dx * cos - dy * sin, y: t.y + dx * sin + dy * cos };
}

/** Titik dunia -> lokal (piksel bagian). Mengembalikan null bila skala 0. */
export function worldToLocal(t: Transform, wx: number, wy: number): Point | null {
  if (t.scaleX === 0 || t.scaleY === 0) return null;
  const dx = wx - t.x;
  const dy = wy - t.y;
  const cos = Math.cos(-t.rotation);
  const sin = Math.sin(-t.rotation);
  const rx = dx * cos - dy * sin;
  const ry = dx * sin + dy * cos;
  return { x: rx / t.scaleX + t.pivotX, y: ry / t.scaleY + t.pivotY };
}

export function layerCorners(t: Transform): [Point, Point, Point, Point] {
  return [
    localToWorld(t, 0, 0),
    localToWorld(t, t.w, 0),
    localToWorld(t, t.w, t.h),
    localToWorld(t, 0, t.h),
  ];
}

/** Kotak pembatas sejajar sumbu (AABB) dari layer yang sudah ditransformasi. */
export function layerBounds(t: Transform): Rect {
  const c = layerCorners(t);
  const xs = c.map((p) => p.x);
  const ys = c.map((p) => p.y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

/** Hit test: apakah titik dunia berada di dalam kotak bagian yang sudah ditransformasi. */
export function hitTestLayer(t: Transform, p: Point): boolean {
  const local = worldToLocal(t, p.x, p.y);
  if (!local) return false;
  return local.x >= 0 && local.y >= 0 && local.x <= t.w && local.y <= t.h;
}

export type AlignMode = 'left' | 'hcenter' | 'right' | 'top' | 'vcenter' | 'bottom';

/**
 * Menghitung pergeseran (dx,dy) untuk tiap kotak agar sejajar sesuai mode.
 * Acuan: kotak gabungan semua item.
 */
export function alignOffsets(bounds: Rect[], mode: AlignMode): Point[] {
  if (bounds.length === 0) return [];
  const left = Math.min(...bounds.map((b) => b.x));
  const top = Math.min(...bounds.map((b) => b.y));
  const right = Math.max(...bounds.map((b) => b.x + b.w));
  const bottom = Math.max(...bounds.map((b) => b.y + b.h));
  return bounds.map((b) => {
    switch (mode) {
      case 'left':
        return { x: left - b.x, y: 0 };
      case 'right':
        return { x: right - (b.x + b.w), y: 0 };
      case 'hcenter':
        return { x: (left + right) / 2 - (b.x + b.w / 2), y: 0 };
      case 'top':
        return { x: 0, y: top - b.y };
      case 'bottom':
        return { x: 0, y: bottom - (b.y + b.h) };
      case 'vcenter':
        return { x: 0, y: (top + bottom) / 2 - (b.y + b.h / 2) };
    }
  });
}
