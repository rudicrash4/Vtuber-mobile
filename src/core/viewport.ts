// Viewport 2D (pan + zoom) dan pengendali gestur sentuh/mouse untuk kanvas editor.

import type { Point, Rect } from './geometry';

export const MIN_SCALE = 0.05;
export const MAX_SCALE = 32;

export class Viewport {
  scale = 1;
  tx = 0;
  ty = 0;

  worldToScreen(p: Point): Point {
    return { x: p.x * this.scale + this.tx, y: p.y * this.scale + this.ty };
  }

  screenToWorld(p: Point): Point {
    return { x: (p.x - this.tx) / this.scale, y: (p.y - this.ty) / this.scale };
  }

  panBy(dx: number, dy: number): void {
    this.tx += dx;
    this.ty += dy;
  }

  /** Zoom dengan titik layar (sx,sy) tetap diam. */
  zoomAt(sx: number, sy: number, factor: number): void {
    const next = Math.min(MAX_SCALE, Math.max(MIN_SCALE, this.scale * factor));
    const k = next / this.scale;
    this.tx = sx - (sx - this.tx) * k;
    this.ty = sy - (sy - this.ty) * k;
    this.scale = next;
  }

  /** Menyesuaikan agar kotak dunia `r` muat di layar berukuran (cw,ch) dengan margin. */
  fit(r: Rect, cw: number, ch: number, margin = 16): void {
    const aw = Math.max(1, cw - margin * 2);
    const ah = Math.max(1, ch - margin * 2);
    const s = Math.min(MAX_SCALE, Math.max(MIN_SCALE, Math.min(aw / Math.max(1, r.w), ah / Math.max(1, r.h))));
    this.scale = s;
    this.tx = (cw - r.w * s) / 2 - r.x * s;
    this.ty = (ch - r.h * s) / 2 - r.y * s;
  }
}
