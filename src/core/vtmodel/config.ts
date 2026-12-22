// Konfigurasi karakter yang ikut dalam paket .vtmodel versi 2: Face/Eye/Pupil/Eyebrow/Head Rig, pemetaan Mouth
// Multi-Texture, pengaturan ekspresi, Hair Physics, dan lip sync mikrofon. Murni (tanpa DOM/penyimpanan).
// Dibaca selalu lewat sanitizer yang sama dengan penyimpanan aplikasi, sehingga nilai liar tidak pernah lolos.
// TIDAK memuat data perangkat/pribadi: kalibrasi, kamera, profil performa, dan status mikrofon.

import { SETTINGS_VERSION as ANIM_VERSION, defaultSettings as defaultAnim, sanitizeSettings as sanitizeAnim, type AnimSettings } from '../animation/settings';
import { defaultLipSync, sanitizeLipSync, type LipSyncSettings } from '../audio/lipSync';
import { SETTINGS_VERSION as TRACK_VERSION, defaultSettings as defaultTrack, sanitizeSettings as sanitizeTrack, type TrackingSettings } from '../tracking/settings';

export interface ModelConfig {
  tracking: Pick<TrackingSettings, 'rig' | 'mouthMap' | 'gaze' | 'sensitivity' | 'stability' | 'parts' | 'expression'>;
  animation: Pick<AnimSettings, 'blink' | 'expression' | 'mouth' | 'physics'>;
  lipSync: LipSyncSettings;
}

/** Mengambil bagian yang relevan dari pengaturan aplikasi saat ini. */
export function extractConfig(t: TrackingSettings, a: AnimSettings, lip: LipSyncSettings): ModelConfig {
  return clone({
    tracking: { rig: t.rig, mouthMap: t.mouthMap, gaze: t.gaze, sensitivity: t.sensitivity, stability: t.stability, parts: t.parts, expression: t.expression },
    animation: { blink: a.blink, expression: a.expression, mouth: a.mouth, physics: a.physics },
    lipSync: lip,
  });
}

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/**
 * Membersihkan konfigurasi dari paket. Referensi ke layer/bone yang tidak ada dalam paket dibuang (mis. pemetaan
 * mulut atau bone physics yang hilang), agar model hasil impor tidak menunjuk ke id yang tidak valid.
 */
export function sanitizeModelConfig(raw: unknown, layerIds: ReadonlySet<string>, boneIds: ReadonlySet<string>): ModelConfig {
  const r = obj(raw);
  const t = sanitizeTrack({ ...obj(r.tracking), version: TRACK_VERSION });
  const a = sanitizeAnim({ ...obj(r.animation), version: ANIM_VERSION });
  const mouthMap: ModelConfig['tracking']['mouthMap'] = {};
  for (const [k, v] of Object.entries(t.mouthMap)) if (typeof v === 'string' && layerIds.has(v)) mouthMap[k as keyof typeof mouthMap] = v;
  const bones: Record<string, boolean> = {};
  for (const [k, v] of Object.entries(a.physics.bones)) if (boneIds.has(k)) bones[k] = v;
  return {
    tracking: { rig: t.rig, mouthMap, gaze: t.gaze, sensitivity: t.sensitivity, stability: t.stability, parts: t.parts, expression: t.expression },
    animation: { blink: a.blink, expression: a.expression, mouth: a.mouth, physics: { ...a.physics, bones } },
    lipSync: sanitizeLipSync(r.lipSync),
  };
}

/** Menerapkan konfigurasi ke pengaturan yang ada (sisanya, mis. kamera dan profil, dipertahankan). */
export function applyConfig(cfg: ModelConfig, t: TrackingSettings, a: AnimSettings): { tracking: TrackingSettings; animation: AnimSettings; lipSync: LipSyncSettings } {
  const c = clone(cfg);
  return {
    tracking: sanitizeTrack({ ...t, ...c.tracking, version: TRACK_VERSION }),
    animation: sanitizeAnim({ ...a, version: ANIM_VERSION, blink: c.animation.blink, expression: c.animation.expression, mouth: c.animation.mouth, physics: c.animation.physics }),
    lipSync: sanitizeLipSync(c.lipSync),
  };
}

export const emptyConfig = (): ModelConfig => extractConfig(defaultTrack(), defaultAnim(), defaultLipSync());
