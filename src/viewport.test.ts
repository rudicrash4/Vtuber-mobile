import { describe, expect, it } from 'vitest';
import { MAX_SCALE, MIN_SCALE, Viewport } from './viewport';

describe('Viewport', () => {
  it('worldToScreen dan screenToWorld saling invers', () => {
    const v = new Viewport();
    v.scale = 2.5;
    v.tx = 13;
    v.ty = -7;
    const s = v.worldToScreen({ x: 10, y: 20 });
    const w = v.screenToWorld(s);
    expect(w.x).toBeCloseTo(10, 9);
    expect(w.y).toBeCloseTo(20, 9);
  });

  it('zoomAt menjaga titik layar tetap menunjuk titik dunia yang sama', () => {
    const v = new Viewport();
    v.panBy(30, 40);
    const before = v.screenToWorld({ x: 100, y: 120 });
    v.zoomAt(100, 120, 3);
    const after = v.screenToWorld({ x: 100, y: 120 });
    expect(after.x).toBeCloseTo(before.x, 9);
    expect(after.y).toBeCloseTo(before.y, 9);
    expect(v.scale).toBeCloseTo(3, 9);
  });

  it('zoom dibatasi', () => {
    const v = new Viewport();
    v.zoomAt(0, 0, 1e9);
    expect(v.scale).toBe(MAX_SCALE);
    v.zoomAt(0, 0, 1e-9);
    expect(v.scale).toBe(MIN_SCALE);
  });

  it('fit memusatkan kotak di layar', () => {
    const v = new Viewport();
    v.fit({ x: 0, y: 0, w: 200, h: 100 }, 400, 400, 0);
    expect(v.scale).toBeCloseTo(2, 9);
    const c = v.worldToScreen({ x: 100, y: 50 });
    expect(c.x).toBeCloseTo(200, 9);
    expect(c.y).toBeCloseTo(200, 9);
  });
});
