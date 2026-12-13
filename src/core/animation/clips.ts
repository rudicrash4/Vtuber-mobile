// Preset animasi prosedural. Tidak ada keyframe: setiap Wave adalah fungsi waktu sederhana.

import { EXPRESSIONS, MOUTH_SHAPES } from '../tracking/types';
import { ANIM_CHANNELS, clamp, type AnimChannel, type BlendMode, type Clip, type Wave, type WaveShape } from './types';

const TAU = Math.PI * 2;

/** Nilai gelombang pada waktu t (detik) dalam satu siklus berdurasi `duration`. Tanpa amplitudo. */
export function waveValue(w: Pick<Wave, 'shape' | 'period' | 'phase' | 'channel'>, t: number, duration: number): number {
  switch (w.shape) {
    case 'sine':
      return Math.sin(TAU * (t / Math.max(w.period, 0.05) + w.phase));
    case 'bump': {
      // naik lalu turun sekali selama satu siklus (mis. gestur singkat)
      const u = clamp(t / Math.max(duration, 0.05), 0, 1);
      return Math.sin(Math.PI * u);
    }
    case 'noise': {
      // jumlah sinus tak-sepadan: terlihat acak tetapi deterministik (mudah diuji)
      const p = Math.max(w.period, 0.05);
      const s = ANIM_CHANNELS.indexOf(w.channel) * 1.7 + w.phase * TAU;
      return (Math.sin(TAU * (t / p) + s) + 0.55 * Math.sin(TAU * (t / (p * 0.43)) + s * 1.9) + 0.3 * Math.sin(TAU * (t / (p * 0.19)) + s * 0.6)) / 1.85;
    }
    case 'hold':
      return 1;
  }
}

const wave = (channel: AnimChannel, shape: WaveShape, amp: number, period: number, mode: BlendMode, phase = 0): Wave => ({ channel, shape, amp, period, phase, mode });

/** Idle: gerakan kecil alami. Hanya mengisi kanal yang tidak dilacak. */
export const IDLE_CLIP: Clip = {
  id: 'idle',
  name: 'Idle',
  builtin: true,
  duration: 60,
  loop: true,
  fadeIn: 1,
  fadeOut: 1,
  intensity: 1,
  waves: [
    wave('roll', 'noise', 0.14, 7.3, 'fill'),
    wave('headX', 'noise', 0.1, 9.1, 'fill', 0.2),
    wave('headY', 'noise', 0.06, 6.4, 'fill', 0.5),
    wave('pitch', 'noise', 0.08, 8.2, 'fill', 0.7),
    wave('yaw', 'noise', 0.1, 10.5, 'fill', 0.35),
    wave('gazeX', 'noise', 0.18, 3.7, 'fill', 0.1),
    wave('gazeY', 'noise', 0.1, 4.9, 'fill', 0.8),
    wave('lean', 'noise', 0.05, 11.3, 'fill', 0.15),
    wave('shoulderRoll', 'noise', 0.05, 12.7, 'fill', 0.6),
  ],
};

/** Napas: dada/perut naik-turun halus; tetap berjalan bersama tracking (mode add). */
export function breathingClip(period = 4): Clip {
  return {
    id: 'napas',
    name: 'Napas',
    builtin: true,
    duration: period,
    loop: true,
    fadeIn: 1,
    fadeOut: 1,
    intensity: 1,
    waves: [wave('bodyY', 'sine', 0.22, period, 'add'), wave('lean', 'sine', 0.035, period, 'add', 0.25)],
  };
}

export const ONESHOT_PRESETS: Clip[] = [
  {
    id: 'senang',
    name: 'Senang',
    builtin: true,
    duration: 2.6,
    loop: false,
    fadeIn: 0.25,
    fadeOut: 0.45,
    intensity: 1,
    expression: 'senang',
    mouth: 'senyum',
    waves: [wave('roll', 'sine', 0.2, 0.9, 'add'), wave('headY', 'sine', -0.12, 0.45, 'add'), wave('brow', 'hold', 0.2, 1, 'add')],
  },
  {
    id: 'terkejut',
    name: 'Terkejut',
    builtin: true,
    duration: 1.8,
    loop: false,
    fadeIn: 0.08,
    fadeOut: 0.5,
    intensity: 1,
    expression: 'terkejut',
    mouth: 'sedang',
    waves: [wave('pitch', 'bump', -0.35, 1, 'add'), wave('lean', 'bump', -0.25, 1, 'add'), wave('headY', 'bump', -0.15, 1, 'add'), wave('brow', 'hold', 0.6, 1, 'add')],
  },
  {
    id: 'sedih',
    name: 'Sedih',
    builtin: true,
    duration: 3.6,
    loop: false,
    fadeIn: 0.7,
    fadeOut: 0.9,
    intensity: 1,
    expression: 'sedih',
    mouth: 'kecil',
    waves: [wave('pitch', 'hold', 0.3, 1, 'add'), wave('headY', 'hold', 0.14, 1, 'add'), wave('lean', 'hold', 0.18, 1, 'add'), wave('roll', 'sine', 0.05, 3.2, 'add'), wave('brow', 'hold', -0.4, 1, 'add')],
  },
];

export const BUILTIN_IDS = ['idle', 'napas', ...ONESHOT_PRESETS.map((c) => c.id)] as const;

export function builtinClip(id: string, breathPeriod = 4): Clip | undefined {
  if (id === 'idle') return IDLE_CLIP;
  if (id === 'napas') return breathingClip(breathPeriod);
  return ONESHOT_PRESETS.find((c) => c.id === id);
}

// ---------- preset kustom ----------

export const MAX_CUSTOM = 30;
export const MAX_WAVES = 8;

const num = (v: unknown, lo: number, hi: number, d: number) => (typeof v === 'number' && Number.isFinite(v) ? clamp(v, lo, hi) : d);
const SHAPES: WaveShape[] = ['sine', 'bump', 'noise', 'hold'];

export function sanitizeWave(raw: unknown): Wave | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const channel = (ANIM_CHANNELS as readonly string[]).includes(r.channel as string) ? (r.channel as AnimChannel) : null;
  if (!channel) return null;
  return {
    channel,
    shape: SHAPES.includes(r.shape as WaveShape) ? (r.shape as WaveShape) : 'sine',
    amp: num(r.amp, -1.5, 1.5, 0.2),
    period: num(r.period, 0.2, 30, 2),
    phase: num(r.phase, 0, 1, 0),
    mode: r.mode === 'fill' ? 'fill' : 'add',
  };
}

export function sanitizeClip(raw: unknown): Clip | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== 'string' || !r.id || r.id.length > 60) return null;
  if ((BUILTIN_IDS as readonly string[]).includes(r.id)) return null; // id bawaan tidak boleh ditimpa
  const name = typeof r.name === 'string' && r.name.trim() ? r.name.trim().slice(0, 40) : 'Preset kustom';
  const waves = (Array.isArray(r.waves) ? r.waves : []).map(sanitizeWave).filter((w): w is Wave => !!w).slice(0, MAX_WAVES);
  const clip: Clip = {
    id: r.id,
    name,
    builtin: false,
    duration: num(r.duration, 0.3, 120, 3),
    loop: r.loop === true,
    fadeIn: num(r.fadeIn, 0, 5, 0.3),
    fadeOut: num(r.fadeOut, 0, 5, 0.4),
    intensity: num(r.intensity, 0, 1.5, 1),
    waves,
  };
  if ((EXPRESSIONS as readonly string[]).includes(r.expression as string)) clip.expression = r.expression as Clip['expression'];
  if ((MOUTH_SHAPES as readonly string[]).includes(r.mouth as string)) clip.mouth = r.mouth as Clip['mouth'];
  return clip;
}

export function sanitizeClips(raw: unknown): Clip[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: Clip[] = [];
  for (const c of raw) {
    const s = sanitizeClip(c);
    if (s && !seen.has(s.id)) {
      seen.add(s.id);
      out.push(s);
    }
    if (out.length >= MAX_CUSTOM) break;
  }
  return out;
}

export function newCustomClip(id: string, name = 'Preset kustom'): Clip {
  return { id, name, builtin: false, duration: 3, loop: false, fadeIn: 0.3, fadeOut: 0.4, intensity: 1, waves: [{ channel: 'roll', shape: 'sine', amp: 0.2, period: 1.2, phase: 0, mode: 'add' }] };
}
