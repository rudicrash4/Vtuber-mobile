import { describe, expect, it } from 'vitest';
import { STEPS } from './calibration';
import { frame } from './fixtures';
import { TrackingPipeline } from './pipeline';
import { defaultSettings, MODE_SMOOTHING, sanitizeSettings, type TrackingSettings } from './settings';

const FPS = 30;
const DT = 1000 / FPS;

function mk(over: Partial<TrackingSettings> = {}) {
  const s = { ...defaultSettings(), ...over };
  const p = new TrackingPipeline(s);
  p.setActive(true);
  return p;
}
/** mengalirkan `ms` milidetik frame yang sama; mengembalikan waktu akhir */
function stream(p: TrackingPipeline, fr: Parameters<typeof frame>[0] | null, from: number, ms: number) {
  let t = from;
  for (; t < from + ms; t += DT) {
    if (fr) p.update(frame(fr), t);
    else p.tick(t);
  }
  return t;
}

const FACE_RIGHT = { face: { cx: 0.5, rollImg: 0, noseT: -0.5 } }; // subjek menoleh ke kanannya (hidung ke kiri gambar)

describe('TrackingPipeline: deteksi wajah/badan', () => {
  it('wajah terdeteksi: status tracking dan nilai mengikuti gerakan', () => {
    const p = mk({ mode: 'direct', smoothing: 0 });
    stream(p, { face: { cx: 0.5 } }, 0, 500);
    expect(p.state(500).face).toBe('tracking');
    const t = stream(p, FACE_RIGHT, 500, 800);
    expect(p.state(t).n.yaw).toBeGreaterThan(0.5); // ke kanan layar (cermin)
  });

  it('badan terdeteksi lewat pose: status body tracking dan lean', () => {
    const p = mk();
    const t = stream(p, { face: { cx: 0.5 }, pose: { hipOffsetX: -0.1 } }, 0, 1200);
    const s = p.state(t);
    expect(s.body).toBe('tracking');
    expect(Math.abs(s.n.lean)).toBeGreaterThan(0.2);
    expect(s.hipsEstimated).toBe(false);
  });

  it('pinggul tidak terlihat: ditandai estimasi', () => {
    const p = mk();
    const t = stream(p, { face: { cx: 0.5 }, pose: { hipOffsetX: null } }, 0, 600);
    expect(p.state(t).hipsEstimated).toBe(true);
  });

  it('frame yang tidak menjalankan model menahan nilai terakhir (bukan menganggap hilang)', () => {
    const p = mk({ mode: 'direct', smoothing: 0 });
    let t = stream(p, { ...FACE_RIGHT, pose: { rollImg: 0.2 } }, 0, 600);
    const bodyBefore = p.state(t).n.shoulderRoll;
    // 10 frame hanya wajah (pose tidak dijalankan)
    for (let i = 0; i < 10; i++, t += DT) p.update(frame({ ...FACE_RIGHT, pose: undefined, poseRan: false }), t);
    expect(p.state(t).body).toBe('tracking');
    expect(p.state(t).n.shoulderRoll).toBeCloseTo(bodyBefore, 3);
  });

  it('pengaturan face/body dimatikan: kanal tidak aktif', () => {
    const p = mk({ body: false });
    const t = stream(p, { face: { cx: 0.5 }, pose: {} }, 0, 600);
    expect(p.state(t).body).toBe('idle');
    expect(p.state(t).n.lean).toBe(0);
  });
});

describe('TrackingPipeline: tracking hilang dan pemulihan', () => {
  it('hilang -> status lost -> nilai turun halus ke netral, bukan melompat', () => {
    const p = mk({ mode: 'direct', smoothing: 0, lostRecovery: 0.8 });
    let t = stream(p, FACE_RIGHT, 0, 800);
    const peak = p.state(t).n.yaw;
    expect(peak).toBeGreaterThan(0.5);
    t = stream(p, { face: null }, t, 450); // wajah hilang
    const early = p.state(t);
    expect(early.face).toBe('lost');
    expect(early.n.yaw).toBeGreaterThan(0.02); // belum nol
    expect(early.n.yaw).toBeLessThan(peak); // sudah mulai turun
    // setiap langkah turun monoton tanpa lonjakan
    let last = early.n.yaw;
    for (let i = 0; i < 60; i++, t += DT) {
      const y = p.tick(t).n.yaw;
      expect(y).toBeLessThan(last + 1e-9);
      last = y;
    }
    expect(last).toBeLessThan(0.1);
  });

  it('wajah kembali: status pulih dan mengikuti lagi', () => {
    const p = mk({ mode: 'direct', smoothing: 0 });
    let t = stream(p, FACE_RIGHT, 0, 600);
    t = stream(p, { face: null }, t, 2500);
    expect(p.state(t).face).toBe('lost');
    t = stream(p, FACE_RIGHT, t, 600);
    expect(p.state(t).face).toBe('tracking');
    expect(p.state(t).n.yaw).toBeGreaterThan(0.4);
  });

  it('lostRecovery lebih kecil = kembali ke netral lebih cepat', () => {
    const settle = (rec: number) => {
      const p = mk({ mode: 'direct', smoothing: 0, lostRecovery: rec });
      let t = stream(p, FACE_RIGHT, 0, 600);
      t = stream(p, { face: null }, t, 400);
      return p.state(t).n.yaw;
    };
    expect(settle(0.15)).toBeLessThan(settle(2));
  });

  it('berhenti: kembali ke netral lalu isSettled', () => {
    const p = mk({ mode: 'direct', smoothing: 0, lostRecovery: 0.3 });
    let t = stream(p, { ...FACE_RIGHT, pose: { rollImg: 0.2 } }, 0, 800);
    expect(p.isSettled()).toBe(false);
    p.setActive(false);
    t = stream(p, null, t, 400);
    expect(p.state(t).face).toBe('idle');
    t = stream(p, null, t, 4000);
    expect(p.isSettled()).toBe(true);
  });

  it('mulai lagi dari status mencari, bukan "hilang"', () => {
    const p = mk();
    p.setActive(false);
    p.setActive(true);
    expect(p.state(0).face).toBe('searching');
  });

  it('reset mengembalikan semuanya ke netral seketika', () => {
    const p = mk({ mode: 'direct', smoothing: 0 });
    const t = stream(p, FACE_RIGHT, 0, 800);
    p.reset();
    expect(p.isSettled()).toBe(true);
    expect(p.state(t).expression).toBe('netral');
  });
});

describe('TrackingPipeline: smoothing dan mode', () => {
  const step = (mode: 'direct' | 'smooth') => {
    const p = mk({ mode, smoothing: MODE_SMOOTHING[mode] });
    let t = stream(p, { face: { cx: 0.5 } }, 0, 600);
    for (let i = 0; i < 3; i++, t += DT) p.update(frame(FACE_RIGHT), t);
    return p.state(t).n.yaw;
  };
  it('mode Langsung merespons lebih cepat daripada mode Halus', () => {
    expect(step('direct')).toBeGreaterThan(step('smooth'));
  });

  it('smoothing meredam derau frame-ke-frame', () => {
    const jitter = (smoothing: number) => {
      const p = mk({ mode: 'smooth', smoothing });
      const ys: number[] = [];
      let t = 0;
      for (let i = 0; i < 200; i++, t += DT) {
        const noseT = (i % 2 ? 0.08 : -0.08) * 1; // goyangan kecil
        p.update(frame({ face: { cx: 0.5, noseT } }), t);
        if (i > 30) ys.push(p.state(t).n.yaw);
      }
      const m = ys.reduce((a, b) => a + b, 0) / ys.length;
      return ys.reduce((a, b) => a + (b - m) ** 2, 0) / ys.length;
    };
    expect(jitter(0.9)).toBeLessThan(jitter(0) * 0.4);
  });

  it('perubahan pengaturan smoothing berlaku tanpa membuat ulang pipeline', () => {
    const p = mk({ mode: 'direct', smoothing: 0 });
    const a = (() => { let t = stream(p, { face: { cx: 0.5 } }, 0, 400); p.update(frame(FACE_RIGHT), t); return p.state(t).n.yaw; })();
    const q = mk({ mode: 'direct', smoothing: 0 });
    q.setSettings({ ...q.settings, smoothing: 0.95 });
    const b = (() => { let t = stream(q, { face: { cx: 0.5 } }, 0, 400); q.update(frame(FACE_RIGHT), t); return q.state(t).n.yaw; })();
    expect(a).toBeGreaterThan(b);
  });
});

describe('TrackingPipeline: ekspresi manual vs otomatis', () => {
  const HAPPY = { mouthSmileLeft: 0.9, mouthSmileRight: 0.9, cheekSquintLeft: 0.6, cheekSquintRight: 0.6 };
  it('otomatis mendeteksi senang dan bentuk mulut senyum', () => {
    const p = mk();
    const t = stream(p, { face: { cx: 0.5, blend: HAPPY } }, 0, 2000);
    expect(p.state(t).expression).toBe('senang');
    expect(p.state(t).mouth).toBe('senyum');
  });

  it('kunci manual dipertahankan walau deteksi otomatis berbeda', () => {
    const s = sanitizeSettings({ ...defaultSettings(), expression: { mode: 'sedih', threshold: 0.5 } });
    const p = mk({ expression: s.expression });
    const t = stream(p, { face: { cx: 0.5, blend: HAPPY } }, 0, 2000);
    expect(p.state(t).expression).toBe('sedih');
    p.setSettings({ ...p.settings, expression: { mode: 'auto', threshold: 0.5 } });
    const t2 = stream(p, { face: { cx: 0.5, blend: HAPPY } }, t, 2000);
    expect(p.state(t2).expression).toBe('senang');
  });
});

describe('TrackingPipeline: kalibrasi terhubung', () => {
  it('sesi kalibrasi menerima fitur mentah dan hasilnya mengubah normalisasi', () => {
    const p = mk({ mode: 'direct', smoothing: 0 });
    const sess = p.startCalibration(STEPS[0]);
    let t = 0;
    for (; t < 2200; t += DT) p.update(frame({ face: { cx: 0.6 } }), t);
    expect(sess.progress().progress).toBe(1);
    const r = sess.finish();
    expect(r.ok).toBe(true);
    p.setCalibration(r.calibration);
    p.cancelCalibration();
    // posisi netral baru (cx 0.6) kini dianggap 0
    t = stream(p, { face: { cx: 0.6 } }, t, 800);
    expect(Math.abs(p.state(t).n.headX)).toBeLessThan(0.05);
  });
});

describe('settings', () => {
  it('sanitize: nilai di luar rentang dibatasi dan tipe salah diganti bawaan', () => {
    const s = sanitizeSettings({ ...defaultSettings(), smoothing: 9, range: -3, mode: 'x', sensitivity: { global: 99, head: 'a' }, parts: { head: 'ya' }, expression: { mode: 'tidak-ada', threshold: 5 } });
    expect(s.smoothing).toBe(1);
    expect(s.range).toBe(0.2);
    expect(s.mode).toBe('smooth');
    expect(s.sensitivity.global).toBe(2);
    expect(s.sensitivity.head).toBe(1);
    expect(s.parts.head).toBe(true);
    expect(s.expression.mode).toBe('auto');
    expect(s.expression.threshold).toBe(0.8);
  });

  it('sanitize: versi lain/null -> bawaan; bulat-balik JSON menjaga nilai', () => {
    expect(sanitizeSettings(null).profile).toBe('balanced');
    const d = defaultSettings();
    d.profile = 'performance';
    d.parts.waist = false;
    d.mouthMap = { tutup: 'abc' };
    const back = sanitizeSettings(JSON.parse(JSON.stringify(d)));
    expect(back.profile).toBe('performance');
    expect(back.parts.waist).toBe(false);
    expect(back.mouthMap.tutup).toBe('abc');
  });
});
