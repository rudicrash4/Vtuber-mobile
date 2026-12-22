// Pengaturan tracking (disimpan di IndexedDB store `meta`, kunci `tracking.settings`).

import type { Expression, MouthShape } from './types';
import { EXPRESSIONS, MOUTH_SHAPES, clamp } from './types';
import type { ExpressionMode } from './expression';

export const SETTINGS_KEY = 'tracking.settings';
export const SETTINGS_VERSION = 1;

export type TrackingMode = 'direct' | 'smooth';
export type ProfileId = 'performance' | 'balanced' | 'quality';

export interface ProfileDef {
  id: ProfileId;
  label: string;
  description: string;
  /** resolusi kamera yang diminta (ideal; perangkat dapat memberi yang lain) */
  width: number;
  height: number;
  /** sasaran FPS pemrosesan (sasaran, bukan jaminan) */
  targetFps: number;
  /** model pose dijalankan setiap N siklus (hemat CPU/GPU) */
  poseEvery: number;
}

export const PROFILES: Record<ProfileId, ProfileDef> = {
  performance: { id: 'performance', label: 'Performa', description: 'Resolusi rendah, utamakan FPS stabil. Cocok untuk HP kelas entry-level.', width: 320, height: 240, targetFps: 30, poseEvery: 3 },
  balanced: { id: 'balanced', label: 'Seimbang', description: 'Resolusi menengah, tracking dan penghalusan seimbang.', width: 640, height: 480, targetFps: 30, poseEvery: 2 },
  quality: { id: 'quality', label: 'Kualitas', description: 'Resolusi lebih tinggi; 30-60 FPS bila perangkat mampu.', width: 1280, height: 720, targetFps: 60, poseEvery: 1 },
};

export type PartKey = 'head' | 'neck' | 'chest' | 'abdomen' | 'waist' | 'eyes' | 'pupils' | 'brows' | 'mouth';
export const PART_KEYS: readonly PartKey[] = ['head', 'neck', 'chest', 'abdomen', 'waist', 'eyes', 'pupils', 'brows', 'mouth'];
export const PART_LABELS: Record<PartKey, string> = {
  head: 'Kepala',
  neck: 'Leher',
  chest: 'Dada',
  abdomen: 'Perut',
  waist: 'Pinggang',
  eyes: 'Kedipan mata',
  pupils: 'Pupil (arah pandang)',
  brows: 'Alis',
  mouth: 'Mulut',
};

/**
 * Pengaturan Head Rig dan Eye Rig (Fase 6.3). Semua sudut dalam derajat; nilai ternormalisasi -1..1 hasil
 * kalibrasi dipetakan ke sudut ini, jadi kepala tidak pernah berputar melebihi batas yang dipilih.
 */
export interface RigSettings {
  head: {
    /** Head Angle X (menoleh) maksimum */
    yawMax: number;
    /** Head Angle Y (menunduk/mendongak) maksimum */
    pitchMax: number;
    /** Head Angle Z (miring) maksimum, dibagi ke bone kepala dan leher */
    rollMax: number;
    /** kekuatan deformasi 2.5D (pergeseran paralaks dan penyempitan mata/mulut) 0..1 */
    deform: number;
    /** porsi pergeseran badan dari posisi kepala di frame 0..1 (0 = kepala hanya memutar) */
    move: number;
  };
  eyes: {
    /** kedipan mengikuti kamera (terpisah dari kedip otomatis di pengaturan animasi) */
    trackingBlink: boolean;
    /** mata dianggap menutup di bawah nilai ini (0..1 keterbukaan) */
    blinkClose: number;
    /** mata dianggap membuka kembali di atas nilai ini; harus lebih besar dari blinkClose (histeresis) */
    blinkOpen: number;
    /** porsi ruang gerak bebas pupil di dalam mata 0.2..1 */
    pupilRange: number;
    /** kecepatan tanggap pupil 0.1..1 (1 = cepat) */
    gazeResponse: number;
    /** gerakan mikro alami pupil 0..1 (0 = mati) */
    gazeMicro: number;
    pupil: {
      /** kedua pupil memakai ukuran yang sama */
      sync: boolean;
      /** ukuran manual -1..1 (0 = ukuran asli); ditambahkan pada ukuran dari ekspresi */
      size: number;
      /** ukuran pupil kanan (layar) bila sync = false */
      sizeR: number;
      /** skala minimum/maksimum terhadap ukuran asli sprite */
      min: number;
      max: number;
    };
  };
  brows: {
    /** porsi gerak alis 0.2..1 */
    range: number;
    /** alis kiri dan kanan layar bergerak mandiri (tracking selisih alis) */
    independent: boolean;
  };
}

export function defaultRigSettings(): RigSettings {
  return {
    head: { yawMax: 14, pitchMax: 8, rollMax: 12, deform: 0.6, move: 0.2 },
    eyes: { trackingBlink: true, blinkClose: 0.35, blinkOpen: 0.6, pupilRange: 0.6, gazeResponse: 0.6, gazeMicro: 0.35, pupil: { sync: true, size: 0, sizeR: 0, min: 0.7, max: 1.35 } },
    brows: { range: 0.8, independent: true },
  };
}

export interface TrackingSettings {
  version: number;
  mode: TrackingMode;
  profile: ProfileId;
  /** 0..1 (0 = langsung, 1 = sangat halus) */
  smoothing: number;
  /** pengali 0..2 */
  sensitivity: { global: number; head: number; eyes: number; mouth: number; body: number };
  /** 0..1: kekuatan penstabil (zona mati + pita tahan). 0 = mati, 0,5 = bawaan, 1 = kuat (avatar sangat diam) */
  stability: number;
  /** Head Rig dan Eye Rig */
  rig: RigSettings;
  /** 0.2..1: porsi batas rotasi bone yang boleh dipakai tracking */
  range: number;
  /** detik untuk kembali ke netral saat tracking hilang/berhenti */
  lostRecovery: number;
  /** tampilan seperti cermin */
  mirror: boolean;
  /** arah pandang pupil: `invert` membalik kiri/kanan; `headComp` 0..1 mengimbangi putaran kepala (mata berputar balik saat kepala menoleh sambil menatap layar) */
  gaze: { invert: boolean; headComp: number };
  face: boolean;
  body: boolean;
  parts: Record<PartKey, boolean>;
  expression: { mode: ExpressionMode; threshold: number };
  /** pemetaan manual bentuk mulut -> id layer (bila kosong dicari otomatis dari nama bagian) */
  mouthMap: Partial<Record<MouthShape, string>>;
  deviceId: string | null;
}

export function defaultSettings(): TrackingSettings {
  return {
    version: SETTINGS_VERSION,
    mode: 'smooth',
    profile: 'balanced',
    smoothing: 0.65,
    stability: 0.5,
    rig: defaultRigSettings(),
    sensitivity: { global: 1, head: 1, eyes: 1, mouth: 1, body: 1 },
    range: 0.8,
    lostRecovery: 0.8,
    mirror: true,
    gaze: { invert: false, headComp: 0.5 },
    face: true,
    body: true,
    parts: { head: true, neck: true, chest: true, abdomen: true, waist: true, eyes: true, pupils: true, brows: true, mouth: true },
    expression: { mode: 'auto', threshold: 0.5 },
    mouthMap: {},
    deviceId: null,
  };
}

export const MODE_SMOOTHING: Record<TrackingMode, number> = { direct: 0.1, smooth: 0.6 };

export function sanitizeSettings(raw: unknown): TrackingSettings {
  const d = defaultSettings();
  if (!raw || typeof raw !== 'object') return d;
  const r = raw as Record<string, unknown>;
  if (r.version !== SETTINGS_VERSION) return d;
  const num = (v: unknown, lo: number, hi: number, def: number) => (typeof v === 'number' && Number.isFinite(v) ? clamp(v, lo, hi) : def);
  const bool = (v: unknown, def: boolean) => (typeof v === 'boolean' ? v : def);
  const out = d;
  out.mode = r.mode === 'direct' ? 'direct' : 'smooth';
  out.profile = r.profile === 'performance' || r.profile === 'quality' ? r.profile : 'balanced';
  out.smoothing = num(r.smoothing, 0, 1, d.smoothing);
  const s = (r.sensitivity ?? {}) as Record<string, unknown>;
  for (const k of Object.keys(out.sensitivity) as (keyof TrackingSettings['sensitivity'])[]) out.sensitivity[k] = num(s[k], 0, 2, 1);
  out.stability = num(r.stability, 0, 1, d.stability);
  out.rig = sanitizeRig(r.rig);
  out.range = num(r.range, 0.2, 1, d.range);
  out.lostRecovery = num(r.lostRecovery, 0.1, 3, d.lostRecovery);
  out.mirror = bool(r.mirror, true);
  const gz = (r.gaze ?? {}) as Record<string, unknown>;
  out.gaze = { invert: bool(gz.invert, false), headComp: num(gz.headComp, 0, 1, 0.5) };
  out.face = bool(r.face, true);
  out.body = bool(r.body, true);
  const p = (r.parts ?? {}) as Record<string, unknown>;
  for (const k of PART_KEYS) out.parts[k] = bool(p[k], true);
  const e = (r.expression ?? {}) as Record<string, unknown>;
  out.expression.mode = typeof e.mode === 'string' && (e.mode === 'auto' || (EXPRESSIONS as readonly string[]).includes(e.mode)) ? (e.mode as ExpressionMode) : 'auto';
  out.expression.threshold = num(e.threshold, 0.3, 0.8, 0.5);
  const mm = (r.mouthMap ?? {}) as Record<string, unknown>;
  for (const k of MOUTH_SHAPES) if (typeof mm[k] === 'string' && mm[k]) out.mouthMap[k] = mm[k] as string;
  out.deviceId = typeof r.deviceId === 'string' && r.deviceId ? r.deviceId : null;
  return out;
}

export function sanitizeRig(raw: unknown): RigSettings {
  const d = defaultRigSettings();
  const o = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});
  const num = (v: unknown, lo: number, hi: number, def: number) => (typeof v === 'number' && Number.isFinite(v) ? clamp(v, lo, hi) : def);
  const r = o(raw);
  const hd = o(r.head);
  const ey = o(r.eyes);
  const pu = o(ey.pupil);
  const br = o(r.brows);
  const close = num(ey.blinkClose, 0.1, 0.7, d.eyes.blinkClose);
  const open = Math.max(num(ey.blinkOpen, 0.2, 0.95, d.eyes.blinkOpen), close + 0.1);
  const min = num(pu.min, 0.3, 1, d.eyes.pupil.min);
  return {
    head: {
      yawMax: num(hd.yawMax, 2, 30, d.head.yawMax),
      pitchMax: num(hd.pitchMax, 2, 20, d.head.pitchMax),
      rollMax: num(hd.rollMax, 2, 30, d.head.rollMax),
      deform: num(hd.deform, 0, 1, d.head.deform),
      move: num(hd.move, 0, 1, d.head.move),
    },
    eyes: {
      trackingBlink: typeof ey.trackingBlink === 'boolean' ? ey.trackingBlink : d.eyes.trackingBlink,
      blinkClose: close,
      blinkOpen: Math.min(open, 0.95),
      pupilRange: num(ey.pupilRange, 0.2, 1, d.eyes.pupilRange),
      gazeResponse: num(ey.gazeResponse, 0.1, 1, d.eyes.gazeResponse),
      gazeMicro: num(ey.gazeMicro, 0, 1, d.eyes.gazeMicro),
      pupil: {
        sync: typeof pu.sync === 'boolean' ? pu.sync : d.eyes.pupil.sync,
        size: num(pu.size, -1, 1, 0),
        sizeR: num(pu.sizeR, -1, 1, 0),
        min,
        max: Math.max(num(pu.max, 1, 2, d.eyes.pupil.max), 1),
      },
    },
    brows: { range: num(br.range, 0.2, 1, d.brows.range), independent: typeof br.independent === 'boolean' ? br.independent : d.brows.independent },
  };
}

export type { Expression };
