import { describe, expect, it } from 'vitest';
import { MAX_DT } from './engine';
import { FakeSchedEnv, FrameScheduler } from './scheduler';

describe('FrameScheduler', () => {
  it('menjalankan tick tiap frame dengan dt dari stempel waktu; frame pertama dt = 0', () => {
    const env = new FakeSchedEnv(); const dts: number[] = [];
    const s = new FrameScheduler(env, (dt) => { dts.push(dt); return true; }, 60);
    s.wake(); for (let i = 0; i < 5; i++) env.frame(16);
    expect(dts[0]).toBe(0);
    for (const d of dts.slice(1)) expect(d).toBeCloseTo(0.016, 5);
    s.dispose();
  });
  it('dt dibatasi MAX_DT dan frame tidak beraturan tidak menimbulkan lonjakan', () => {
    const env = new FakeSchedEnv(); const dts: number[] = [];
    const s = new FrameScheduler(env, (dt) => { dts.push(dt); return true; }, 60);
    s.wake(); env.frame(16); env.frame(16); env.frame(3000); env.frame(5);
    expect(Math.max(...dts)).toBeLessThanOrEqual(MAX_DT + 1e-9);
    s.dispose();
  });
  it('tidur saat tick mengembalikan false dan tidak menjadwalkan rAF lagi; wake membangunkan', () => {
    const env = new FakeSchedEnv(); let n = 0; let keep = true;
    const s = new FrameScheduler(env, () => { n++; return keep; }, 60);
    s.wake(); env.frame(); env.frame(); keep = false; env.frame();
    expect(env.pending).toBe(0); expect(s.running).toBe(false);
    const before = n; env.frame(); env.frame();
    expect(n).toBe(before);
    keep = true; s.wake(); s.wake(); // idempoten
    expect(env.pending).toBe(1);
    env.frame(); expect(n).toBe(before + 1);
    s.dispose();
  });
  it('hanya satu loop: wake berulang tidak menggandakan callback', () => {
    const env = new FakeSchedEnv(); const s = new FrameScheduler(env, () => true, 60);
    for (let i = 0; i < 10; i++) s.wake();
    expect(env.pending).toBe(1);
    env.frame(); expect(env.pending).toBe(1);
    s.dispose();
  });
  it('throttle sesuai target FPS (30 Hz pada display 60 Hz)', () => {
    const env = new FakeSchedEnv(); let n = 0;
    const s = new FrameScheduler(env, () => { n++; return true; }, 30);
    s.wake(); for (let i = 0; i < 60; i++) env.frame(1000 / 60);
    expect(n).toBeGreaterThanOrEqual(28); expect(n).toBeLessThanOrEqual(32);
    s.dispose();
  });
  it('tab tersembunyi menjeda (tanpa rAF tertinggal); kembali aktif melanjutkan dengan dt kecil', () => {
    const env = new FakeSchedEnv(); const dts: number[] = []; let resumed = 0;
    const s = new FrameScheduler(env, (dt) => { dts.push(dt); return true; }, 60, () => resumed++);
    s.wake(); env.frame(); env.frame();
    env.setHidden(true);
    expect(env.pending).toBe(0);
    env.t += 60000; // tab tersembunyi 1 menit
    const n = dts.length;
    env.setHidden(false);
    expect(resumed).toBe(1);
    env.frame(); env.frame();
    expect(dts.length).toBe(n + 2);
    expect(dts[n]).toBe(0);
    expect(dts[n + 1]).toBeLessThanOrEqual(MAX_DT + 1e-9);
    s.dispose();
  });
  it('wake saat tab tersembunyi tidak memulai loop', () => {
    const env = new FakeSchedEnv(); env.hiddenFlag = true;
    const s = new FrameScheduler(env, () => true, 60); s.wake();
    expect(env.pending).toBe(0);
    s.dispose();
  });
  it('dispose membatalkan rAF dan melepas listener visibilitas', () => {
    const env = new FakeSchedEnv(); const s = new FrameScheduler(env, () => true, 60);
    s.wake(); s.dispose();
    expect(env.pending).toBe(0); expect(env.listeners).toBe(0);
    s.wake(); expect(env.pending).toBe(0);
  });
  it('galat pada tick menghentikan loop tanpa melempar', () => {
    const env = new FakeSchedEnv(); const s = new FrameScheduler(env, () => { throw new Error('x'); }, 60);
    const orig = console.error; console.error = () => {};
    s.wake(); expect(() => env.frame()).not.toThrow();
    console.error = orig;
    expect(s.running).toBe(false);
    s.dispose();
  });
  it('metrik render FPS mencerminkan frame yang dijalankan', () => {
    const env = new FakeSchedEnv(); const s = new FrameScheduler(env, () => true, 60);
    s.wake(); for (let i = 0; i < 130; i++) env.frame(1000 / 60);
    expect(s.metrics().renderFps).toBeGreaterThanOrEqual(58); expect(s.metrics().renderFps).toBeLessThanOrEqual(62);
    s.dispose();
  });
  it('running tetap true bila metrics dibaca dari dalam tick (panel performa)', () => {
    const env = new FakeSchedEnv(); let seen: boolean | null = null; let sRef: FrameScheduler | null = null;
    const s = new FrameScheduler(env, () => { seen = sRef!.metrics().running; return true; }, 60); sRef = s;
    s.wake(); env.frame(16); env.frame(16);
    expect(seen).toBe(true);
    s.dispose();
  });
});
