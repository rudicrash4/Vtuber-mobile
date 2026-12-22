// Pengaturan animasi/physics (IndexedDB store `meta`): per proyek `animation.settings.<projectId>`,
// preset kustom pengguna global `animation.presets`. Data runtime TIDAK disimpan.

import { EXPRESSIONS, MOUTH_SHAPES, type Expression, type MouthShape } from '../tracking/types';
import type { BoneRole } from '../rig';
import { DEFAULT_GROUP_SCALE, HAIR_GROUPS, type GroupScale } from './physics';
import { clamp, type AnimProfileId } from './types';

export const SETTINGS_VERSION = 1;
export const settingsKey = (projectId: string) => `animation.settings.${projectId}`;
export const PRESETS_KEY = 'animation.presets';

export interface AnimProfileDef {
  id: AnimProfileId;
  label: string;
  description: string;
  /** sasaran FPS render (sasaran, bukan jaminan) */
  targetFps: number;
  /** langkah simulasi physics (detik) */
  physicsStep: number;
  /** batas langkah simulasi per frame (mencegah beban CPU berlebih) */
  maxSubsteps: number;
  /** peran bone yang disimulasikan; peran lain (mis. aksesori) dimatikan pada profil ringan */
  physicsRoles: readonly BoneRole[];
  /** batas atas intensitas idle (profil ringan menjaga gerakan kecil) */
  idleCap: number;
}

export const ANIM_PROFILES: Record<AnimProfileId, AnimProfileDef> = {
  performance: { id: 'performance', label: 'Performa', description: 'Render 30 FPS, physics minimal (hanya rambut, langkah 30 Hz), idle ringan.', targetFps: 30, physicsStep: 1 / 30, maxSubsteps: 2, physicsRoles: ['hair'], idleCap: 0.5 },
  balanced: { id: 'balanced', label: 'Seimbang', description: 'Render 30 FPS, physics ringan untuk rambut dan aksesori.', targetFps: 30, physicsStep: 1 / 60, maxSubsteps: 4, physicsRoles: ['hair', 'accessory', 'custom'], idleCap: 1 },
  quality: { id: 'quality', label: 'Kualitas', description: 'Render 30-60 FPS bila perangkat mampu, physics dan transisi lebih halus.', targetFps: 60, physicsStep: 1 / 60, maxSubsteps: 6, physicsRoles: ['hair', 'accessory', 'custom'], idleCap: 1 },
};

export interface ClipPrefs {
  intensity: number;
  duration: number;
  loop: boolean;
}

export interface AnimSettings {
  version: number;
  profile: AnimProfileId;
  /** pengali global intensitas animasi 0..1.5 */
  master: number;
  /** interpolasi hasil tracking di antara pembaruan (tracking lambat tetap terlihat mulus) */
  interpolate: boolean;
  idle: { enabled: boolean; intensity: number };
  breathing: { enabled: boolean; intensity: number; period: number };
  blink: { enabled: boolean; intervalMin: number; intervalMax: number; duration: number; speed: number };
  expression: { manual: Expression | 'auto'; intensity: number; transition: number };
  mouth: { manual: MouthShape | 'auto' };
  physics: {
    enabled: boolean;
    intensity: number;
    stiffness: number;
    damping: number;
    gravity: number;
    inertia: number;
    /** id bone -> aktif/tidak; bone tanpa entri memakai bawaan peran (rambut/aksesori aktif) */
    bones: Record<string, boolean>;
    /** kekuatan per kelompok rambut 0..2 (depan/samping/belakang/lain) */
    groups: GroupScale;
  };
  /** pilihan terakhir pengguna untuk preset sekali-putar (id preset -> pengaturan) */
  clips: Record<string, ClipPrefs>;
}

export function defaultSettings(): AnimSettings {
  return {
    version: SETTINGS_VERSION,
    profile: 'balanced',
    master: 1,
    interpolate: true,
    idle: { enabled: true, intensity: 0.6 },
    breathing: { enabled: true, intensity: 0.7, period: 4 },
    blink: { enabled: true, intervalMin: 2.5, intervalMax: 6, duration: 0.16, speed: 1 },
    expression: { manual: 'auto', intensity: 1, transition: 0.25 },
    mouth: { manual: 'auto' },
    physics: { enabled: true, intensity: 1, stiffness: 0.5, damping: 0.45, gravity: 0.3, inertia: 0.8, bones: {}, groups: { ...DEFAULT_GROUP_SCALE } },
    clips: {},
  };
}

const num = (v: unknown, lo: number, hi: number, d: number) => (typeof v === 'number' && Number.isFinite(v) ? clamp(v, lo, hi) : d);
const bool = (v: unknown, d: boolean) => (typeof v === 'boolean' ? v : d);
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});

export function sanitizeSettings(raw: unknown): AnimSettings {
  const d = defaultSettings();
  const r = obj(raw);
  const idle = obj(r.idle);
  const br = obj(r.breathing);
  const bl = obj(r.blink);
  const ex = obj(r.expression);
  const mo = obj(r.mouth);
  const ph = obj(r.physics);
  const out: AnimSettings = {
    version: SETTINGS_VERSION,
    profile: r.profile === 'performance' || r.profile === 'quality' || r.profile === 'balanced' ? r.profile : d.profile,
    master: num(r.master, 0, 1.5, d.master),
    interpolate: bool(r.interpolate, d.interpolate),
    idle: { enabled: bool(idle.enabled, d.idle.enabled), intensity: num(idle.intensity, 0, 1, d.idle.intensity) },
    breathing: { enabled: bool(br.enabled, d.breathing.enabled), intensity: num(br.intensity, 0, 1.5, d.breathing.intensity), period: num(br.period, 2, 10, d.breathing.period) },
    blink: { enabled: bool(bl.enabled, d.blink.enabled), intervalMin: num(bl.intervalMin, 1, 10, d.blink.intervalMin), intervalMax: num(bl.intervalMax, 1.5, 15, d.blink.intervalMax), duration: num(bl.duration, 0.08, 0.5, d.blink.duration), speed: num(bl.speed, 0.5, 2, d.blink.speed) },
    expression: {
      manual: (EXPRESSIONS as readonly string[]).includes(ex.manual as string) ? (ex.manual as Expression) : 'auto',
      intensity: num(ex.intensity, 0, 1, d.expression.intensity),
      transition: num(ex.transition, 0.05, 1.5, d.expression.transition),
    },
    mouth: { manual: (MOUTH_SHAPES as readonly string[]).includes(mo.manual as string) ? (mo.manual as MouthShape) : 'auto' },
    physics: {
      enabled: bool(ph.enabled, d.physics.enabled),
      intensity: num(ph.intensity, 0, 1.5, d.physics.intensity),
      stiffness: num(ph.stiffness, 0, 1, d.physics.stiffness),
      damping: num(ph.damping, 0, 1, d.physics.damping),
      gravity: num(ph.gravity, 0, 1, d.physics.gravity),
      inertia: num(ph.inertia, 0, 2, d.physics.inertia),
      bones: {},
      groups: { ...DEFAULT_GROUP_SCALE },
    },
    clips: {},
  };
  if (out.blink.intervalMax < out.blink.intervalMin) out.blink.intervalMax = out.blink.intervalMin + 0.5;
  const gr = obj(ph.groups);
  for (const g of HAIR_GROUPS) out.physics.groups[g] = num(gr[g], 0, 2, 1);
  const bones = obj(ph.bones);
  for (const [k, v] of Object.entries(bones).slice(0, 300)) if (typeof v === 'boolean' && k.length <= 80) out.physics.bones[k] = v;
  const clips = obj(r.clips);
  for (const [k, v] of Object.entries(clips).slice(0, 60)) {
    const c = obj(v);
    if (k.length <= 60) out.clips[k] = { intensity: num(c.intensity, 0, 1.5, 1), duration: num(c.duration, 0.3, 120, 3), loop: bool(c.loop, false) };
  }
  return out;
}
