import { describe, expect, it } from 'vitest';
import {
  alignOffsets,
  clampRect,
  hitTestLayer,
  layerBounds,
  localToWorld,
  normalizeRect,
  pointInRect,
  rectsTouch,
  resizeFromCorner,
  roundRect,
  splitRect,
  unionRects,
  worldToLocal,
  type Transform,
} from './geometry';

const T = (over: Partial<Transform> = {}): Transform => ({
  x: 0,
  y: 0,
  rotation: 0,
  scaleX: 1,
  scaleY: 1,
  pivotX: 50,
  pivotY: 25,
  w: 100,
  h: 50,
  ...over,
});

describe('rect helpers', () => {
  it('normalizeRect memperbaiki urutan titik', () => {
    expect(normalizeRect({ x: 10, y: 20 }, { x: 4, y: 8 })).toEqual({ x: 4, y: 8, w: 6, h: 12 });
  });

  it('roundRect membulatkan dan menjaga ukuran minimal 1', () => {
    expect(roundRect({ x: 1.4, y: 2.6, w: 0.2, h: 0.2 })).toEqual({ x: 1, y: 3, w: 1, h: 1 });
  });

  it('clampRect memotong ke area dan null bila kosong', () => {
    expect(clampRect({ x: -5, y: -5, w: 20, h: 20 }, 10, 10)).toEqual({ x: 0, y: 0, w: 10, h: 10 });
    expect(clampRect({ x: 50, y: 50, w: 5, h: 5 }, 10, 10)).toBeNull();
  });

  it('pointInRect setengah terbuka di sisi kanan/bawah', () => {
    const r = { x: 0, y: 0, w: 10, h: 10 };
    expect(pointInRect({ x: 0, y: 0 }, r)).toBe(true);
    expect(pointInRect({ x: 10, y: 5 }, r)).toBe(false);
  });

  it('unionRects dan rectsTouch', () => {
    const a = { x: 0, y: 0, w: 10, h: 10 };
    const b = { x: 12, y: 0, w: 5, h: 10 };
    expect(unionRects(a, b)).toEqual({ x: 0, y: 0, w: 17, h: 10 });
    expect(rectsTouch(a, b, 0)).toBe(false);
    expect(rectsTouch(a, b, 3)).toBe(true);
  });

  it('splitRect membelah vertikal dan horizontal, menolak garis di luar', () => {
    const r = { x: 10, y: 10, w: 20, h: 10 };
    expect(splitRect(r, 'x', 15)).toEqual([
      { x: 10, y: 10, w: 5, h: 10 },
      { x: 15, y: 10, w: 15, h: 10 },
    ]);
    expect(splitRect(r, 'y', 14)).toEqual([
      { x: 10, y: 10, w: 20, h: 4 },
      { x: 10, y: 14, w: 20, h: 6 },
    ]);
    expect(splitRect(r, 'x', 10)).toBeNull();
    expect(splitRect(r, 'y', 99)).toBeNull();
  });

  it('resizeFromCorner menjaga sudut berlawanan dan ukuran minimal', () => {
    const r = { x: 10, y: 10, w: 20, h: 20 };
    expect(resizeFromCorner(r, 'se', { x: 50, y: 40 })).toEqual({ x: 10, y: 10, w: 40, h: 30 });
    expect(resizeFromCorner(r, 'nw', { x: 0, y: 5 })).toEqual({ x: 0, y: 5, w: 30, h: 25 });
    // melewati sudut berlawanan: dibatasi ukuran minimal
    expect(resizeFromCorner(r, 'se', { x: 0, y: 0 }, 2)).toEqual({ x: 10, y: 10, w: 2, h: 2 });
  });
});

describe('transform layer', () => {
  it('localToWorld dan worldToLocal saling invers (dengan rotasi dan skala)', () => {
    const t = T({ x: 30, y: -20, rotation: Math.PI / 3, scaleX: 1.5, scaleY: 0.8 });
    const w = localToWorld(t, 70, 10);
    const back = worldToLocal(t, w.x, w.y)!;
    expect(back.x).toBeCloseTo(70, 6);
    expect(back.y).toBeCloseTo(10, 6);
  });

  it('pivot ditempatkan tepat di (x,y)', () => {
    const p = localToWorld(T({ x: 7, y: 9, rotation: 1 }), 50, 25);
    expect(p.x).toBeCloseTo(7, 6);
    expect(p.y).toBeCloseTo(9, 6);
  });

  it('layerBounds tanpa rotasi = kotak bagian yang digeser', () => {
    expect(layerBounds(T({ x: 100, y: 100 }))).toEqual({ x: 50, y: 75, w: 100, h: 50 });
  });

  it('layerBounds dengan rotasi 90 derajat menukar lebar dan tinggi', () => {
    const b = layerBounds(T({ rotation: Math.PI / 2 }));
    expect(b.w).toBeCloseTo(50, 6);
    expect(b.h).toBeCloseTo(100, 6);
  });

  it('hitTestLayer memperhitungkan rotasi', () => {
    const t = T({ rotation: Math.PI / 2 });
    // setelah rotasi 90 derajat bagian berdiri tegak: (0, 40) di dalam, (40, 0) di luar
    expect(hitTestLayer(t, { x: 0, y: 40 })).toBe(true);
    expect(hitTestLayer(t, { x: 40, y: 0 })).toBe(false);
  });

  it('worldToLocal null untuk skala 0', () => {
    expect(worldToLocal(T({ scaleX: 0 }), 1, 1)).toBeNull();
  });
});

describe('alignOffsets', () => {
  const b = [
    { x: 0, y: 0, w: 10, h: 10 },
    { x: 20, y: 5, w: 30, h: 20 },
  ];
  it('rata kiri/kanan', () => {
    expect(alignOffsets(b, 'left')).toEqual([{ x: 0, y: 0 }, { x: -20, y: 0 }]);
    expect(alignOffsets(b, 'right')).toEqual([{ x: 40, y: 0 }, { x: 0, y: 0 }]);
  });
  it('tengah horizontal dan vertikal', () => {
    expect(alignOffsets(b, 'hcenter')).toEqual([{ x: 20, y: 0 }, { x: -10, y: 0 }]);
    // pusat gabungan y = (0+25)/2 = 12.5; pusat kotak: 5 dan 15
    expect(alignOffsets(b, 'vcenter')).toEqual([{ x: 0, y: 7.5 }, { x: 0, y: -2.5 }]);
  });
  it('rata atas/bawah', () => {
    expect(alignOffsets(b, 'top')).toEqual([{ x: 0, y: 0 }, { x: 0, y: -5 }]);
    expect(alignOffsets(b, 'bottom')).toEqual([{ x: 0, y: 15 }, { x: 0, y: 0 }]);
  });
  it('daftar kosong', () => {
    expect(alignOffsets([], 'left')).toEqual([]);
  });
});
