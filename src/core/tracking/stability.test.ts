import { describe, expect, it } from 'vitest';
import { frame } from './fixtures';
import { TrackingPipeline } from './pipeline';
import { defaultSettings } from './settings';
import { ChannelStabilizer, bandScale, deadZone } from './stabilizer';

// Simulasi perangkat lambat: inferensi 10 Hz (di video uji pengguna terukur 5-12 FPS).
const DT = 100;
const mk = () => {
  const p = new TrackingPipeline(defaultSettings());
  p.setActive(true);
  return p;
};
const FACE = { face: { cx: 0.5 } };
const RIGHT = { face: { cx: 0.5, noseT: -0.5 } };
function noise(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296 - 0.5;
  };
}

describe('penstabil kanal', () => {
  it('zona mati kontinu: tidak ada lompatan di batas dan nilai maksimum tetap tercapai', () => {
    expect(deadZone(0.05, 0.06)).toBe(0);
    expect(deadZone(0.06001, 0.06)).toBeLessThan(0.001);
    expect(deadZone(1, 0.06)).toBeCloseTo(1, 9);
    expect(deadZone(-1, 0.06)).toBeCloseTo(-1, 9);
  });
  it('pita tahan: getaran kecil tidak mengubah keluaran, gerakan besar diikuti tanpa lompatan', () => {
    const s = new ChannelStabilizer();
    const out: number[] = [];
    for (const v of [0.5, 0.51, 0.49, 0.505, 0.495]) out.push(s.gate('yaw', v, 1));
    expect(new Set(out).size).toBe(1);
    const jump = s.gate('yaw', 0.9, 1);
    expect(jump).toBeGreaterThan(0.8);
    expect(jump).toBeLessThanOrEqual(0.9);
  });
  it('batas laju membatasi perubahan per detik', () => {
    const s = new ChannelStabilizer();
    s.slew('yaw', 0, 0, 0);
    const v = s.slew('yaw', 0, 1, 0.1); // laju yaw 4/dtk * 0,1 dtk
    expect(v).toBeCloseTo(0.4, 6);
  });
  it('stability 0 mematikan zona mati dan pita', () => {
    expect(bandScale(0)).toBe(0);
    const s = new ChannelStabilizer();
    expect(s.gate('yaw', 0.03, 0)).toBe(0.03);
  });
});

describe('stabilisasi tracking pada FPS rendah', () => {
  it('karakter diam ketika input tidak berubah', () => {
    const p = mk();
    let t = 0;
    const ys: number[] = [];
    for (let i = 0; i < 60; i++, t += DT) {
      const n = p.update(frame(RIGHT), t).n;
      if (i > 30) ys.push(n.yaw, n.roll, n.pitch, n.headX);
    }
    // nilai konstan: tidak ada pergeseran pada 3 detik terakhir
    const yaw = ys.filter((_, i) => i % 4 === 0);
    expect(Math.max(...yaw) - Math.min(...yaw)).toBeLessThan(1e-3);
  });

  it('derau kecil tidak membuat karakter bergerak dari pose netral', () => {
    const p = mk();
    const r = noise(11);
    let t = 0;
    let max = 0;
    for (let i = 0; i < 100; i++, t += DT) {
      const f = { face: { cx: 0.5 + r() * 0.016, noseT: r() * 0.06, rollImg: r() * 0.03 } };
      const n = p.update(frame(f), t).n;
      if (i > 5) max = Math.max(max, Math.abs(n.yaw), Math.abs(n.headX), Math.abs(n.roll));
    }
    expect(max).toBeLessThan(0.02);
  });

  it('gerakan nyata tetap diikuti secara proporsional', () => {
    const p = mk();
    let t = 0;
    for (let i = 0; i < 10; i++, t += DT) p.update(frame(FACE), t);
    let y = 0;
    for (let i = 0; i < 15; i++, t += DT) y = p.update(frame(RIGHT), t).n.yaw;
    expect(y).toBeGreaterThan(0.6);
    expect(y).toBeLessThanOrEqual(1);
  });

  it('kehilangan wajah: kembali ke netral secara halus tanpa lonjakan', () => {
    const p = mk();
    let t = 0;
    for (let i = 0; i < 20; i++, t += DT) p.update(frame(RIGHT), t);
    const start = p.state(t).n.yaw;
    expect(start).toBeGreaterThan(0.5);
    let prev = start;
    let maxStep = 0;
    for (let i = 0; i < 40; i++, t += DT) {
      const y = p.update(frame({ face: null }), t).n.yaw;
      expect(y).toBeLessThanOrEqual(prev + 1e-9);
      maxStep = Math.max(maxStep, prev - y);
      prev = y;
    }
    expect(maxStep).toBeLessThan(start * 0.5);
    expect(prev).toBeLessThan(0.02);
  });

  it('wajah terdeteksi kembali: tidak melompat ke posisi baru', () => {
    const p = mk();
    let t = 0;
    for (let i = 0; i < 20; i++, t += DT) p.update(frame({ face: null }), t);
    let prev = p.state(t).n.yaw;
    let maxStep = 0;
    for (let i = 0; i < 12; i++, t += DT) {
      const y = p.update(frame(RIGHT), t).n.yaw;
      maxStep = Math.max(maxStep, Math.abs(y - prev));
      prev = y;
    }
    expect(maxStep).toBeLessThan(0.45); // target ~0,93: dicapai bertahap, bukan satu frame
    expect(prev).toBeGreaterThan(0.5);
  });

  it('posisi kepala memakai pusat wajah: menoleh tidak menggeser posisi', () => {
    const p = mk();
    let t = 0;
    for (let i = 0; i < 20; i++, t += DT) p.update(frame(RIGHT), t);
    expect(Math.abs(p.state(t).n.headX)).toBeLessThan(0.02);
  });
});
