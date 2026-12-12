// Data sintetis untuk tes dan uji browser: membangun landmark wajah/pose dengan geometri yang diketahui.
// (Bukan hasil deteksi nyata.)

import type { DetectionFrame, Landmark } from './types';

export interface FaceSpec {
  /** pusat wajah pada gambar (0..1) */
  cx?: number;
  cy?: number;
  /** sudut garis mata pada gambar (rad), positif = searah jarum jam pada gambar */
  rollImg?: number;
  /** -1..1 pergeseran hidung terhadap tengah kontur (positif = hidung ke kanan gambar) */
  noseT?: number;
  /** posisi hidung di antara garis mata (0) dan dagu (1) */
  pitch?: number;
  aspect?: number;
}

const zero = (): Landmark => ({ x: 0.5, y: 0.5, z: 0 });

export function makeFaceLandmarks(spec: FaceSpec = {}): Landmark[] {
  const { cx = 0.5, cy = 0.45, rollImg = 0, noseT = 0, pitch = 0.55, aspect = 1 } = spec;
  const lm = Array.from({ length: 478 }, zero);
  const half = 0.1;
  const dx = (half * Math.cos(rollImg)) / aspect;
  const dy = half * Math.sin(rollImg);
  // 33 = mata kanan subjek (kiri gambar), 263 = mata kiri subjek (kanan gambar)
  lm[33] = { x: cx - dx, y: cy - dy, z: 0 };
  lm[263] = { x: cx + dx, y: cy + dy, z: 0 };
  const faceHalf = 0.2 / aspect;
  lm[234] = { x: cx - faceHalf, y: cy, z: 0 };
  lm[454] = { x: cx + faceHalf, y: cy, z: 0 };
  const span = 0.25;
  lm[152] = { x: cx, y: cy + span, z: 0 };
  lm[10] = { x: cx, y: cy - 0.2, z: 0 };
  lm[1] = { x: cx + noseT * faceHalf, y: cy + pitch * span, z: 0 };
  return lm;
}

export interface PoseSpec {
  cx?: number;
  shoulderY?: number;
  /** sudut garis bahu pada gambar (rad) */
  rollImg?: number;
  /** pergeseran X pinggul relatif bahu (gambar) untuk condong; null = pinggul tidak terlihat */
  hipOffsetX?: number | null;
  /** selisih z (bahu kanan - kiri subjek) */
  dz?: number;
  aspect?: number;
}

export function makePoseLandmarks(spec: PoseSpec = {}): Landmark[] {
  const { cx = 0.5, shoulderY = 0.55, rollImg = 0, hipOffsetX = 0, dz = 0, aspect = 1 } = spec;
  const lm = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, z: 0, visibility: 0 }) as Landmark);
  const half = 0.15;
  const dx = (half * Math.cos(rollImg)) / aspect;
  const dy = half * Math.sin(rollImg);
  // 11 = bahu kiri subjek (kanan gambar), 12 = bahu kanan subjek (kiri gambar)
  lm[11] = { x: cx + dx, y: shoulderY + dy, z: -dz / 2, visibility: 0.99 };
  lm[12] = { x: cx - dx, y: shoulderY - dy, z: dz / 2, visibility: 0.99 };
  if (hipOffsetX !== null) {
    const hy = shoulderY + 0.4;
    lm[23] = { x: cx - hipOffsetX + 0.08, y: hy, z: 0, visibility: 0.95 };
    lm[24] = { x: cx - hipOffsetX - 0.08, y: hy, z: 0, visibility: 0.95 };
  }
  return lm;
}

export function frame(opts: { face?: FaceSpec & { blend?: Record<string, number> } | null; pose?: PoseSpec | null; faceRan?: boolean; poseRan?: boolean; aspect?: number }): DetectionFrame {
  const aspect = opts.aspect ?? 1;
  const f = opts.face;
  const p = opts.pose;
  return {
    aspect,
    faceRan: opts.faceRan ?? true,
    poseRan: opts.poseRan ?? p !== undefined,
    face: f ? { landmarks: makeFaceLandmarks({ ...f, aspect }), blendshapes: { ...(f.blend ?? {}) } } : null,
    pose: p ? { landmarks: makePoseLandmarks({ ...p, aspect }) } : null,
  };
}
