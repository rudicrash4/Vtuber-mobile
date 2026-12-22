import { describe, expect, it } from 'vitest';
import { PupilMotion } from './pupil';

const cfg = { response: 0.6, micro: 0 };
const run = (p: PupilMotion, gx: number, gy: number, sec: number, hz = 60, c = cfg): Array<{ x: number; y: number }> => {
  const out = [];
  for (let i = 0; i < sec * hz; i++) out.push({ ...p.update(gx, gy, 1 / hz, c) });
  return out;
};

describe('Pupil: gerak natural', () => {
  it('bergerak halus ke sasaran: mulai pelan (akselerasi), melambat di akhir (deselerasi), tanpa overshoot', () => {
    const p = new PupilMotion();
    p.update(0, 0, 0.016, cfg);
    const xs = run(p, 1, 0, 1).map((v) => v.x);
    const v = xs.map((x, i) => (i ? (x - xs[i - 1]) * 60 : x * 60));
    const peak = Math.max(...v);
    const peakAt = v.indexOf(peak);
    expect(v[0]).toBeLessThan(peak * 0.7); // akselerasi
    expect(peakAt).toBeGreaterThan(0);
    expect(v[v.length - 1]).toBeLessThan(peak * 0.05); // deselerasi
    expect(Math.max(...xs)).toBeLessThanOrEqual(1);
    expect(xs[xs.length - 1]).toBeGreaterThan(0.99);
    for (let i = 1; i < xs.length; i++) expect(xs[i]).toBeGreaterThanOrEqual(xs[i - 1] - 1e-9); // monoton
  });
  it('kecepatan dibatasi: menyeberang penuh butuh waktu, tidak melompat', () => {
    const p = new PupilMotion();
    p.update(-1, 0, 0.016, cfg);
    const first = p.update(1, 0, 1 / 60, cfg).x;
    expect(first - -1).toBeLessThan(0.25);
  });
  it('respons tinggi lebih cepat dari respons rendah', () => {
    const t = (response: number) => {
      const p = new PupilMotion();
      p.update(0, 0, 0.016, { response, micro: 0 });
      return run(p, 1, 0, 0.3, 60, { response, micro: 0 }).at(-1)!.x;
    };
    expect(t(1)).toBeGreaterThan(t(0.1));
  });
  it('hasil mirip pada 30 dan 60 FPS', () => {
    const a = new PupilMotion();
    const b = new PupilMotion();
    a.update(0, 0, 0.016, cfg);
    b.update(0, 0, 0.016, cfg);
    expect(Math.abs(run(a, 1, 0, 0.4, 30).at(-1)!.x - run(b, 1, 0, 0.4, 60).at(-1)!.x)).toBeLessThan(0.05);
  });
  it('masukan liar (NaN, besar, dt ekstrem) tetap terbatas -1..1', () => {
    const p = new PupilMotion();
    for (const [gx, gy, dt] of [[NaN, 5, 0.016], [-9, Infinity, 3], [1, -1, 0], [0.5, 0.5, -1]] as const) {
      const r = p.update(gx, gy, dt, cfg);
      expect(Math.abs(r.x)).toBeLessThanOrEqual(1);
      expect(Math.abs(r.y)).toBeLessThanOrEqual(1);
    }
  });
  it('gerakan mikro kecil (<= ~7% ruang), hanya saat diam, dan mati bila micro = 0', () => {
    const seq = [0.9, 0.1, 0.8, 0.2, 0.7, 0.3, 0.95, 0.05];
    let i = 0;
    const rnd = () => seq[i++ % seq.length];
    const p = new PupilMotion(rnd);
    const mic = { response: 0.6, micro: 1 };
    p.update(0, 0, 0.016, mic);
    const r = run(p, 0, 0, 8, 60, mic);
    const maxX = Math.max(...r.map((v) => Math.abs(v.x)));
    expect(maxX).toBeGreaterThan(0.01);
    expect(maxX).toBeLessThanOrEqual(0.07 + 1e-9);
    const q = new PupilMotion(rnd);
    expect(Math.max(...run(q, 0, 0, 8, 60, { response: 0.6, micro: 0 }).map((v) => Math.abs(v.x)))).toBe(0);
    // saat pandangan bergerak jauh, mikro tidak dipicu
    const m = new PupilMotion(rnd);
    m.update(0, 0, 0.016, mic);
    expect(run(m, 1, 0, 0.15, 60, mic).at(-1)!.x).toBeGreaterThan(0.3);
  });
  it('diam total pada sasaran tetap: nilai tidak bergetar dan isMoving false', () => {
    const p = new PupilMotion();
    p.update(0.5, 0, 0.016, cfg);
    const r = run(p, 0.5, 0, 2);
    expect(Math.max(...r.map((v) => Math.abs(v.x - 0.5)))).toBeLessThan(1e-6);
    expect(p.isMoving(0.5, 0)).toBe(false);
  });
});
