import { describe, expect, it } from 'vitest';
import { LipSyncProcessor, MicTester, defaultLipSync, rmsToScale, sanitizeLipSync } from './lipSync';

const run = (p: LipSyncProcessor, rms: number, sec: number, hz = 60): number => {
  let o = 0;
  for (let i = 0; i < sec * hz; i++) o = p.update(rms, 1 / hz);
  return o;
};

describe('Lip sync: skala level', () => {
  it('RMS -> 0..1 pada -60..0 dBFS', () => {
    expect(rmsToScale(0)).toBe(0);
    expect(rmsToScale(1)).toBe(1);
    expect(rmsToScale(0.001)).toBeCloseTo(0, 5);
    expect(rmsToScale(0.1)).toBeCloseTo(2 / 3, 3);
  });
  it('pengaturan disanitasi dan dibatasi', () => {
    expect(sanitizeLipSync({ sensitivity: 99, threshold: -1, response: 'x' })).toEqual({ sensitivity: 3, threshold: 0, response: 0.5 });
    expect(sanitizeLipSync(null)).toEqual(defaultLipSync());
  });
});

describe('Lip sync: bukaan mulut dari intensitas suara', () => {
  it('suara keras membuka mulut lebih lebar dari suara sedang; hening menutup', () => {
    const a = new LipSyncProcessor();
    const mid = run(a, 0.05, 1);
    const b = new LipSyncProcessor();
    const loud = run(b, 0.3, 1);
    expect(mid).toBeGreaterThan(0);
    expect(loud).toBeGreaterThan(mid);
    expect(loud).toBeLessThanOrEqual(1);
    expect(run(b, 0, 2)).toBe(0);
  });
  it('derau di bawah ambang tidak menggerakkan mulut sama sekali', () => {
    const p = new LipSyncProcessor();
    let max = 0;
    for (let i = 0; i < 600; i++) max = Math.max(max, p.update(0.0015 + 0.001 * Math.sin(i), 1 / 60)); // ~ -55 dB
    expect(max).toBe(0);
    expect(p.isMoving()).toBe(false);
  });
  it('ambang lebih tinggi menolak suara kecil yang lolos pada ambang rendah', () => {
    const low = new LipSyncProcessor();
    low.setSettings({ ...defaultLipSync(), threshold: 0.05 });
    const high = new LipSyncProcessor();
    high.setSettings({ ...defaultLipSync(), threshold: 0.5 });
    expect(run(low, 0.01, 1)).toBeGreaterThan(0);
    expect(run(high, 0.01, 1)).toBe(0);
  });
  it('sensitivitas lebih tinggi membuka mulut pada suara yang sama', () => {
    const a = new LipSyncProcessor();
    const b = new LipSyncProcessor();
    b.setSettings({ ...defaultLipSync(), sensitivity: 2 });
    expect(run(b, 0.02, 1)).toBeGreaterThan(run(a, 0.02, 1));
  });
  it('kembali tertutup secara halus (tidak mendadak) dan akhirnya tepat 0', () => {
    const p = new LipSyncProcessor();
    run(p, 0.3, 1);
    const first = p.update(0, 1 / 60);
    expect(first).toBeGreaterThan(0.2); // ditahan: tidak langsung 0
    let prev = first;
    for (let i = 0; i < 240; i++) {
      const v = p.update(0, 1 / 60);
      expect(v).toBeLessThanOrEqual(prev + 1e-9);
      prev = v;
    }
    expect(p.open).toBe(0);
  });
  it('jeda singkat antarsuku kata (<120 ms) tidak membuat mulut berkedip menutup', () => {
    const p = new LipSyncProcessor();
    run(p, 0.2, 0.5);
    const before = p.open;
    run(p, 0, 0.08);
    expect(p.open).toBeGreaterThan(before * 0.6);
  });
  it('respons halus lebih lambat naik daripada respons cepat', () => {
    const fast = new LipSyncProcessor();
    fast.setSettings({ ...defaultLipSync(), response: 0 });
    const slow = new LipSyncProcessor();
    slow.setSettings({ ...defaultLipSync(), response: 1 });
    expect(fast.update(0.3, 1 / 60)).toBeGreaterThan(slow.update(0.3, 1 / 60));
  });
  it('keluaran stabil pada 30 dan 60 FPS, dt ekstrem/NaN tidak merusak', () => {
    const a = new LipSyncProcessor();
    const b = new LipSyncProcessor();
    expect(Math.abs(run(a, 0.2, 1, 30) - run(b, 0.2, 1, 60))).toBeLessThan(0.05);
    const p = new LipSyncProcessor();
    for (const dt of [NaN, -1, 5, 0]) expect(Number.isFinite(p.update(0.3, dt))).toBe(true);
    expect(Number.isFinite(p.update(NaN, 0.016))).toBe(true);
  });
});

describe('Tes mikrofon', () => {
  it('hening, pelan, baik, dan keras dinilai; ambang disarankan di atas lantai derau', () => {
    const t = (rms: number) => {
      const m = new MicTester();
      for (let i = 0; i < 100; i++) m.add(rms * (0.5 + (i % 10) / 10));
      return m.result();
    };
    expect(t(0.0005).verdict).toBe('hening');
    expect(t(0.004).verdict).toBe('pelan');
    expect(t(0.1).verdict).toBe('baik');
    expect(t(1).verdict).toBe('keras');
    expect(t(0.1).suggestedThreshold).toBeGreaterThanOrEqual(0.05);
    expect(new MicTester().result().samples).toBe(0);
  });
});
