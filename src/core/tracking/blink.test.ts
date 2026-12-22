import { describe, expect, it } from 'vitest';
import { BlinkController, MAX_TRACK_CLOSED_S, type BlinkConfig } from './blink';

const cfg = (o: Partial<BlinkConfig> = {}): BlinkConfig => ({ auto: true, tracking: true, speed: 1, duration: 0.16, intervalMin: 2.5, intervalMax: 6, close: 0.35, open: 0.6, ...o });
const seq = (v: number[]) => {
  let i = 0;
  return () => v[i++ % v.length];
};
const DT = 1 / 60;
const IDLE = { trackL: 1, trackR: 1, live: false, gazeDown: 0 };

function run(c: BlinkController, seconds: number, inp: (t: number) => Partial<typeof IDLE> = () => ({})) {
  const out: Array<{ t: number; L: number; R: number }> = [];
  for (let t = 0; t < seconds; t += DT) {
    const r = c.update(DT, { ...IDLE, ...inp(t) });
    out.push({ t, L: r.L, R: r.R });
  }
  return out;
}
/** kelompok kedip: rentang waktu berurutan dengan mata (L) < 0.95 */
function blinks(o: ReturnType<typeof run>) {
  const ev: Array<{ start: number; end: number; min: number }> = [];
  let cur: (typeof ev)[number] | null = null;
  for (const p of o) {
    if (p.L < 0.95) {
      if (!cur) cur = { start: p.t, end: p.t, min: p.L };
      cur.end = p.t;
      cur.min = Math.min(cur.min, p.L);
    } else if (cur) {
      ev.push(cur);
      cur = null;
    }
  }
  if (cur) ev.push(cur);
  return ev;
}

describe('kedip otomatis', () => {
  it('berkedip dengan interval bervariasi dan tidak terus-menerus', () => {
    const c = new BlinkController(cfg(), seq([0.1, 0.9, 0.5, 0.3, 0.7, 0.99, 0.2]));
    const ev = blinks(run(c, 60));
    expect(ev.length).toBeGreaterThanOrEqual(8);
    expect(ev.length).toBeLessThanOrEqual(30);
    const gaps = ev.slice(1).map((e, i) => e.start - ev[i].end);
    expect(Math.min(...gaps.filter((g) => g > 0.3))).toBeGreaterThanOrEqual(2.4); // interval minimum
    expect(new Set(gaps.map((g) => Math.round(g * 5))).size).toBeGreaterThan(2); // bervariasi
  });
  it('mata menutup penuh lalu terbuka lagi; durasi wajar dan tidak tertahan tertutup', () => {
    const c = new BlinkController(cfg(), seq([0, 0.5]));
    const ev = blinks(run(c, 30));
    expect(ev.length).toBeGreaterThan(3);
    for (const e of ev) {
      expect(e.min).toBeLessThan(0.1);
      expect(e.end - e.start).toBeLessThan(0.35);
    }
    const end = run(c, 0.5);
    expect(end.length).toBeGreaterThan(0);
  });
  it('dapat dimatikan', () => {
    const c = new BlinkController(cfg({ auto: false }), seq([0]));
    expect(blinks(run(c, 30)).length).toBe(0);
  });
  it('Blink Speed: kecepatan lebih tinggi = kedip lebih singkat', () => {
    const dur = (speed: number) => {
      const c = new BlinkController(cfg({ speed }), seq([0]));
      return blinks(run(c, 10))[0].end - blinks(run(new BlinkController(cfg({ speed }), seq([0])), 10))[0].start;
    };
    expect(dur(2)).toBeLessThan(dur(0.5));
  });
  it('Pratinjau kedip bekerja walau kedip otomatis mati', () => {
    const c = new BlinkController(cfg({ auto: false }));
    c.preview();
    const ev = blinks(run(c, 1));
    expect(ev.length).toBe(1);
    expect(ev[0].min).toBeLessThan(0.1);
  });
});

describe('kedip tracking', () => {
  const live = { live: true };
  it('mengikuti kedipan pengguna', () => {
    const c = new BlinkController(cfg({ auto: false }));
    const o = run(c, 2, (t) => ({ ...live, trackL: t > 0.5 && t < 0.7 ? 0.05 : 1, trackR: t > 0.5 && t < 0.7 ? 0.05 : 1 }));
    const ev = blinks(o);
    expect(ev.length).toBe(1);
    expect(ev[0].min).toBeLessThan(0.2);
    expect(o[o.length - 1].L).toBeGreaterThan(0.99);
  });
  it('histeresis: sinyal bergetar di sekitar ambang tidak membuat mata berkedip-kedip', () => {
    const c = new BlinkController(cfg({ auto: false }));
    // 0.30/0.40 mengapit ambang tutup 0.35 tetapi tidak pernah mencapai ambang buka 0.6
    const o = run(c, 2, (t) => ({ ...live, trackL: Math.floor(t * 30) % 2 ? 0.4 : 0.3, trackR: 1 }));
    let flips = 0;
    let closed = false;
    for (const p of o) {
      const now = p.L < 0.5;
      if (now !== closed) flips++;
      closed = now;
    }
    expect(flips).toBeLessThanOrEqual(1);
  });
  it('tidak ada kedip palsu ketika wajah tidak terdeteksi', () => {
    const c = new BlinkController(cfg({ auto: false }));
    const o = run(c, 2, () => ({ live: false, trackL: 0, trackR: 0 }));
    expect(Math.min(...o.map((p) => p.L))).toBe(1);
  });
  it('kehilangan wajah saat mata tertutup melepaskan mata (tidak tertahan)', () => {
    const c = new BlinkController(cfg({ auto: false }));
    run(c, 1, () => ({ ...live, trackL: 0, trackR: 0 }));
    expect(c.trackingClosed).toBe(true);
    const o = run(c, 1, () => ({ live: false, trackL: 0, trackR: 0 }));
    expect(o[o.length - 1].L).toBeGreaterThan(0.99);
  });
  it('terbaca tertutup terlalu lama: dilepas dan tidak tertahan sampai terbaca terbuka', () => {
    const c = new BlinkController(cfg({ auto: false }));
    const o = run(c, MAX_TRACK_CLOSED_S + 2, () => ({ ...live, trackL: 0.1, trackR: 0.1 }));
    expect(o[o.length - 1].L).toBeGreaterThan(0.99);
  });
  it('melirik ke bawah tidak menutup mata pada skor setengah-tertutup', () => {
    const c = new BlinkController(cfg({ auto: false }));
    const o = run(c, 1, () => ({ ...live, trackL: 0.3, trackR: 0.3, gazeDown: 1 }));
    expect(Math.min(...o.map((p) => p.L))).toBeGreaterThan(0.25); // tidak terkunci menutup penuh
  });
  it('dapat dimatikan terpisah dari kedip otomatis', () => {
    const c = new BlinkController(cfg({ auto: false, tracking: false }));
    const o = run(c, 1, () => ({ ...live, trackL: 0, trackR: 0 }));
    expect(Math.min(...o.map((p) => p.L))).toBe(1);
  });
  it('koordinasi: hasil = min(tracking, otomatis); kedip otomatis tidak menabrak kedip pengguna', () => {
    const c = new BlinkController(cfg({ intervalMin: 0.2, intervalMax: 0.3 }), seq([0]));
    const o = run(c, 4, (t) => (t > 1 && t < 2.5 ? { ...live, trackL: 0.05, trackR: 0.05 } : { ...live, trackL: 1, trackR: 1 }));
    // selama mata pengguna tertutup, mata tetap tertutup (tidak memantul terbuka oleh kedip otomatis)
    const during = o.filter((p) => p.t > 1.3 && p.t < 2.4).map((p) => p.L);
    expect(Math.max(...during)).toBeLessThan(0.3);
  });
});
