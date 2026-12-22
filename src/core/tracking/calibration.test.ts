import { describe, expect, it } from 'vitest';
import {
  CalibrationSession,
  STEPS,
  defaultCalibration,
  isCalibrated,
  normalize,
  sanitizeCalibration,
  type Calibration,
  type StepId,
} from './calibration';
import type { BodyFeatures, FaceFeatures, RawFeatures } from './types';

const face = (o: Partial<FaceFeatures> = {}): FaceFeatures => ({
  headX: 0, headY: 0, yaw: 0, pitch: 0.55, roll: 0, eyeOpenL: 0.9, eyeOpenR: 0.9, gazeX: 0, gazeY: 0,
  mouthOpen: 0, smile: 0, mouthWidth: 0.5, browUp: 0, browDown: 0, squint: 0, ...o,
});
const body = (o: Partial<BodyFeatures> = {}): BodyFeatures => ({
  shoulderX: 0, shoulderY: 0.3, shoulderRoll: 0, shoulderWidth: 0.3, lean: 0, torsoTurn: 0, hipRoll: 0, hipX: 0, hipsVisible: true, ...o,
});
const step = (id: StepId) => STEPS.find((s) => s.id === id)!;

function run(cal: Calibration, id: StepId, gen: (i: number, n: number) => RawFeatures) {
  const s = step(id);
  const sess = new CalibrationSession(s, cal);
  const n = Math.ceil(s.durationMs / 33) + 2;
  let p = sess.progress();
  for (let i = 0; i < n; i++) p = sess.push(gen(i, n), i * 33);
  return { res: sess.finish(), p };
}
const steady = (f: Partial<FaceFeatures> = {}, b?: Partial<BodyFeatures>) => (): RawFeatures => ({ face: face(f), body: b ? body(b) : null });

describe('normalisasi', () => {
  it('nilai netral menghasilkan 0, mata terbuka 1', () => {
    const { n } = normalize({ face: face(), body: null }, defaultCalibration());
    expect(n.yaw).toBeCloseTo(0, 5);
    expect(n.headX).toBeCloseTo(0, 5);
    expect(n.eyeOpenL).toBe(1);
    expect(n.mouthOpen).toBe(0);
  });

  it('dibatasi -1..1 dan mulut 0..1', () => {
    const { n } = normalize({ face: face({ yaw: 5, roll: -5, mouthOpen: 1, headX: 3 }), body: null }, defaultCalibration());
    expect(n.yaw).toBe(1);
    expect(n.roll).toBe(-1);
    expect(n.headX).toBe(1);
    expect(n.mouthOpen).toBe(1);
  });

  it('kedip: mata tertutup = 0', () => {
    const { n } = normalize({ face: face({ eyeOpenL: 0.1, eyeOpenR: 0.1 }), body: null }, defaultCalibration());
    expect(n.eyeOpenL).toBe(0);
  });

  it('pinggul tidak terlihat: lean diestimasi dari bahu dan ditandai', () => {
    const r = normalize({ face: null, body: body({ lean: null, hipRoll: null, hipsVisible: false, shoulderX: 0.2 }) }, defaultCalibration());
    expect(r.meta.hipsEstimated).toBe(true);
    expect(r.n.lean!).toBeGreaterThan(0.3);
  });

  it('tanda terbalik membalik arah', () => {
    const c = defaultCalibration();
    c.signs.yaw = -1;
    expect(normalize({ face: face({ yaw: 0.25 }), body: null }, c).n.yaw!).toBeLessThan(0);
  });
});

describe('sesi kalibrasi', () => {
  it('netral: menyimpan baseline dan menandai selesai', () => {
    const { res } = run(defaultCalibration(), 'netral', steady({ headX: 0.05, pitch: 0.6, eyeOpenL: 0.8, eyeOpenR: 0.82 }, {}));
    expect(res.ok).toBe(true);
    expect(res.calibration.neutral.headX).toBeCloseTo(0.05, 3);
    expect(res.calibration.neutral.pitch).toBeCloseTo(0.6, 3);
    expect(res.calibration.neutral.shoulderY).toBeCloseTo(0.3, 3);
    expect(isCalibrated(res.calibration)).toBe(true);
  });

  it('netral gagal bila kepala banyak bergerak', () => {
    const { res } = run(defaultCalibration(), 'netral', (i) => ({ face: face({ yaw: i % 2 ? 0.4 : -0.4 }), body: null }));
    expect(res.ok).toBe(false);
  });

  it('gagal bila wajah tidak terdeteksi', () => {
    const { res, p } = run(defaultCalibration(), 'netral', () => ({ face: null, body: null }));
    expect(res.ok).toBe(false);
    expect(p.detecting).toBe(false);
    expect(p.progress).toBe(0);
  });

  it('kiri/kanan: arah benar tidak membalik tanda; rentang dari ukuran gerak pengguna', () => {
    let c = run(defaultCalibration(), 'netral', steady()).res.calibration;
    const kiri = run(c, 'kiri', steady({ yaw: -0.4, gazeX: -0.4 }));
    expect(kiri.res.ok).toBe(true);
    c = kiri.res.calibration;
    expect(c.signs.yaw).toBe(1);
    const kanan = run(c, 'kanan', steady({ yaw: 0.4, gazeX: 0.4 }));
    expect(kanan.res.ok).toBe(true);
    expect(kanan.res.calibration.ranges.yaw).toBeCloseTo(0.36, 2);
    expect(kanan.res.calibration.signs.yaw).toBe(1);
  });

  it('kiri/kanan: arah terbalik pada perangkat membalik tanda otomatis', () => {
    let c = run(defaultCalibration(), 'netral', steady()).res.calibration;
    c = run(c, 'kiri', steady({ yaw: 0.4, gazeX: 0.4 })).res.calibration; // "kiri" teramati positif
    expect(c.signs.yaw).toBe(-1);
    expect(c.signs.gazeX).toBe(-1);
    c = run(c, 'kanan', steady({ yaw: -0.4, gazeX: -0.4 })).res.calibration;
    expect(c.signs.yaw).toBe(-1); // konsisten, tidak membalik lagi
    // setelah kalibrasi, "kanan" menghasilkan nilai positif ternormalisasi
    expect(normalize({ face: face({ yaw: -0.4 }), body: null }, c).n.yaw!).toBeGreaterThan(0.9);
  });

  it('gerakan terlalu kecil ditolak dengan pesan', () => {
    const c = run(defaultCalibration(), 'netral', steady()).res.calibration;
    const r = run(c, 'kiri', steady({ yaw: -0.01 })).res;
    expect(r.ok).toBe(false);
    expect(r.reason).toContain('terlalu kecil');
  });

  it('miring dan atas/bawah menetapkan rentang dan tanda', () => {
    let c = run(defaultCalibration(), 'netral', steady()).res.calibration;
    const m = run(c, 'miring', steady({ roll: -0.4 }));
    expect(m.res.ok).toBe(true);
    c = m.res.calibration;
    expect(c.ranges.roll).toBeCloseTo(0.36, 2);
    c = run(c, 'atas', steady({ pitch: 0.55 - 0.12, gazeY: -0.3 })).res.calibration;
    c = run(c, 'bawah', steady({ pitch: 0.55 + 0.12, gazeY: 0.3 })).res.calibration;
    expect(c.signs.pitch).toBe(1);
    expect(c.ranges.pitch).toBeCloseTo(0.108, 2);
  });

  it('kedip: tingkat mata tertutup tersimpan; kedip tidak terdeteksi ditolak', () => {
    const c = run(defaultCalibration(), 'netral', steady()).res.calibration;
    const ok = run(c, 'kedip', (i) => ({ face: face(i % 20 < 5 ? { eyeOpenL: 0.12, eyeOpenR: 0.1 } : {}), body: null }));
    expect(ok.res.ok).toBe(true);
    expect(ok.res.calibration.eyeClosedL).toBeCloseTo(0.17, 2);
    const bad = run(c, 'kedip', steady());
    expect(bad.res.ok).toBe(false);
  });

  it('mulut: rentang dari bukaan maksimum pengguna', () => {
    const c = run(defaultCalibration(), 'netral', steady()).res.calibration;
    const r = run(c, 'mulut', (i) => ({ face: face({ mouthOpen: i % 30 < 10 ? 0.7 : 0.05 }), body: null }));
    expect(r.res.ok).toBe(true);
    expect(r.res.calibration.ranges.mouthOpen).toBeGreaterThan(0.5);
    expect(run(c, 'mulut', steady({ mouthOpen: 0.05 })).res.ok).toBe(false);
  });

  it('tubuh: butuh badan terdeteksi; rentang dari gerakan pengguna', () => {
    const c = run(defaultCalibration(), 'netral', steady({}, {})).res.calibration;
    const none = run(c, 'tubuh', steady());
    expect(none.res.ok).toBe(false);
    expect(none.res.reason).toContain('Badan');
    const r = run(c, 'tubuh', (i) => ({ face: face(), body: body({ shoulderX: Math.sin(i / 5) * 0.2, shoulderRoll: Math.sin(i / 5) * 0.2 }) }));
    expect(r.res.ok).toBe(true);
    expect(r.res.calibration.ranges.bodyX).toBeGreaterThan(0.12);
    expect(r.res.calibration.ranges.bodyX).toBeLessThan(0.22);
  });

  it('progres hanya berjalan saat terdeteksi', () => {
    const sess = new CalibrationSession(step('netral'), defaultCalibration());
    sess.push({ face: null, body: null }, 0);
    sess.push({ face: null, body: null }, 5000);
    expect(sess.progress().progress).toBe(0);
    sess.push({ face: face(), body: null }, 5100);
    sess.push({ face: face(), body: null }, 5700);
    expect(sess.progress().progress).toBeGreaterThan(0.3);
  });

  it('hasil gagal tidak mengubah kalibrasi sebelumnya', () => {
    const base = defaultCalibration();
    const r = run(base, 'kiri', steady({ yaw: 0 })).res;
    expect(r.ok).toBe(false);
    expect(r.calibration).toBe(base);
  });
});

describe('sanitizeCalibration', () => {
  it('data rusak/versi lain -> bawaan', () => {
    expect(sanitizeCalibration(null).done).toEqual({});
    expect(sanitizeCalibration({ version: 99 }).neutral.pitch).toBeCloseTo(0.55, 5);
    expect(sanitizeCalibration('x').ranges.yaw).toBeCloseTo(0.5, 5);
  });

  it('nilai tidak valid diganti bawaan, nilai valid dipertahankan', () => {
    const c = defaultCalibration();
    c.done.netral = true;
    c.ranges.yaw = 0.3;
    const dirty = JSON.parse(JSON.stringify(c));
    dirty.ranges.roll = 'abc';
    dirty.ranges.pitch = -3;
    dirty.signs.yaw = 7;
    dirty.neutral.headX = null;
    const s = sanitizeCalibration(dirty);
    expect(s.ranges.yaw).toBeCloseTo(0.3, 5);
    expect(s.ranges.roll).toBeCloseTo(0.45, 5);
    expect(s.ranges.pitch).toBeCloseTo(0.15, 5);
    expect(s.signs.yaw).toBe(1);
    expect(s.neutral.headX).toBe(0);
    expect(s.done.netral).toBe(true);
  });

  it('bulat-balik JSON (IndexedDB) menjaga data', () => {
    const c = run(defaultCalibration(), 'netral', steady({ headX: 0.1 })).res.calibration;
    const back = sanitizeCalibration(JSON.parse(JSON.stringify(c)));
    expect(back.neutral.headX).toBeCloseTo(0.1, 3);
    expect(isCalibrated(back)).toBe(true);
  });
});
