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

export interface GestureHandlers {
  /**
   * Dipanggil saat satu jari/pointer menyentuh. Kembalikan true bila alat aktif
   * mengambil alih drag (mis. memindahkan kotak); false berarti drag menggeser kanvas.
   */
  onDragStart?(screen: Point): boolean;
  onDragMove?(screen: Point, delta: Point): void;
  onDragEnd?(screen: Point): void;
  /** Dipanggil bila drag alat dibatalkan karena jari kedua menyentuh (pinch). */
  onDragCancel?(): void;
  onTap?(screen: Point): void;
}

const TAP_MOVE_PX = 8;
const TAP_MAX_MS = 600;

/**
 * Memasang gestur pada kanvas: satu jari = alat/geser, dua jari = pinch zoom + geser,
 * roda mouse = zoom. Mengembalikan fungsi pelepas.
 */
export function attachGestures(
  canvas: HTMLCanvasElement,
  viewport: Viewport,
  handlers: GestureHandlers,
  onViewChange: () => void,
): () => void {
  canvas.style.touchAction = 'none';
  const pointers = new Map<number, Point>();
  let toolDrag = false;
  let moved = false;
  let startPos: Point = { x: 0, y: 0 };
  let startTime = 0;
  let lastPos: Point = { x: 0, y: 0 };
  let pinchDist = 0;
  let pinchCenter: Point = { x: 0, y: 0 };
  let wasMulti = false;

  const local = (e: PointerEvent): Point => {
    const r = canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  const pinchState = () => {
    const [a, b] = [...pointers.values()];
    return {
      dist: Math.hypot(a.x - b.x, a.y - b.y),
      center: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
    };
  };

  const down = (e: PointerEvent) => {
    canvas.setPointerCapture?.(e.pointerId);
    const p = local(e);
    pointers.set(e.pointerId, p);
    if (pointers.size === 1) {
      wasMulti = false;
      moved = false;
      startPos = p;
      lastPos = p;
      startTime = performance.now();
      toolDrag = handlers.onDragStart?.(p) ?? false;
    } else if (pointers.size === 2) {
      if (toolDrag) {
        handlers.onDragCancel?.();
        toolDrag = false;
      }
      wasMulti = true;
      const s = pinchState();
      pinchDist = s.dist;
      pinchCenter = s.center;
    }
  };

  const move = (e: PointerEvent) => {
    if (!pointers.has(e.pointerId)) return;
    const p = local(e);
    pointers.set(e.pointerId, p);
    if (pointers.size >= 2) {
      const s = pinchState();
      if (pinchDist > 0) viewport.zoomAt(s.center.x, s.center.y, s.dist / pinchDist);
      viewport.panBy(s.center.x - pinchCenter.x, s.center.y - pinchCenter.y);
      pinchDist = s.dist;
      pinchCenter = s.center;
      onViewChange();
      return;
    }
    if (wasMulti) return; // sisa jari setelah pinch tidak boleh memicu alat/geser
    const delta = { x: p.x - lastPos.x, y: p.y - lastPos.y };
    if (!moved && Math.hypot(p.x - startPos.x, p.y - startPos.y) > TAP_MOVE_PX) moved = true;
    lastPos = p;
    if (toolDrag) {
      handlers.onDragMove?.(p, delta);
    } else if (moved) {
      viewport.panBy(delta.x, delta.y);
      onViewChange();
    }
  };

  const up = (e: PointerEvent) => {
    if (!pointers.has(e.pointerId)) return;
    const p = local(e);
    pointers.delete(e.pointerId);
    if (pointers.size === 0 && !wasMulti) {
      if (toolDrag) {
        handlers.onDragEnd?.(p);
        // Drag alat yang nyaris tidak bergerak dianggap ketukan (mis. memilih kotak).
        if (!moved && performance.now() - startTime < TAP_MAX_MS) handlers.onTap?.(p);
      } else if (!moved && performance.now() - startTime < TAP_MAX_MS) {
        handlers.onTap?.(p);
      }
      toolDrag = false;
    } else if (pointers.size === 1) {
      // Dari pinch kembali ke satu jari: lanjutkan tanpa lompatan.
      const rest = [...pointers.values()][0];
      lastPos = rest;
    }
    if (pointers.size === 0) wasMulti = false;
  };

  const cancel = (e: PointerEvent) => {
    pointers.delete(e.pointerId);
    if (toolDrag) handlers.onDragCancel?.();
    toolDrag = false;
    if (pointers.size === 0) wasMulti = false;
  };

  const wheel = (e: WheelEvent) => {
    e.preventDefault();
    const r = canvas.getBoundingClientRect();
    viewport.zoomAt(e.clientX - r.left, e.clientY - r.top, Math.exp(-e.deltaY * 0.0015));
    onViewChange();
  };

  canvas.addEventListener('pointerdown', down);
  canvas.addEventListener('pointermove', move);
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', cancel);
  canvas.addEventListener('wheel', wheel, { passive: false });
  return () => {
    canvas.removeEventListener('pointerdown', down);
    canvas.removeEventListener('pointermove', move);
    canvas.removeEventListener('pointerup', up);
    canvas.removeEventListener('pointercancel', cancel);
    canvas.removeEventListener('wheel', wheel);
  };
}
