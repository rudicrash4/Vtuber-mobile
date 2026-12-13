import { describe, expect, it } from 'vitest';
import { cycleNext, snapAngle, snapValue } from './selection';
import type { Layer } from './model';
import { moveLayers } from './assemblyOps';

describe('cycleNext (pilih tembus / pemilihan bergilir)', () => {
  it('mulai dari yang paling depan, lalu bergilir ke belakang dan kembali', () => {
    const c = ['depan', 'tengah', 'belakang'];
    expect(cycleNext(c, null)).toBe('depan');
    expect(cycleNext(c, 'depan')).toBe('tengah');
    expect(cycleNext(c, 'tengah')).toBe('belakang');
    expect(cycleNext(c, 'belakang')).toBe('depan');
  });
  it('terpilih di luar kandidat -> yang paling depan; kosong -> null', () => {
    expect(cycleNext(['a', 'b'], 'z')).toBe('a');
    expect(cycleNext([], 'a')).toBeNull();
  });
  it('tidak mengubah array kandidat (urutan layer tetap)', () => {
    const c = ['a', 'b', 'c'];
    cycleNext(c, 'a');
    expect(c).toEqual(['a', 'b', 'c']);
  });
});

describe('snap', () => {
  it('sudut ke kelipatan 15 derajat', () => {
    expect(snapAngle((17 * Math.PI) / 180, 15)).toBeCloseTo((15 * Math.PI) / 180, 9);
    expect(snapAngle((23 * Math.PI) / 180, 15)).toBeCloseTo((30 * Math.PI) / 180, 9);
  });
  it('nilai ke kelipatan langkah; langkah 0 = tanpa snap', () => {
    expect(snapValue(1.03, 0.05)).toBeCloseTo(1.05, 9);
    expect(snapValue(7, 4)).toBe(8);
    expect(snapValue(7.3, 0)).toBe(7.3);
  });
});

describe('transform dasar', () => {
  const L = (id: string, x: number): Layer => ({ id, partId: 'p', x, y: 0, rotation: 0, scaleX: 1, scaleY: 1, pivotX: 0, pivotY: 0, opacity: 1, visible: true, locked: false, groupId: null });
  it('memindah hanya layer terpilih, urutan tetap', () => {
    const orig = [L('a', 0), L('b', 10)];
    const out = moveLayers(orig, new Set(['b']), 5, 3);
    expect(out.map((l) => l.id)).toEqual(['a', 'b']);
    expect(out[0].x).toBe(0);
    expect(out[1]).toMatchObject({ x: 15, y: 3 });
    expect(orig[1].x).toBe(10);
  });
});
