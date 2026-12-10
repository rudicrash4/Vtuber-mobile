import { describe, expect, it } from 'vitest';
import { suggestPlacement } from './placement';

const p = (id: string, category: string, w: number, h: number) => ({ id, category, w, h });

describe('suggestPlacement', () => {
  const parts = [
    p('head', 'head', 400, 400),
    p('eyeL', 'eyes', 60, 30),
    p('eyeR', 'eyes', 60, 30),
    p('brow', 'eyebrows', 120, 20),
    p('mouth', 'mouth', 50, 25),
    p('hairF', 'hair_front', 420, 200),
    p('neck', 'neck', 80, 60),
    p('chest', 'chest', 300, 200),
    p('abd', 'abdomen', 260, 150),
  ];
  const res = suggestPlacement(parts);
  const at = (id: string) => res.find((r) => r.partId === id)!;

  it('menghasilkan tepat satu penempatan per bagian', () => {
    expect(res).toHaveLength(parts.length);
    expect(new Set(res.map((r) => r.partId)).size).toBe(parts.length);
  });

  it('kepala di titik asal dan detail wajah di sekitarnya', () => {
    expect(at('head')).toMatchObject({ x: 0, y: 0 });
    expect(at('brow').y).toBeLessThan(at('eyeL').y);
    expect(at('mouth').y).toBeGreaterThan(at('eyeL').y);
  });

  it('dua mata disebar kiri dan kanan secara simetris', () => {
    expect(at('eyeL').x).toBeCloseTo(-at('eyeR').x, 9);
    expect(at('eyeL').x).toBeLessThan(0);
  });

  it('badan ditumpuk ke bawah mulai dari leher', () => {
    expect(at('neck').y).toBeGreaterThan(0);
    expect(at('chest').y).toBeGreaterThan(at('neck').y);
    expect(at('abd').y).toBeGreaterThan(at('chest').y);
  });

  it('tanpa bagian kepala tetap menempatkan semua bagian', () => {
    const out = suggestPlacement([p('c', 'chest', 100, 100), p('x', 'tidak-dikenal', 10, 10)]);
    expect(out).toHaveLength(2);
  });
});
