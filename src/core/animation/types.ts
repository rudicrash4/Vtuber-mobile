// Tipe dasar Fase 5 (Animasi & Physics). Semua murni (tanpa DOM) agar mudah diuji.

import type { Expression, MouthShape } from '../tracking/types';

/** Kanal gerak yang dapat digerakkan animasi. Nilai = selisih dari netral (mata: 0 = terbuka, -1 = tertutup). */
export const ANIM_CHANNELS = [
  'roll',
  'yaw',
  'pitch',
  'headX',
  'headY',
  'gazeX',
  'gazeY',
  'brow',
  'mouthOpen',
  'smile',
  'eyeOpen',
  'eyeSquint',
  'eyeSmile',
  'eyeAngle',
  'pupilSize',
  'browAngle',
  'bodyX',
  'bodyY',
  'lean',
  'shoulderRoll',
  'hipRoll',
] as const;
export type AnimChannel = (typeof ANIM_CHANNELS)[number];
export type AnimValues = Partial<Record<AnimChannel, number>>;

export const CHANNEL_LABELS: Record<AnimChannel, string> = {
  roll: 'Miring kepala',
  yaw: 'Menoleh',
  pitch: 'Angguk',
  headX: 'Geser kepala (kiri-kanan)',
  headY: 'Geser kepala (atas-bawah)',
  gazeX: 'Pandangan (kiri-kanan)',
  gazeY: 'Pandangan (atas-bawah)',
  brow: 'Alis',
  mouthOpen: 'Buka mulut',
  smile: 'Senyum',
  eyeOpen: 'Kedip',
  eyeSquint: 'Sipit mata',
  eyeSmile: 'Mata tersenyum',
  eyeAngle: 'Sudut mata',
  pupilSize: 'Ukuran pupil',
  browAngle: 'Sudut alis',
  bodyX: 'Geser badan (kiri-kanan)',
  bodyY: 'Naik-turun badan',
  lean: 'Condong badan',
  shoulderRoll: 'Miring bahu',
  hipRoll: 'Miring pinggul',
};

/** Kelompok tracking yang menguasai kanal: dipakai agar animasi "mengisi" bagian yang tidak dilacak. */
export const CHANNEL_GROUP: Record<AnimChannel, 'face' | 'body'> = {
  roll: 'face',
  yaw: 'face',
  pitch: 'face',
  headX: 'face',
  headY: 'face',
  gazeX: 'face',
  gazeY: 'face',
  brow: 'face',
  mouthOpen: 'face',
  smile: 'face',
  eyeOpen: 'face',
  eyeSquint: 'face',
  eyeSmile: 'face',
  eyeAngle: 'face',
  pupilSize: 'face',
  browAngle: 'face',
  bodyX: 'body',
  bodyY: 'body',
  lean: 'body',
  shoulderRoll: 'body',
  hipRoll: 'body',
};

export type WaveShape = 'sine' | 'bump' | 'noise' | 'hold';
/**
 * add  = selalu ditambahkan ke gerakan lain (mis. napas tetap jalan saat tracking).
 * fill = hanya mengisi saat kanal itu TIDAK sedang dilacak (tracking berprioritas lebih tinggi).
 */
export type BlendMode = 'add' | 'fill';

export interface Wave {
  channel: AnimChannel;
  shape: WaveShape;
  /** amplitudo (satuan kanal ternormalisasi) */
  amp: number;
  /** periode siklus (detik) untuk sine/noise */
  period: number;
  /** fase 0..1 */
  phase: number;
  mode: BlendMode;
}

export interface Clip {
  id: string;
  name: string;
  builtin: boolean;
  /** durasi satu siklus (detik) */
  duration: number;
  loop: boolean;
  fadeIn: number;
  fadeOut: number;
  /** 0..1.5 */
  intensity: number;
  waves: Wave[];
  expression?: Expression;
  mouth?: MouthShape;
}

export type InstanceState = 'in' | 'play' | 'out';
export interface InstanceStatus {
  id: string;
  state: InstanceState;
  /** bobot 0..1 (sudah termasuk fade) */
  weight: number;
  /** waktu berjalan (detik) */
  t: number;
  loop: boolean;
}

export interface AnimFrame {
  add: AnimValues;
  fill: AnimValues;
  /** ekspresi usulan preset (bobot 0..1) */
  expression: { value: Expression; weight: number } | null;
  mouth: MouthShape | null;
}

export type AnimProfileId = 'performance' | 'balanced' | 'quality';

export const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
export const smoothstep = (x: number) => {
  const t = clamp(x, 0, 1);
  return t * t * (3 - 2 * t);
};
