import { describe, expect, it } from 'vitest';
import { AnimationEngine, MAX_DT } from './engine';
import { defaultSettings } from './settings';
import { newCustomClip } from './clips';

const rng = (seq: number[]) => { let i = 0; return () => seq[i++ % seq.length]; };
function quiet(): AnimationEngine {
  const e = new AnimationEngine(rng([0.5]));
  const s = defaultSettings();
  s.idle.enabled = false; s.breathing.enabled = false; s.blink.enabled = false;
  e.setSettings(s);
  return e;
}
const run = (e: AnimationEngine, sec: number, dt = 1 / 60) => { let f = e.update(0); for (let t = 0; t < sec; t += dt) f = e.update(dt); return f; };

describe('AnimationEngine: play/stop/pause/resume', () => {
  it('play memulai preset, status in -> play -> selesai sendiri', () => {
    const e = quiet();
    expect(e.play('senang')).toBe(true);
    expect(e.isPlaying('senang')).toBe(true);
    e.update(0.1);
    expect(e.status()[0].state).toBe('in');
    run(e, 1);
    expect(e.status()[0].state).toBe('play');
    run(e, 2.5);
    expect(e.isPlaying('senang')).toBe(false);
  });
  it('id tidak dikenal, idle dan napas bukan target play', () => {
    const e = quiet();
    expect(e.play('tidak-ada')).toBe(false);
    expect(e.play('idle')).toBe(false);
    expect(e.play('napas')).toBe(false);
  });
  it('stop memakai fade-out lalu menghapus; stop langsung menghapus segera', () => {
    const e = quiet();
    e.play('sedih', { loop: true });
    run(e, 2);
    e.stop('sedih');
    expect(e.isPlaying('sedih')).toBe(true);
    expect(e.status()[0].state).toBe('out');
    run(e, 1.2);
    expect(e.isPlaying('sedih')).toBe(false);
    e.play('sedih'); e.stop('sedih', true);
    expect(e.isPlaying('sedih')).toBe(false);
  });
  it('pause membekukan waktu dan keluaran; resume melanjutkan', () => {
    const e = quiet();
    e.play('senang', { loop: true });
    run(e, 0.8);
    const t0 = e.status()[0].t;
    const f0 = e.update(0);
    e.pause();
    const f1 = run(e, 1);
    expect(e.status()[0].t).toBe(t0);
    expect(f1.add).toEqual(f0.add);
    expect(e.isActive()).toBe(false);
    e.resume();
    run(e, 0.5);
    expect(e.status()[0].t).toBeGreaterThan(t0 + 0.4);
    expect(e.isActive()).toBe(true);
  });
});

describe('AnimationEngine: waktu, fade, loop, intensitas', () => {
  it('delta time dibatasi (MAX_DT) setelah jeda panjang', () => {
    const e = quiet();
    e.play('senang', { loop: true });
    e.update(5);
    expect(e.status()[0].t).toBeCloseTo(MAX_DT, 6);
    e.update(NaN); e.update(-3);
    expect(e.status()[0].t).toBeCloseTo(MAX_DT, 6);
  });
  it('fade in menaikkan bobot 0 -> 1 dengan halus dan monoton', () => {
    const e = quiet();
    e.play('sedih', { loop: true }); // fadeIn 0.7
    let prev = 0;
    for (let i = 0; i < 42; i++) {
      e.update(1 / 60);
      const w = e.status()[0].weight;
      expect(w).toBeGreaterThanOrEqual(prev - 1e-9);
      prev = w;
    }
    expect(prev).toBeGreaterThan(0.99);
  });
  it('fade out dekat akhir durasi menurunkan bobot ke 0', () => {
    const e = quiet();
    e.play('terkejut', { duration: 1.5 });
    run(e, 1.2);
    const w = e.status()[0].weight;
    expect(w).toBeLessThan(0.9);
    run(e, 0.4);
    expect(e.isPlaying('terkejut')).toBe(false);
  });
  it('loop berjalan melewati durasi; non-loop berhenti', () => {
    const a = quiet(); a.play('senang', { loop: true, duration: 1 }); run(a, 3);
    expect(a.isPlaying('senang')).toBe(true);
    const b = quiet(); b.play('senang', { loop: false, duration: 1 }); run(b, 3);
    expect(b.isPlaying('senang')).toBe(false);
  });
  it('intensitas menskalakan keluaran dan master menskalakan semuanya', () => {
    const peak = (opts: { intensity: number; master?: number }) => {
      const e = quiet();
      if (opts.master !== undefined) e.setSettings({ ...e.settings, master: opts.master });
      e.play('terkejut', { intensity: opts.intensity, duration: 2 });
      let m = 0;
      for (let t = 0; t < 2; t += 1 / 60) m = Math.max(m, Math.abs(e.update(1 / 60).add.pitch ?? 0));
      return m;
    };
    const full = peak({ intensity: 1 });
    expect(full).toBeGreaterThan(0.1);
    expect(peak({ intensity: 0.5 })).toBeCloseTo(full / 2, 2);
    expect(peak({ intensity: 1, master: 0 })).toBe(0);
    expect(peak({ intensity: 0 })).toBe(0);
  });
  it('preferensi preset (settings.clips) dipakai dan dapat ditimpa saat play', () => {
    const e = quiet();
    e.setSettings({ ...e.settings, clips: { senang: { intensity: 0.2, duration: 5, loop: true } } });
    e.play('senang');
    expect(e.status()[0].loop).toBe(true);
    e.play('senang', { loop: false });
    expect(e.status()[0].loop).toBe(false);
  });
});

describe('AnimationEngine: ambient dan preset bawaan', () => {
  it('idle mengisi kanal (fill) kecil dan bervariasi; intensitas 0 = tidak ada', () => {
    const e = new AnimationEngine(rng([0.5]));
    const s = defaultSettings(); s.breathing.enabled = false; s.blink.enabled = false;
    e.setSettings(s);
    let mx = 0, mn = 0;
    for (let t = 0; t < 20; t += 1 / 30) { const v = e.update(1 / 30).fill.roll ?? 0; mx = Math.max(mx, v); mn = Math.min(mn, v); }
    expect(mx).toBeGreaterThan(0.01);
    expect(mn).toBeLessThan(-0.01);
    expect(mx).toBeLessThan(0.25);
    s.idle.intensity = 0; e.setSettings({ ...s });
    expect((run(e, 2).fill.roll ?? 0)).toBeCloseTo(0, 6);
  });
  it('profil ringan membatasi idle (idleCap)', () => {
    const peak = (cap: number) => { const e = new AnimationEngine(rng([0.5])); const s = defaultSettings(); s.idle.intensity = 1; s.breathing.enabled = false; s.blink.enabled = false; e.setSettings(s); e.idleCap = cap; let m = 0; for (let t = 0; t < 30; t += 1 / 30) m = Math.max(m, Math.abs(e.update(1 / 30).fill.roll ?? 0)); return m; };
    expect(peak(0.5)).toBeLessThan(peak(1) * 0.6);
  });
  it('napas: bodyY (add) berosilasi dengan periode pengaturan', () => {
    const e = new AnimationEngine(rng([0.5]));
    const s = defaultSettings(); s.idle.enabled = false; s.blink.enabled = false; s.breathing.period = 4; s.breathing.intensity = 1;
    e.setSettings(s);
    run(e, 1.2);
    const series: number[] = [];
    for (let t = 0; t < 8; t += 1 / 30) series.push(e.update(1 / 30).add.bodyY ?? 0);
    let crossings = 0;
    for (let i = 1; i < series.length; i++) if (series[i - 1] < 0 !== series[i] < 0) crossings++;
    expect(crossings).toBeGreaterThanOrEqual(3); expect(crossings).toBeLessThanOrEqual(5); // 2 periode = ~4 persilangan nol
  });
  it('napas: mengubah periode tidak membuat lompatan nilai', () => {
    const e = new AnimationEngine(rng([0.5]));
    const s = defaultSettings(); s.idle.enabled = false; s.blink.enabled = false; s.breathing.intensity = 1;
    e.setSettings(s); run(e, 3);
    const before = e.update(1 / 60).add.bodyY ?? 0;
    e.setSettings({ ...s, breathing: { ...s.breathing, period: 8 } });
    const after = e.update(1 / 60).add.bodyY ?? 0;
    expect(Math.abs(after - before)).toBeLessThan(0.02);
  });
  it('kedip: interval dalam rentang, mata menutup (nilai negatif) lalu terbuka, durasi sesuai', () => {
    const e = new AnimationEngine(rng([0.0, 0.99, 0.5, 0.5, 0.5, 0.5]));
    const s = defaultSettings(); s.idle.enabled = false; s.breathing.enabled = false; s.blink.intervalMin = 2; s.blink.intervalMax = 4; s.blink.duration = 0.2;
    e.setSettings(s);
    const events: Array<{ start: number; end: number; min: number }> = [];
    let cur: { start: number; end: number; min: number } | null = null;
    for (let t = 0; t < 30; t += 1 / 60) {
      const v = e.update(1 / 60).fill.eyeOpen ?? 0;
      if (v < -0.001 && !cur) cur = { start: t, end: t, min: v };
      if (cur && v < -0.001) { cur.end = t; cur.min = Math.min(cur.min, v); }
      if (cur && v >= -0.001) { events.push(cur); cur = null; }
    }
    expect(events.length).toBeGreaterThanOrEqual(5);
    expect(events[0].start).toBeGreaterThanOrEqual(1.9); // interval minimum 2 dtk
    for (const ev of events) { expect(ev.end - ev.start).toBeLessThan(0.3); expect(ev.min).toBeLessThanOrEqual(-0.9); }
    const gaps = events.slice(1).map((ev, i) => ev.start - events[i].end);
    expect(Math.max(...gaps)).toBeLessThan(4.4);
  });
  it('kedip dapat dimatikan', () => {
    const e = new AnimationEngine(rng([0]));
    const s = defaultSettings(); s.idle.enabled = false; s.breathing.enabled = false; s.blink.enabled = false;
    e.setSettings(s);
    let any = false;
    for (let t = 0; t < 20; t += 1 / 30) if ((e.update(1 / 30).fill.eyeOpen ?? 0) !== 0) any = true;
    expect(any).toBe(false);
    expect(e.isActive()).toBe(false);
  });
  it('Senang/Terkejut/Sedih mengusulkan ekspresi + mulut + gerak kepala', () => {
    for (const [id, expr, mouth] of [['senang', 'senang', 'senyum'], ['terkejut', 'terkejut', 'sedang'], ['sedih', 'sedih', 'kecil']] as const) {
      const e = quiet(); e.play(id, { duration: 3 }); const f = run(e, 1);
      expect(f.expression?.value).toBe(expr);
      expect(f.expression!.weight).toBeGreaterThan(0.5);
      expect(f.mouth).toBe(mouth);
      expect(Object.keys(f.add).length).toBeGreaterThan(1);
    }
  });
  it('preset kustom dapat dimainkan dan dikenali setelah setCustom', () => {
    const e = quiet();
    const c = newCustomClip('c1'); c.waves = [{ channel: 'yaw', shape: 'hold', amp: 0.5, period: 1, phase: 0, mode: 'add' }]; c.fadeIn = 0; c.duration = 2;
    e.setCustom([c]);
    expect(e.play('c1')).toBe(true);
    expect(run(e, 0.5).add.yaw).toBeCloseTo(0.5, 2);
  });
});
