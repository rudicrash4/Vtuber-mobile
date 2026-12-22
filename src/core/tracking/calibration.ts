// Kalibrasi bertahap + normalisasi besaran mentah menjadi -1..1.
//
// Kalibrasi tidak wajib: tanpa kalibrasi dipakai nilai bawaan. Kalibrasi juga memeriksa arah
// (tanda) tiap besaran: bila geometri di features.ts ternyata terbalik pada perangkat tertentu,
// tanda dibalik otomatis (`signs`), sehingga arah avatar tetap benar.

import type { BodyFeatures, FaceFeatures, Normalized, RawFeatures } from './types';
import { clamp } from './types';

export const CALIBRATION_VERSION = 1;
export const CALIBRATION_KEY = 'tracking.calibration';

export type StepId = 'netral' | 'kiri' | 'kanan' | 'miring' | 'atas' | 'bawah' | 'kedip' | 'mulut' | 'tubuh';

export interface StepDef {
  id: StepId;
  title: string;
  instruction: string;
  durationMs: number;
  needsBody?: boolean;
}

export const STEPS: readonly StepDef[] = [
  { id: 'netral', title: 'Posisi netral', instruction: 'Duduk tegak, wajah menghadap kamera, tatapan lurus, mulut tertutup. Diamlah sebentar.', durationMs: 1500 },
  { id: 'kiri', title: 'Lihat ke kiri', instruction: 'Tengokkan kepala ke kiri Anda (pada pratinjau cermin: ke sisi kiri layar) sejauh yang nyaman, sambil menatap ke kiri. Tahan.', durationMs: 2200 },
  { id: 'kanan', title: 'Lihat ke kanan', instruction: 'Tengokkan kepala ke kanan Anda sejauh yang nyaman, sambil menatap ke kanan. Tahan.', durationMs: 2200 },
  { id: 'miring', title: 'Miringkan kepala', instruction: 'Miringkan kepala ke bahu kiri Anda (telinga mendekati bahu). Tahan.', durationMs: 2200 },
  { id: 'atas', title: 'Lihat ke atas', instruction: 'Dongakkan kepala ke atas sambil menatap ke atas. Tahan.', durationMs: 2200 },
  { id: 'bawah', title: 'Lihat ke bawah', instruction: 'Tundukkan kepala ke bawah sambil menatap ke bawah. Tahan.', durationMs: 2200 },
  { id: 'kedip', title: 'Berkedip', instruction: 'Kedipkan kedua mata dengan jelas beberapa kali, lalu pejamkan sebentar.', durationMs: 3000 },
  { id: 'mulut', title: 'Buka mulut', instruction: 'Buka mulut selebar yang wajar, lalu tutup, ulangi dua kali.', durationMs: 3000 },
  { id: 'tubuh', title: 'Gerakan badan', instruction: 'Pastikan bahu terlihat di kamera. Condongkan badan ke kiri dan kanan, naikkan dan turunkan bahu, miringkan bahu.', durationMs: 4000, needsBody: true },
];

export interface Baseline {
  headX: number;
  headY: number;
  yaw: number;
  pitch: number;
  roll: number;
  gazeX: number;
  gazeY: number;
  mouthOpen: number;
  smile: number;
  brow: number;
  eyeOpenL: number;
  eyeOpenR: number;
  shoulderX: number;
  shoulderY: number;
  shoulderRoll: number;
  lean: number;
  hipRoll: number;
  torsoTurn: number;
}

export interface Ranges {
  headX: number;
  headY: number;
  yaw: number;
  pitch: number;
  roll: number;
  gazeX: number;
  gazeY: number;
  mouthOpen: number;
  smile: number;
  bodyX: number;
  bodyY: number;
  shoulderRoll: number;
  lean: number;
  hipRoll: number;
  torsoTurn: number;
}

export type SignKey = 'yaw' | 'pitch' | 'roll' | 'gazeX' | 'gazeY';

export interface Calibration {
  version: number;
  createdAt: number;
  done: Partial<Record<StepId, boolean>>;
  neutral: Baseline;
  ranges: Ranges;
  signs: Record<SignKey, 1 | -1>;
  /** tingkat keterbukaan mata saat tertutup (0..1) */
  eyeClosedL: number;
  eyeClosedR: number;
  /** besar gerak (nilai mutlak) tiap arah, untuk menghitung rentang simetris */
  extremes: Partial<Record<'yawL' | 'yawR' | 'pitchU' | 'pitchD' | 'gazeXL' | 'gazeXR' | 'gazeYU' | 'gazeYD', number>>;
}

export const DEFAULT_BASELINE: Baseline = {
  headX: 0,
  headY: 0,
  yaw: 0,
  pitch: 0.55,
  roll: 0,
  gazeX: 0,
  gazeY: 0,
  mouthOpen: 0,
  smile: 0,
  brow: 0,
  eyeOpenL: 0.88,
  eyeOpenR: 0.88,
  shoulderX: 0,
  shoulderY: 0.3,
  shoulderRoll: 0,
  lean: 0,
  hipRoll: 0,
  torsoTurn: 0,
};

export const DEFAULT_RANGES: Ranges = {
  headX: 0.25,
  headY: 0.2,
  yaw: 0.5,
  pitch: 0.15,
  roll: 0.45,
  gazeX: 0.55,
  gazeY: 0.45,
  mouthOpen: 0.6,
  smile: 0.6,
  bodyX: 0.3,
  bodyY: 0.2,
  shoulderRoll: 0.3,
  lean: 0.35,
  hipRoll: 0.3,
  torsoTurn: 0.5,
};

export function defaultCalibration(): Calibration {
  return {
    version: CALIBRATION_VERSION,
    createdAt: 0,
    done: {},
    neutral: { ...DEFAULT_BASELINE },
    ranges: { ...DEFAULT_RANGES },
    signs: { yaw: 1, pitch: 1, roll: 1, gazeX: 1, gazeY: 1 },
    eyeClosedL: 0.3,
    eyeClosedR: 0.3,
    extremes: {},
  };
}

export function isCalibrated(c: Calibration | null | undefined): boolean {
  return !!c && !!c.done.netral;
}

/** Memvalidasi data dari IndexedDB; nilai tidak valid diganti bawaan (data rusak tidak boleh merusak aplikasi). */
export function sanitizeCalibration(raw: unknown): Calibration {
  const base = defaultCalibration();
  if (!raw || typeof raw !== 'object') return base;
  const r = raw as Partial<Calibration>;
  if (r.version !== CALIBRATION_VERSION) return base;
  const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
  const out = defaultCalibration();
  out.createdAt = num(r.createdAt, 0);
  for (const k of Object.keys(out.neutral) as (keyof Baseline)[]) out.neutral[k] = num((r.neutral as Partial<Baseline> | undefined)?.[k], out.neutral[k]);
  for (const k of Object.keys(out.ranges) as (keyof Ranges)[]) {
    const v = num((r.ranges as Partial<Ranges> | undefined)?.[k], out.ranges[k]);
    out.ranges[k] = v > 1e-3 ? v : out.ranges[k];
  }
  for (const k of Object.keys(out.signs) as SignKey[]) out.signs[k] = (r.signs as Partial<Record<SignKey, number>> | undefined)?.[k] === -1 ? -1 : 1;
  out.eyeClosedL = clamp(num(r.eyeClosedL, 0.3), 0, 0.9);
  out.eyeClosedR = clamp(num(r.eyeClosedR, 0.3), 0, 0.9);
  if (r.done && typeof r.done === 'object') for (const s of STEPS) if ((r.done as Record<string, unknown>)[s.id] === true) out.done[s.id] = true;
  if (r.extremes && typeof r.extremes === 'object') {
    for (const [k, v] of Object.entries(r.extremes)) if (typeof v === 'number' && Number.isFinite(v) && v > 0) (out.extremes as Record<string, number>)[k] = v;
  }
  return out;
}

// ---------- Normalisasi ----------

export interface NormalizeMeta {
  hasFace: boolean;
  hasBody: boolean;
  hipsEstimated: boolean;
}

export function normalize(raw: RawFeatures, cal: Calibration): { n: Partial<Normalized>; meta: NormalizeMeta } {
  const n: Partial<Normalized> = {};
  const meta: NormalizeMeta = { hasFace: !!raw.face, hasBody: !!raw.body, hipsEstimated: false };
  if (raw.face) Object.assign(n, normalizeFace(raw.face, cal));
  if (raw.body) {
    const b = normalizeBody(raw.body, cal);
    Object.assign(n, b.n);
    meta.hipsEstimated = b.hipsEstimated;
  }
  return { n, meta };
}

const sym = (v: number, range: number): number => clamp(v / Math.max(range, 1e-3), -1, 1);

function normalizeFace(f: FaceFeatures, c: Calibration): Partial<Normalized> {
  const nu = c.neutral;
  const r = c.ranges;
  const eye = (open: number, closed: number, openLevel: number) => clamp((open - closed) / Math.max(openLevel - closed, 0.1), 0, 1);
  return {
    headX: sym(f.headX - nu.headX, r.headX),
    headY: sym(f.headY - nu.headY, r.headY),
    yaw: c.signs.yaw * sym(f.yaw - nu.yaw, r.yaw),
    pitch: c.signs.pitch * sym(f.pitch - nu.pitch, r.pitch),
    roll: c.signs.roll * sym(f.roll - nu.roll, r.roll),
    eyeOpenL: eye(f.eyeOpenL, c.eyeClosedL, nu.eyeOpenL),
    eyeOpenR: eye(f.eyeOpenR, c.eyeClosedR, nu.eyeOpenR),
    gazeX: c.signs.gazeX * sym(f.gazeX - nu.gazeX, r.gazeX),
    gazeY: c.signs.gazeY * sym(f.gazeY - nu.gazeY, r.gazeY),
    mouthOpen: clamp((f.mouthOpen - nu.mouthOpen) / Math.max(r.mouthOpen, 1e-3), 0, 1),
    smile: clamp((f.smile - nu.smile) / Math.max(r.smile, 1e-3), 0, 1),
    mouthWidth: f.mouthWidth,
    brow: sym(f.browUp - f.browDown - nu.brow, 0.5),
    // blendshape eyeSquint naik ringan saat tersenyum/membelalak; ambang 0.2 membuang derau netral
    eyeSquint: clamp((f.squint - 0.2) / 0.6, 0, 1),
    // selisih alis kiri/kanan; zona mati stabilizer membuang asimetri netral yang kecil
    browTilt: clamp((f.browAsym ?? 0) / 0.5, -1, 1),
  };
}

function normalizeBody(b: BodyFeatures, c: Calibration): { n: Partial<Normalized>; hipsEstimated: boolean } {
  const nu = c.neutral;
  const r = c.ranges;
  const bodyX = sym(b.shoulderX - nu.shoulderX, r.bodyX);
  const bodyY = sym(b.shoulderY - nu.shoulderY, r.bodyY);
  const shoulderRoll = sym(b.shoulderRoll - nu.shoulderRoll, r.shoulderRoll);
  // Pinggul sering di luar kamera: bila tidak terlihat, condong badan DIESTIMASI dari pergeseran bahu (interpolasi).
  const lean = b.lean !== null ? sym(b.lean - nu.lean, r.lean) : clamp(bodyX * 0.8 + shoulderRoll * 0.2, -1, 1);
  const hipRoll = b.hipRoll !== null ? sym(b.hipRoll - nu.hipRoll, r.hipRoll) : shoulderRoll * 0.4;
  return {
    n: { bodyX, bodyY, shoulderRoll, lean, hipRoll, torsoTurn: sym(b.torsoTurn - nu.torsoTurn, r.torsoTurn) },
    hipsEstimated: !b.hipsVisible,
  };
}

// ---------- Sesi kalibrasi satu tahap ----------

export interface StepResult {
  ok: boolean;
  reason?: string;
  calibration: Calibration;
}

export interface StepProgress {
  progress: number;
  samples: number;
  /** false bila wajah (atau badan) belum terdeteksi sehingga waktu belum berjalan */
  detecting: boolean;
  done: boolean;
}

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const s = [...values].sort((a, b) => a - b);
  const i = clamp(Math.round((s.length - 1) * p), 0, s.length - 1);
  return s[i];
}
const median = (v: number[]) => percentile(v, 0.5);
const MIN_SAMPLES = 6;

export class CalibrationSession {
  private face: FaceFeatures[] = [];
  private body: BodyFeatures[] = [];
  private startT: number | null = null;
  private lastT = 0;
  private finished = false;
  private detecting = false;

  constructor(
    readonly step: StepDef,
    private readonly base: Calibration,
  ) {}

  push(raw: RawFeatures, tMs: number): StepProgress {
    this.lastT = tMs;
    const ok = this.step.needsBody ? !!raw.body : !!raw.face;
    this.detecting = ok;
    if (ok) {
      if (this.startT === null) this.startT = tMs;
      if (raw.face) this.face.push(raw.face);
      if (raw.body) this.body.push(raw.body);
    }
    return this.progress();
  }

  progress(): StepProgress {
    const elapsed = this.startT === null ? 0 : this.lastT - this.startT;
    const p = clamp(elapsed / this.step.durationMs, 0, 1);
    const n = this.step.needsBody ? this.body.length : this.face.length;
    return { progress: p, samples: n, detecting: this.detecting, done: p >= 1 && n >= MIN_SAMPLES };
  }

  /** Menghitung hasil tahap; memakai sampel yang terkumpul sejauh ini. */
  finish(): StepResult {
    this.finished = true;
    const fail = (reason: string): StepResult => ({ ok: false, reason, calibration: this.base });
    const needBody = !!this.step.needsBody;
    if ((needBody ? this.body.length : this.face.length) < MIN_SAMPLES) {
      return fail(needBody ? 'Badan/bahu tidak terdeteksi cukup lama. Mundurkan kamera hingga bahu terlihat, lalu ulangi.' : 'Wajah tidak terdeteksi cukup lama. Hadapkan wajah ke kamera dengan cahaya cukup, lalu ulangi.');
    }
    const cal: Calibration = JSON.parse(JSON.stringify(this.base));
    const nu = cal.neutral;
    const f = this.face;
    const col = (k: keyof FaceFeatures) => f.map((x) => x[k] as number);

    switch (this.step.id) {
      case 'netral': {
        const m = (k: keyof FaceFeatures) => median(col(k));
        // Kestabilan: gerakan besar selama tahap netral = kalibrasi tidak andal.
        const spread = percentile(col('yaw'), 0.9) - percentile(col('yaw'), 0.1);
        if (spread > 0.3) return fail('Kepala terlalu banyak bergerak. Diamlah selama tahap ini, lalu ulangi.');
        Object.assign(nu, {
          headX: m('headX'),
          headY: m('headY'),
          yaw: m('yaw'),
          pitch: m('pitch'),
          roll: m('roll'),
          gazeX: m('gazeX'),
          gazeY: m('gazeY'),
          mouthOpen: m('mouthOpen'),
          smile: m('smile'),
          brow: median(f.map((x) => x.browUp - x.browDown)),
          eyeOpenL: clamp(percentile(col('eyeOpenL'), 0.8), 0.3, 1),
          eyeOpenR: clamp(percentile(col('eyeOpenR'), 0.8), 0.3, 1),
        });
        if (this.body.length >= MIN_SAMPLES) {
          const b = this.body;
          const mb = (fn: (x: BodyFeatures) => number | null) => median(b.map(fn).filter((v): v is number => v !== null));
          nu.shoulderX = mb((x) => x.shoulderX);
          nu.shoulderY = mb((x) => x.shoulderY);
          nu.shoulderRoll = mb((x) => x.shoulderRoll);
          nu.torsoTurn = mb((x) => x.torsoTurn);
          const leans = b.map((x) => x.lean).filter((v): v is number => v !== null);
          nu.lean = leans.length ? median(leans) : 0;
          const hips = b.map((x) => x.hipRoll).filter((v): v is number => v !== null);
          nu.hipRoll = hips.length ? median(hips) : 0;
        }
        break;
      }
      case 'kiri':
      case 'kanan': {
        // Kiri diharapkan negatif; bila teramati positif tanda dibalik.
        const want = this.step.id === 'kiri' ? -1 : 1;
        const dev = col('yaw').map((v) => v - nu.yaw);
        const ext = extreme(dev);
        if (Math.abs(ext) < 0.2 * DEFAULT_RANGES.yaw) return fail('Tengokan kepala terlalu kecil. Tengok lebih jauh dan tahan, lalu ulangi.');
        const observed = Math.sign(ext) * cal.signs.yaw;
        if (observed !== want) {
          // arah teramati berlawanan: balik tanda yaw
          cal.signs.yaw = (cal.signs.yaw * -1) as 1 | -1;
        }
        const mag = Math.abs(ext);
        if (this.step.id === 'kiri') cal.extremes.yawL = mag;
        else cal.extremes.yawR = mag;
        const gdev = col('gazeX').map((v) => v - nu.gazeX);
        const gext = extreme(gdev);
        if (Math.abs(gext) >= 0.1) {
          const gobs = Math.sign(gext) * cal.signs.gazeX;
          if (gobs !== want) cal.signs.gazeX = (cal.signs.gazeX * -1) as 1 | -1;
          if (this.step.id === 'kiri') cal.extremes.gazeXL = Math.abs(gext);
          else cal.extremes.gazeXR = Math.abs(gext);
        }
        cal.ranges.yaw = symRange(cal.extremes.yawL, cal.extremes.yawR, DEFAULT_RANGES.yaw);
        cal.ranges.gazeX = symRange(cal.extremes.gazeXL, cal.extremes.gazeXR, DEFAULT_RANGES.gazeX);
        break;
      }
      case 'miring': {
        const dev = col('roll').map((v) => v - nu.roll);
        const ext = extreme(dev);
        if (Math.abs(ext) < 0.2 * DEFAULT_RANGES.roll) return fail('Kemiringan terlalu kecil. Miringkan kepala lebih jauh, lalu ulangi.');
        // miring ke kiri (cermin) diharapkan negatif
        if (Math.sign(ext) * cal.signs.roll !== -1) cal.signs.roll = (cal.signs.roll * -1) as 1 | -1;
        cal.ranges.roll = Math.max(0.9 * Math.abs(ext), 0.05);
        break;
      }
      case 'atas':
      case 'bawah': {
        const want = this.step.id === 'atas' ? -1 : 1;
        const dev = col('pitch').map((v) => v - nu.pitch);
        const ext = extreme(dev);
        if (Math.abs(ext) < 0.25 * DEFAULT_RANGES.pitch) return fail('Gerakan kepala naik/turun terlalu kecil. Lakukan lebih jelas, lalu ulangi.');
        if (Math.sign(ext) * cal.signs.pitch !== want) cal.signs.pitch = (cal.signs.pitch * -1) as 1 | -1;
        const mag = Math.abs(ext);
        if (this.step.id === 'atas') cal.extremes.pitchU = mag;
        else cal.extremes.pitchD = mag;
        const gdev = col('gazeY').map((v) => v - nu.gazeY);
        const gext = extreme(gdev);
        if (Math.abs(gext) >= 0.1) {
          if (Math.sign(gext) * cal.signs.gazeY !== want) cal.signs.gazeY = (cal.signs.gazeY * -1) as 1 | -1;
          if (this.step.id === 'atas') cal.extremes.gazeYU = Math.abs(gext);
          else cal.extremes.gazeYD = Math.abs(gext);
        }
        cal.ranges.pitch = symRange(cal.extremes.pitchU, cal.extremes.pitchD, DEFAULT_RANGES.pitch);
        cal.ranges.gazeY = symRange(cal.extremes.gazeYU, cal.extremes.gazeYD, DEFAULT_RANGES.gazeY);
        break;
      }
      case 'kedip': {
        const minL = percentile(col('eyeOpenL'), 0.05);
        const minR = percentile(col('eyeOpenR'), 0.05);
        if (nu.eyeOpenL - minL < 0.2 || nu.eyeOpenR - minR < 0.2) return fail('Kedipan tidak terdeteksi pada kedua mata. Kedipkan lebih jelas (atau pejamkan), lalu ulangi.');
        cal.eyeClosedL = clamp(minL + 0.05, 0, 0.9);
        cal.eyeClosedR = clamp(minR + 0.05, 0, 0.9);
        break;
      }
      case 'mulut': {
        const max = percentile(col('mouthOpen'), 0.95) - nu.mouthOpen;
        if (max < 0.15) return fail('Mulut terbuka terlalu sedikit. Buka lebih lebar, lalu ulangi.');
        cal.ranges.mouthOpen = Math.max(0.9 * max, 0.1);
        const sm = percentile(col('smile'), 0.95) - nu.smile;
        if (sm > 0.2) cal.ranges.smile = 0.9 * sm;
        break;
      }
      case 'tubuh': {
        const b = this.body;
        const spanOf = (fn: (x: BodyFeatures) => number | null, base: number) => {
          const v = b.map(fn).filter((x): x is number => x !== null).map((x) => x - base);
          return v.length ? Math.max(Math.abs(percentile(v, 0.95)), Math.abs(percentile(v, 0.05))) : 0;
        };
        const sx = spanOf((x) => x.shoulderX, nu.shoulderX);
        const sy = spanOf((x) => x.shoulderY, nu.shoulderY);
        const sr = spanOf((x) => x.shoulderRoll, nu.shoulderRoll);
        const ln = spanOf((x) => x.lean, nu.lean);
        if (Math.max(sx / DEFAULT_RANGES.bodyX, sr / DEFAULT_RANGES.shoulderRoll) < 0.25) return fail('Gerakan badan terlalu kecil. Condongkan badan dan miringkan bahu lebih jelas, lalu ulangi.');
        if (sx > 0.03) cal.ranges.bodyX = 0.9 * sx;
        if (sy > 0.02) cal.ranges.bodyY = 0.9 * sy;
        if (sr > 0.03) cal.ranges.shoulderRoll = 0.9 * sr;
        if (ln > 0.03) cal.ranges.lean = 0.9 * ln;
        break;
      }
    }
    cal.done[this.step.id] = true;
    cal.createdAt = Date.now();
    return { ok: true, calibration: cal };
  }

  get isFinished(): boolean {
    return this.finished;
  }
}

/** Nilai dengan simpangan mutlak terbesar (persentil 95 mutlak agar tahan outlier), tetap bertanda. */
function extreme(dev: number[]): number {
  if (dev.length === 0) return 0;
  const abs = dev.map(Math.abs);
  const thr = percentile(abs, 0.9);
  const big = dev.filter((v) => Math.abs(v) >= thr);
  return median(big);
}

function symRange(a: number | undefined, b: number | undefined, fallback: number): number {
  const v = [a, b].filter((x): x is number => typeof x === 'number' && x > 0);
  if (v.length === 0) return fallback;
  return Math.max(0.9 * (v.reduce((s, x) => s + x, 0) / v.length), 0.05);
}
