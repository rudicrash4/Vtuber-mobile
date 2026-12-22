// Ekstraksi besaran dari landmark wajah/badan dan blendshape. Fungsi murni (mudah diuji).
//
// Konvensi: positif X = ke kanan LAYAR. Dengan `mirror` (default, seperti cermin) gerakan pengguna
// ke kanannya diperlihatkan ke kanan layar. Kalibrasi (Lihat kiri/kanan, dst.) memeriksa dan, bila
// perlu, membalik tanda tiap besaran, jadi arah tidak bergantung pada asumsi geometri di sini.

import type { BodyFeatures, DetectionFrame, FaceFeatures, Landmark, RawFeatures } from './types';
import { clamp } from './types';

// Indeks landmark MediaPipe Face Mesh (478 titik)
const NOSE_TIP = 1;
const EYE_R_OUTER = 33; // mata kanan subjek (tampak di sisi kiri gambar)
const EYE_L_OUTER = 263; // mata kiri subjek
const FACE_R = 234;
const FACE_L = 454;
const FOREHEAD = 10;
const CHIN = 152;

// Indeks MediaPipe Pose (33 titik)
const P_SHOULDER_L = 11;
const P_SHOULDER_R = 12;
const P_HIP_L = 23;
const P_HIP_R = 24;

export const MIN_VISIBILITY = 0.5;

function bs(b: Record<string, number>, name: string): number {
  const v = b[name];
  return typeof v === 'number' && Number.isFinite(v) ? v : 0;
}
const avg = (a: number, b: number): number => (a + b) / 2;

export interface FeatureOptions {
  mirror: boolean;
}

export function faceFeatures(
  landmarks: readonly Landmark[],
  blendshapes: Record<string, number>,
  aspect: number,
  opts: FeatureOptions,
): FaceFeatures | null {
  if (landmarks.length < 455) return null;
  const nose = landmarks[NOSE_TIP];
  const eR = landmarks[EYE_R_OUTER];
  const eL = landmarks[EYE_L_OUTER];
  const fR = landmarks[FACE_R];
  const fL = landmarks[FACE_L];
  const chin = landmarks[CHIN];
  const forehead = landmarks[FOREHEAD];
  if (![nose, eR, eL, fR, fL, chin, forehead].every((p) => p && Number.isFinite(p.x) && Number.isFinite(p.y))) return null;
  const s = opts.mirror ? -1 : 1;

  // posisi: pusat kontur wajah (bukan ujung hidung, yang ikut bergeser saat menoleh/mengangguk sehingga
  // posisi tercampur dengan rotasi). 0..1 gambar -> -1..1; di tampilan cermin sumbu X dibalik.
  const headX = s * ((fR.x + fL.x) / 2 - 0.5) * 2;
  const headY = ((forehead.y + chin.y) / 2 - 0.5) * 2;

  // roll: sudut garis antar sudut luar mata (koordinat piksel; aspek memperbaiki distorsi)
  const rollImg = Math.atan2(eL.y - eR.y, (eL.x - eR.x) * aspect);
  const roll = s * rollImg;

  // yaw: pergeseran hidung terhadap titik tengah kontur wajah (-1..1) -> sudut perkiraan
  const half = (fL.x - fR.x) / 2;
  const mid = (fL.x + fR.x) / 2;
  const t = half > 1e-6 ? clamp((nose.x - mid) / half, -1, 1) : 0;
  const yaw = s * Math.asin(clamp(t * 0.9, -0.99, 0.99));

  // pitch: posisi hidung di antara garis mata dan dagu
  const eyeMidY = (eL.y + eR.y) / 2;
  const span = chin.y - eyeMidY;
  const pitch = span > 1e-6 ? (nose.y - eyeMidY) / span : 0;

  // mata: blendshape "Left" = mata kiri subjek (tampak di kanan gambar; di cermin = kiri layar)
  const blinkSubjL = bs(blendshapes, 'eyeBlinkLeft');
  const blinkSubjR = bs(blendshapes, 'eyeBlinkRight');
  const openSubjL = 1 - blinkSubjL;
  const openSubjR = 1 - blinkSubjR;
  const eyeOpenL = opts.mirror ? openSubjL : openSubjR;
  const eyeOpenR = opts.mirror ? openSubjR : openSubjL;

  // arah pandang: In = menuju hidung. Mata kiri subjek: In = ke kanan subjek; mata kanan: Out = ke kanan subjek.
  const toSubjRight =
    avg(bs(blendshapes, 'eyeLookInLeft'), bs(blendshapes, 'eyeLookOutRight')) -
    avg(bs(blendshapes, 'eyeLookOutLeft'), bs(blendshapes, 'eyeLookInRight'));
  const up = avg(bs(blendshapes, 'eyeLookUpLeft'), bs(blendshapes, 'eyeLookUpRight'));
  const down = avg(bs(blendshapes, 'eyeLookDownLeft'), bs(blendshapes, 'eyeLookDownRight'));
  const gazeX = clamp(opts.mirror ? toSubjRight : -toSubjRight, -1, 1);
  const gazeY = clamp(down - up, -1, 1); // positif = ke bawah (searah sumbu Y layar)

  // mulut
  const mouthOpen = clamp(bs(blendshapes, 'jawOpen'), 0, 1);
  const smile = avg(bs(blendshapes, 'mouthSmileLeft'), bs(blendshapes, 'mouthSmileRight'));
  const stretch = avg(bs(blendshapes, 'mouthStretchLeft'), bs(blendshapes, 'mouthStretchRight'));
  const narrow = Math.max(bs(blendshapes, 'mouthPucker'), bs(blendshapes, 'mouthFunnel'));
  const mouthWidth = clamp(0.5 + 0.5 * smile + 0.3 * stretch - 0.6 * narrow, 0, 1);

  // alis
  const browUp = avg(avg(bs(blendshapes, 'browOuterUpLeft'), bs(blendshapes, 'browOuterUpRight')), bs(blendshapes, 'browInnerUp'));
  const browDown = avg(bs(blendshapes, 'browDownLeft'), bs(blendshapes, 'browDownRight'));
  // alis kiri/kanan (layar) terpisah: selisih (kanan - kiri) bersih naik-turun; positif = alis kanan layar lebih tinggi
  const innerUp = bs(blendshapes, 'browInnerUp');
  const upSubjL = avg(bs(blendshapes, 'browOuterUpLeft'), innerUp) - bs(blendshapes, 'browDownLeft');
  const upSubjR = avg(bs(blendshapes, 'browOuterUpRight'), innerUp) - bs(blendshapes, 'browDownRight');
  const browAsym = opts.mirror ? upSubjR - upSubjL : upSubjL - upSubjR;
  const squint = avg(bs(blendshapes, 'eyeSquintLeft'), bs(blendshapes, 'eyeSquintRight'));

  return {
    headX,
    headY,
    yaw,
    pitch,
    roll,
    eyeOpenL: clamp(eyeOpenL, 0, 1),
    eyeOpenR: clamp(eyeOpenR, 0, 1),
    gazeX,
    gazeY,
    mouthOpen,
    smile: clamp(smile, 0, 1),
    mouthWidth,
    browUp: clamp(browUp, 0, 1),
    browDown: clamp(browDown, 0, 1),
    browAsym: clamp(browAsym, -1, 1),
    squint: clamp(squint, 0, 1),
  };
}

export function bodyFeatures(landmarks: readonly Landmark[], aspect: number, opts: FeatureOptions): BodyFeatures | null {
  if (landmarks.length < 25) return null;
  const sl = landmarks[P_SHOULDER_L];
  const sr = landmarks[P_SHOULDER_R];
  if (!sl || !sr) return null;
  if ((sl.visibility ?? 1) < MIN_VISIBILITY || (sr.visibility ?? 1) < MIN_VISIBILITY) return null;
  const s = opts.mirror ? -1 : 1;
  const mx = (sl.x + sr.x) / 2;
  const my = (sl.y + sr.y) / 2;
  const width = Math.hypot((sl.x - sr.x) * aspect, sl.y - sr.y) / aspect;
  const shoulderRoll = s * Math.atan2(sl.y - sr.y, (sl.x - sr.x) * aspect);

  // putaran badan: bahu yang lebih dekat kamera (z lebih kecil) menandakan badan berputar
  const dz = (sr.z ?? 0) - (sl.z ?? 0); // positif: bahu kanan subjek lebih jauh
  const wNorm = Math.max(width, 1e-3);
  const torsoTurn = clamp((s * dz) / wNorm, -1, 1);

  const hl = landmarks[P_HIP_L];
  const hr = landmarks[P_HIP_R];
  const hipsVisible = !!hl && !!hr && (hl.visibility ?? 0) >= MIN_VISIBILITY && (hr.visibility ?? 0) >= MIN_VISIBILITY;
  let lean: number | null = null;
  let hipRoll: number | null = null;
  let hipX: number | null = null;
  if (hipsVisible && hl && hr) {
    const hx = (hl.x + hr.x) / 2;
    const hy = (hl.y + hr.y) / 2;
    const dx = (mx - hx) * aspect;
    const dy = hy - my;
    if (dy > 1e-4) lean = s * Math.atan2(dx, dy);
    hipRoll = s * Math.atan2(hl.y - hr.y, (hl.x - hr.x) * aspect);
    hipX = s * (hx - 0.5) * 2;
  }
  return {
    shoulderX: s * (mx - 0.5) * 2,
    shoulderY: (my - 0.5) * 2,
    shoulderRoll,
    shoulderWidth: width,
    lean,
    torsoTurn,
    hipRoll,
    hipX,
    hipsVisible,
  };
}

export function extractFeatures(frame: DetectionFrame, opts: FeatureOptions): RawFeatures {
  return {
    face: frame.face ? faceFeatures(frame.face.landmarks, frame.face.blendshapes, frame.aspect, opts) : null,
    body: frame.pose ? bodyFeatures(frame.pose.landmarks, frame.aspect, opts) : null,
  };
}
