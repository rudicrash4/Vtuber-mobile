import { describe, expect, it } from 'vitest';
import { OneEuro, paramsForSmoothing } from './filters';

function noisy(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296 - 0.5;
  };
}
const variance = (a: number[]) => {
  const m = a.reduce((x, y) => x + y, 0) / a.length;
  return a.reduce((x, y) => x + (y - m) ** 2, 0) / a.length;
};

describe('OneEuro', () => {
  it('nilai pertama diteruskan apa adanya', () => {
    const f = new OneEuro(paramsForSmoothing(0.5));
    expect(f.filter(0.7, 0)).toBe(0.7);
  });

  it('smoothing tinggi mengurangi jitter dibanding langsung', () => {
    const run = (s: number) => {
      const f = new OneEuro(paramsForSmoothing(s));
      const r = noisy(7);
      const out: number[] = [];
      for (let i = 0; i < 300; i++) out.push(f.filter(r() * 0.2, i / 30));
      return variance(out.slice(30));
    };
    expect(run(0.9)).toBeLessThan(run(0.05) * 0.5);
  });

  it('tetap mengikuti langkah besar (tidak macet)', () => {
    const f = new OneEuro(paramsForSmoothing(0.6));
    for (let i = 0; i < 30; i++) f.filter(0, i / 30);
    let v = 0;
    for (let i = 30; i < 90; i++) v = f.filter(1, i / 30);
    expect(v).toBeGreaterThan(0.95);
  });

  it('mode langsung lebih cepat dari mode halus pada langkah', () => {
    const step = (s: number) => {
      const f = new OneEuro(paramsForSmoothing(s));
      for (let i = 0; i < 10; i++) f.filter(0, i / 30);
      return f.filter(1, 10 / 30);
    };
    expect(step(0.05)).toBeGreaterThan(step(0.9));
  });

  it('set() menggeser keadaan tanpa lonjakan', () => {
    const f = new OneEuro(paramsForSmoothing(0.5));
    f.filter(1, 0);
    f.set(0.2, 0.1);
    expect(f.value).toBe(0.2);
    expect(Math.abs(f.filter(0.2, 0.2) - 0.2)).toBeLessThan(1e-9);
  });

  it('parameter di luar rentang dibatasi', () => {
    expect(paramsForSmoothing(5).minCutoff).toBeCloseTo(paramsForSmoothing(1).minCutoff, 9);
    expect(paramsForSmoothing(-1).minCutoff).toBeCloseTo(paramsForSmoothing(0).minCutoff, 9);
  });
});
