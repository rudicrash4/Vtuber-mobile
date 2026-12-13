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

export interface TrackingSettings {
  version: number;
  mode: TrackingMode;
  profile: ProfileId;
  /** 0..1 (0 = langsung, 1 = sangat halus) */
  smoothing: number;
  /** pengali 0..2 */
  sensitivity: { global: number; head: number; eyes: number; mouth: number; body: number };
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
    smoothing: 0.55,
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

export type { Expression };
