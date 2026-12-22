// Pipeline tracking murni (tanpa kamera/DOM): deteksi -> fitur -> kalibrasi -> penghalusan ->
// ekspresi/mulut -> pose runtime. Waktu disuntikkan lewat parameter sehingga mudah diuji.

import { CalibrationSession, defaultCalibration, normalize, type Calibration, type StepDef } from './calibration';
import { ExpressionTracker, classifyMouth } from './expression';
import { extractFeatures } from './features';
import { OneEuro, paramsForSmoothing } from './filters';
import { ChannelStabilizer, bandScale } from './stabilizer';
import { mapTracking, type LayerInfo, type RuntimePose } from './mapper';
import type { TrackingSettings } from './settings';
import { defaultSettings } from './settings';
import { NEUTRAL, clamp, type DetectionFrame, type Expression, type MouthShape, type Normalized, type RawFeatures } from './types';
import type { RigState } from '../rig';

export type TrackStatus = 'idle' | 'searching' | 'tracking' | 'lost';

export interface PipelineState {
  face: TrackStatus;
  body: TrackStatus;
  n: Normalized;
  expression: Expression;
  mouth: MouthShape;
  hipsEstimated: boolean;
  raw: RawFeatures;
}

const FACE_KEYS: (keyof Normalized)[] = ['headX', 'headY', 'yaw', 'pitch', 'roll', 'eyeOpenL', 'eyeOpenR', 'gazeX', 'gazeY', 'mouthOpen', 'smile', 'mouthWidth', 'brow', 'browTilt', 'eyeSquint'];
const BODY_KEYS: (keyof Normalized)[] = ['bodyX', 'bodyY', 'shoulderRoll', 'lean', 'hipRoll', 'torsoTurn'];

/** Waktu (ms) tanpa deteksi sebelum dianggap hilang. */
export const LOST_AFTER_MS = 300;
/** selisih terhadap netral di bawah ini tidak terlihat, jadi langsung dianggap netral */
const SNAP = 0.01;
/** Tanpa frame baru selama ini (kamera macet/tab tersembunyi) dianggap hilang. */
const STALL_MS = 800;
/** Setelah wajah pulih, laju perubahan dipelankan selama ini agar avatar tidak melompat ke pose baru. */
export const REACQUIRE_MS = 600;
const REACQUIRE_BOOST = 0.5;

function speedFor(key: keyof Normalized): number {
  if (key === 'eyeOpenL' || key === 'eyeOpenR') return 3; // kedipan harus cepat
  if (key === 'mouthOpen' || key === 'smile' || key === 'mouthWidth') return 2;
  return 1;
}

export class TrackingPipeline {
  settings: TrackingSettings;
  calibration: Calibration;
  readonly expression = new ExpressionTracker();
  private filters = new Map<keyof Normalized, OneEuro>();
  private n: Normalized = { ...NEUTRAL };
  private faceSeen = -Infinity;
  private bodySeen = -Infinity;
  /** waktu mulai deret "model dijalankan tetapi tidak menemukan apa pun"; null = tidak sedang gagal */
  private faceMiss: number | null = null;
  private bodyMiss: number | null = null;
  private lastFrameT = -Infinity;
  private lastTick: number | null = null;
  private mouth: MouthShape = 'tutup';
  private hipsEstimated = false;
  private raw: RawFeatures = { face: null, body: null };
  private active = false;
  private session: CalibrationSession | null = null;
  private lastBlend: Record<string, number> | null = null;
  private readonly stab = new ChannelStabilizer();
  private faceWasLive = false;
  private faceReacquireUntil = -Infinity;

  constructor(settings: TrackingSettings = defaultSettings(), calibration: Calibration = defaultCalibration()) {
    this.settings = settings;
    this.calibration = calibration;
    this.expression.setMode(settings.expression.mode);
    this.applyExpressionSettings();
    this.rebuildFilters();
  }

  setSettings(s: TrackingSettings): void {
    this.settings = s;
    this.expression.setMode(s.expression.mode);
    this.applyExpressionSettings();
    this.rebuildFilters();
  }

  setCalibration(c: Calibration): void {
    this.calibration = c;
  }

  private applyExpressionSettings(): void {
    const t = this.settings.expression.threshold;
    this.expression.options = { ...this.expression.options, enter: t, exit: Math.max(t - 0.18, 0.1) };
  }

  private rebuildFilters(): void {
    const p = paramsForSmoothing(this.settings.smoothing);
    for (const k of [...FACE_KEYS, ...BODY_KEYS]) {
      const f = this.filters.get(k);
      const params = { ...p, minCutoff: p.minCutoff * speedFor(k) };
      if (f) f.params = params;
      else this.filters.set(k, new OneEuro(params));
    }
  }

  /** Mulai/berhenti: saat berhenti nilai turun perlahan ke netral lewat `tick`. */
  setActive(active: boolean): void {
    this.active = active;
    if (active) {
      this.faceSeen = -Infinity;
      this.bodySeen = -Infinity;
      this.faceMiss = null;
      this.bodyMiss = null;
      this.lastFrameT = -Infinity;
      this.lastTick = null;
    }
  }

  /** Stempel waktu (ms) deteksi terakhir; berubah hanya saat ada hasil inferensi baru. */
  get lastDetectionMs(): number {
    return this.lastFrameT;
  }

  get isActive(): boolean {
    return this.active;
  }

  // ---- kalibrasi ----
  startCalibration(step: StepDef): CalibrationSession {
    this.session = new CalibrationSession(step, this.calibration);
    return this.session;
  }
  cancelCalibration(): void {
    this.session = null;
  }
  get calibrationSession(): CalibrationSession | null {
    return this.session;
  }

  /** Masukkan hasil deteksi satu frame. `tMs` = waktu monotonik (ms). */
  update(frame: DetectionFrame, tMs: number): PipelineState {
    const feats = extractFeatures(frame, { mirror: this.settings.mirror });
    // frame yang tidak menjalankan model tidak mengubah apa pun untuk bagian itu
    const faceF = frame.faceRan ? (this.settings.face ? feats.face : null) : this.raw.face;
    const bodyF = frame.poseRan ? (this.settings.body ? feats.body : null) : this.raw.body;
    if (frame.faceRan) this.raw = { ...this.raw, face: faceF };
    if (frame.poseRan) this.raw = { ...this.raw, body: bodyF };

    this.lastFrameT = tMs;
    if (frame.faceRan) {
      if (faceF) {
        this.faceSeen = tMs;
        this.faceMiss = null;
      } else if (this.faceMiss === null) this.faceMiss = tMs;
    }
    if (frame.poseRan) {
      if (bodyF) {
        this.bodySeen = tMs;
        this.bodyMiss = null;
      } else if (this.bodyMiss === null) this.bodyMiss = tMs;
    }

    if (this.session) this.session.push({ face: frame.faceRan ? faceF : null, body: frame.poseRan ? bodyF : this.raw.body }, tMs);

    const hasFace = this.live(this.faceSeen, this.faceMiss, tMs);
    const hasBody = this.live(this.bodySeen, this.bodyMiss, tMs);

    if (hasFace && !this.faceWasLive) {
      // wajah baru terdeteksi (atau pulih setelah hilang): buang jangkar usang dan pelankan gerak awal
      this.faceReacquireUntil = tMs + REACQUIRE_MS;
      for (const k of FACE_KEYS) this.stab.reset(k);
    }
    this.faceWasLive = hasFace;
    if (frame.faceRan && faceF && frame.face) this.lastBlend = frame.face.blendshapes;
    if (hasFace && frame.faceRan && faceF) {
      const { n } = normalize({ face: faceF, body: null }, this.calibration);
      this.applyChannels(n, FACE_KEYS, tMs);
    }
    if (hasBody && frame.poseRan && bodyF) {
      const { n, meta } = normalize({ face: null, body: bodyF }, this.calibration);
      this.applyChannels(n, BODY_KEYS, tMs);
      this.hipsEstimated = meta.hipsEstimated;
    }
    this.afterChannels(tMs, hasFace);
    return this.tick(tMs);
  }

  private applyChannels(n: Partial<Normalized>, keys: (keyof Normalized)[], tMs: number): void {
    const scale = bandScale(this.settings.stability);
    // mode Langsung (smoothing kecil) mengizinkan laju perubahan lebih tinggi daripada mode Halus
    const rateMul = 1 + 3 * (1 - clamp(this.settings.smoothing, 0, 1));
    const boost = rateMul * (keys === FACE_KEYS && tMs < this.faceReacquireUntil ? REACQUIRE_BOOST : 1);
    const t = tMs / 1000;
    for (const k of keys) {
      const v = n[k];
      if (typeof v !== 'number') continue;
      const gated = this.stab.gate(k, v, scale);
      const smooth = this.filters.get(k)!.filter(gated, t);
      this.n[k] = this.stab.slew(k, this.n[k], smooth, t, boost);
    }
  }

  private afterChannels(tMs: number, hasFace: boolean): void {
    this.expression.update(hasFace ? this.lastBlend : null, tMs);
    this.mouth = classifyMouth(this.n.mouthOpen, this.n.smile, this.mouth);
    if (this.expression.value === 'senang' && this.mouth === 'tutup') this.mouth = 'senyum';
  }

  /**
   * Memajukan waktu tanpa deteksi baru: kanal yang hilang/berhenti turun ke netral dengan konstanta
   * waktu `lostRecovery`. Dipanggil dari loop render juga setelah tracking berhenti.
   */
  tick(tMs: number): PipelineState {
    const dt = this.lastTick === null ? 0 : Math.max(tMs - this.lastTick, 0) / 1000;
    this.lastTick = tMs;
    const faceLive = this.active && this.live(this.faceSeen, this.faceMiss, tMs);
    const bodyLive = this.active && this.live(this.bodySeen, this.bodyMiss, tMs);
    if (dt > 0) {
      const k = 1 - Math.exp(-dt / Math.max(this.settings.lostRecovery, 0.05));
      if (!faceLive) this.decay(FACE_KEYS, k, tMs);
      if (!bodyLive) this.decay(BODY_KEYS, k, tMs);
    }
    if (!faceLive) {
      this.expression.update(null, tMs);
      this.mouth = classifyMouth(this.n.mouthOpen, this.n.smile, this.mouth);
    }
    return this.state(tMs);
  }

  private decay(keys: (keyof Normalized)[], k: number, tMs: number): void {
    for (const key of keys) {
      const target = NEUTRAL[key];
      const next = this.n[key] + (target - this.n[key]) * k;
      this.n[key] = Math.abs(next - target) < SNAP ? target : next;
      this.filters.get(key)?.set(this.n[key], tMs / 1000); // filter melanjutkan dari nilai saat ini
      this.stab.reset(key);
    }
  }

  /**
   * Hidup = pernah terdeteksi, belum gagal terus-menerus lebih dari LOST_AFTER_MS, dan frame masih
   * datang (kamera macet > STALL_MS dianggap hilang). Frame yang melewati model tidak dihitung gagal.
   */
  private live(seen: number, miss: number | null, tMs: number): boolean {
    if (seen === -Infinity) return false;
    if (tMs - this.lastFrameT > STALL_MS) return false;
    return miss === null || tMs - miss <= LOST_AFTER_MS;
  }

  private statusOf(seen: number, miss: number | null, enabled: boolean, tMs: number): TrackStatus {
    if (!this.active || !enabled) return 'idle';
    if (seen === -Infinity) return 'searching';
    return this.live(seen, miss, tMs) ? 'tracking' : 'lost';
  }

  state(tMs: number): PipelineState {
    return {
      face: this.statusOf(this.faceSeen, this.faceMiss, this.settings.face, tMs),
      body: this.statusOf(this.bodySeen, this.bodyMiss, this.settings.body, tMs),
      n: { ...this.n },
      expression: this.expression.value,
      mouth: this.mouth,
      hipsEstimated: this.hipsEstimated,
      raw: this.raw,
    };
  }

  /** True bila semua kanal sudah kembali ke netral (aman membuang pose runtime). */
  isSettled(): boolean {
    return (Object.keys(NEUTRAL) as (keyof Normalized)[]).every((k) => Math.abs(this.n[k] - NEUTRAL[k]) < SNAP);
  }

  /** Mengembalikan semua kanal ke netral segera (mis. tombol Reset). */
  reset(): void {
    this.n = { ...NEUTRAL };
    for (const f of this.filters.values()) f.reset();
    this.expression.reset();
    this.expression.setMode(this.settings.expression.mode);
    this.mouth = 'tutup';
    this.raw = { face: null, body: null };
    this.faceSeen = -Infinity;
    this.bodySeen = -Infinity;
    this.faceMiss = null;
    this.bodyMiss = null;
    this.lastBlend = null;
    this.stab.reset();
    this.faceWasLive = false;
    this.faceReacquireUntil = -Infinity;
  }

  runtime(rig: RigState, layers: readonly LayerInfo[], tMs: number): RuntimePose {
    const s = this.state(tMs);
    return mapTracking({ n: s.n, expression: s.expression, mouth: s.mouth, rig, layers, settings: this.settings });
  }
}
