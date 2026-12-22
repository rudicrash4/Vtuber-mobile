// Face Rig (Fase 6.3): mata, pupil, alis, mulut, dan deformasi 2.5D kepala, dihitung sebagai override layer.
//
// Hierarki wajah: semua offset di sini dinyatakan dalam KERANGKA LOKAL bone induk (kepala), BUKAN koordinat
// layar. `applyRuntime` memutar offset dengan perubahan sudut bone tiap layer, sehingga mata/pupil/alis ikut
// miring saat kepala miring dan tidak terjadi transformasi ganda. Pupil dipasang sebagai anak mata: posisi,
// skala, dan rotasinya mengikuti transformasi mata, lalu arah pandang dibatasi di dalam area mata.
//
// Batasan jujur: setiap layer hanya digeser/diskalakan/diputar sebagai satu gambar (rigid). Tidak ada mesh
// warp, jadi "bentuk mata tersenyum", "menyipit", dan "menoleh" adalah pendekatan (skala, geser, putar),
// bukan deformasi kontur. Aset yang memisahkan kelopak/bulu mata/iris akan tampak lebih baik (lihat docs).

import type { Expression, MouthShape, Normalized } from './types';
import { MOUTH_SHAPES, clamp } from './types';
import type { TrackingSettings } from './settings';

export interface LayerInfo {
  id: string;
  category: string;
  name: string;
  /** pusat layer di dunia dan ukuran efektif (piksel dunia) */
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface LayerOverride {
  /** geser dalam kerangka lokal bone layer (diputar oleh applyRuntime) */
  dx: number;
  dy: number;
  sx: number;
  sy: number;
  /** rotasi tambahan (radian) di sekitar pivot layer */
  rot?: number;
  visible?: boolean;
  /** pengali opasitas layer 0..1 (dipakai crossfade bentuk mulut) */
  opacity?: number;
}

export type Side = 'L' | 'R' | 'both';

export const DEG = Math.PI / 180;
export const BLUSH_WORDS = /pipi|blush|merona|rona/i;
const NOSE_WORDS = /hidung|nose/i;
const MOUTH_WORDS: Record<MouthShape, RegExp> = {
  tutup: /tutup|closed|close|rapat/i,
  kecil: /kecil|small/i,
  sedang: /sedang|medium|mid/i,
  lebar: /lebar|wide|besar|large|open|buka/i,
  senyum: /senyum|smile|happy/i,
  sedih: /sedih|sad|frown|cemberut/i,
  // slot vokal opsional: nama berakhir dengan huruf vokal tunggal ("Mulut A", "mouth_i")
  a: /(?:^|[\s_.\-:/])a$/i,
  i: /(?:^|[\s_.\-:/])i$/i,
  u: /(?:^|[\s_.\-:/])u$/i,
  e: /(?:^|[\s_.\-:/])e$/i,
  o: /(?:^|[\s_.\-:/])o$/i,
};

/**
 * Faktor paralaks per kategori (relatif terhadap pergeseran mata). Negatif = bergeser berlawanan (lapisan belakang).
 * Sprite kepala/wajah sendiri tidak digeser: fitur wajah bergeser DI ATAS kepala (bukan memutar seluruh gambar).
 */
export const PARALLAX: Record<string, { x: number; y: number }> = {
  eyes: { x: 1, y: 1 },
  pupils: { x: 1, y: 1 },
  eyebrows: { x: 1, y: 0.9 },
  mouth: { x: 0.9, y: 1 },
  nose: { x: 1.25, y: 1.1 },
  hair_front: { x: 0.4, y: 0.3 },
  hair_side: { x: 0.3, y: 0.2 },
  hair_back: { x: -0.25, y: -0.1 },
  neck: { x: -0.12, y: 0 },
};

/** Sisi layar tiap layer pada satu kelompok (mata/pupil/alis) berdasarkan posisi X. */
export function assignSides(items: readonly LayerInfo[]): Map<string, Side> {
  const out = new Map<string, Side>();
  if (items.length === 0) return out;
  if (items.length === 1) {
    out.set(items[0].id, 'both');
    return out;
  }
  const xs = items.map((i) => i.x).sort((a, b) => a - b);
  const lo = Math.floor((xs.length - 1) / 2);
  const hi = Math.ceil((xs.length - 1) / 2);
  const mid = xs[lo] + (xs[hi] - xs[lo]) / 2;
  for (const i of items) out.set(i.id, i.x < mid ? 'L' : i.x > mid ? 'R' : 'both');
  return out;
}

/** Pemetaan bentuk mulut -> id layer: manual (pengaturan) diprioritaskan, selebihnya dari nama bagian. */
export function resolveMouthMap(mouthLayers: readonly LayerInfo[], manual: Partial<Record<MouthShape, string>>): Partial<Record<MouthShape, string>> {
  const map: Partial<Record<MouthShape, string>> = {};
  const ids = new Set(mouthLayers.map((l) => l.id));
  for (const s of MOUTH_SHAPES) if (manual[s] && ids.has(manual[s] as string)) map[s] = manual[s];
  for (const s of MOUTH_SHAPES) {
    if (map[s]) continue;
    const used = new Set(Object.values(map));
    const found = mouthLayers.find((l) => !used.has(l.id) && MOUTH_WORDS[s].test(l.name));
    if (found) map[s] = found.id;
  }
  return map;
}

/** Urutan cadangan per bentuk: bentuk yang belum punya sprite memakai bentuk terdekat yang tersedia. */
export const MOUTH_FALLBACK: Record<MouthShape, readonly MouthShape[]> = {
  tutup: ['tutup', 'kecil'],
  kecil: ['kecil', 'tutup', 'sedang'],
  sedang: ['sedang', 'kecil', 'lebar'],
  lebar: ['lebar', 'sedang', 'kecil'],
  senyum: ['senyum', 'kecil', 'tutup', 'sedang'],
  sedih: ['sedih', 'tutup', 'kecil'],
  a: ['a', 'lebar', 'sedang', 'kecil'],
  i: ['i', 'kecil', 'sedang'],
  u: ['u', 'kecil', 'tutup'],
  e: ['e', 'sedang', 'kecil'],
  o: ['o', 'sedang', 'kecil'],
};

const LAST_RESORT: readonly MouthShape[] = ['sedang', 'kecil', 'lebar', 'tutup', 'senyum', 'sedih', 'a', 'i', 'u', 'e', 'o'];

/** Layer mulut untuk sebuah bentuk, dengan cadangan; tidak mewajibkan semua slot terisi. */
export function nearestMapped(shape: MouthShape, map: Partial<Record<MouthShape, string>>): string | undefined {
  for (const s of MOUTH_FALLBACK[shape]) if (map[s]) return map[s];
  for (const s of LAST_RESORT) if (map[s]) return map[s]; // terakhir: sprite terdekat dari yang ada
  return undefined;
}

/** Rencana mulut: id layer yang dikelola slot (>=2 sprite) dan yang dipilih untuk bentuk saat ini. */
export function mouthPlan(mouths: readonly LayerInfo[], manual: Partial<Record<MouthShape, string>>, shape: MouthShape): { ids: string[]; chosen?: string } {
  const map = resolveMouthMap(mouths, manual);
  const ids = [...new Set(Object.values(map) as string[])];
  if (ids.length < 2) return { ids: [] };
  return { ids, chosen: nearestMapped(shape, map) };
}

/**
 * Arah pandang pupil yang ditampilkan (-1..1, positif = kanan layar). Dasarnya gaze dari blendshape,
 * dikurangi pengaruh putaran kepala: saat pengguna menoleh sambil tetap menatap layar, matanya berputar
 * balik di dalam kepala, padahal sprite depan tidak ikut menoleh sehingga pupil tampak bergerak berlawanan.
 * `headComp` menambahkan sebagian yaw agar pupil tidak "melawan" gerak kepala. `invert` membalik hasil.
 */
export function displayGazeX(n: Pick<Normalized, 'gazeX' | 'yaw'>, gaze: { invert: boolean; headComp: number }): number {
  const v = clamp(n.gazeX + gaze.headComp * n.yaw, -1, 1);
  return gaze.invert ? -v : v;
}

/** Indeks layer wajah (dihitung sekali per rig/rakitan, bukan per frame). */
export interface FaceIndex {
  eyes: LayerInfo[];
  pupils: LayerInfo[];
  brows: LayerInfo[];
  mouths: LayerInfo[];
  eyeSide: Map<string, Side>;
  browSide: Map<string, Side>;
  pupilEye: Map<string, LayerInfo | null>;
  headW: number;
  /** layer non-mata yang ikut paralaks (kepala, rambut, leher, hidung) beserta faktornya */
  extras: Array<{ id: string; fx: number; fy: number }>;
  blush: string[];
}

export function buildFaceIndex(layers: readonly LayerInfo[]): FaceIndex {
  const by = (cat: string) => layers.filter((l) => l.category === cat);
  const eyes = by('eyes');
  const pupils = by('pupils');
  const brows = by('eyebrows');
  const mouths = by('mouth');
  const heads = by('head');
  const pupilEye = new Map<string, LayerInfo | null>();
  for (const p of pupils) {
    let best: LayerInfo | null = null;
    let bd = Infinity;
    for (const e of eyes) {
      const d = Math.hypot(e.x - p.x, e.y - p.y);
      if (d < bd) {
        bd = d;
        best = e;
      }
    }
    pupilEye.set(p.id, best);
  }
  const headW = heads[0]?.w ?? (eyes.length > 1 ? (Math.max(...eyes.map((e) => e.x)) - Math.min(...eyes.map((e) => e.x))) * 2.2 : 200);
  const extras: FaceIndex['extras'] = [];
  const faceCats = new Set(['eyes', 'pupils', 'eyebrows', 'mouth']);
  for (const l of layers) {
    if (faceCats.has(l.category)) continue;
    const f = NOSE_WORDS.test(l.name) ? PARALLAX.nose : PARALLAX[l.category];
    if (f) extras.push({ id: l.id, fx: f.x, fy: f.y });
  }
  return {
    eyes,
    pupils,
    brows,
    mouths,
    eyeSide: assignSides(eyes),
    browSide: assignSides(brows),
    pupilEye,
    headW,
    extras,
    blush: layers.filter((l) => BLUSH_WORDS.test(l.name)).map((l) => l.id),
  };
}

/** Skala pupil dari ukuran -1..1 dengan batas min/maks (0 = ukuran asli). */
export function pupilScale(size: number, min: number, max: number): number {
  const s = clamp(size, -1, 1);
  return s >= 0 ? 1 + s * (max - 1) : 1 + s * (1 - min);
}

/**
 * Ruang gerak pupil (setengah sumbu elips) di dalam mata pada ukuran istirahat, dalam piksel dunia. Pupil tidak
 * pernah menembus tepi kotak mata: travel = setengah ukuran mata dikurangi setengah ukuran pupil (sudah
 * diskalakan). Skala/rotasi mata diterapkan sesudahnya pada seluruh posisi pupil, jadi batas ikut mengecil.
 */
export function pupilTravel(eye: Pick<LayerInfo, 'w' | 'h'> | null, pupil: Pick<LayerInfo, 'w' | 'h'>, scale: number, range: number): { tx: number; ty: number } {
  const hx = eye ? eye.w / 2 : pupil.w * 0.75;
  const hy = eye ? eye.h / 2 : pupil.h * 0.75;
  return {
    tx: Math.max(hx - (pupil.w * scale) / 2, 0) * range,
    ty: Math.max(hy - (pupil.h * scale) / 2, 0) * range,
  };
}

export interface FaceInput {
  n: Normalized;
  expression: Expression;
  mouth: MouthShape;
  /** bobot crossfade per layer mulut (dari MouthFader); tanpa ini: tampil/sembunyi langsung */
  mouthFade?: ReadonlyMap<string, number>;
  /** rencana mulut yang sudah dihitung pemanggil (menghindari hitung ulang per frame) */
  mouthPlan?: { ids: string[]; chosen?: string };
  index: FaceIndex;
  settings: TrackingSettings;
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** Faktor skala vertikal mata dari keterbukaan 0..1 (di atas 0,9 dianggap terbuka penuh). */
export function openFactor(open: number, sensitivity: number): number {
  const o = clamp(1 - (1 - open) * sensitivity, 0, 1);
  return o >= 0.9 ? 1 : lerp(0.08, 1, o / 0.9);
}

/** Menghitung override layer wajah. Murni; tidak mengubah masukan. */
export function mapFace(input: FaceInput, out: Record<string, LayerOverride> = {}): Record<string, LayerOverride> {
  const { n, index: I, settings: S } = input;
  const R = S.rig;
  const on = S.parts;
  const gHead = S.sensitivity.global * S.sensitivity.head;
  const gEyes = S.sensitivity.global * S.sensitivity.eyes;
  const gMouth = S.sensitivity.global * S.sensitivity.mouth;
  const ov = (id: string): LayerOverride => (out[id] ??= { dx: 0, dy: 0, sx: 1, sy: 1 });
  const headW = I.headW;

  // ---- Head Angle X/Y -> pergeseran paralaks 2.5D ----
  const ya = on.head ? clamp(n.yaw * gHead, -1, 1) : 0;
  const pa = on.head ? clamp(n.pitch * gHead, -1, 1) : 0;
  const shiftX = ya * 0.16 * headW * R.head.deform * (R.head.yawMax / 14);
  const shiftY = pa * 0.1 * headW * R.head.deform * (R.head.pitchMax / 8);
  const shift = (id: string, fx: number, fy: number) => {
    if (!shiftX && !shiftY) return;
    const o = ov(id);
    o.dx += shiftX * fx;
    o.dy += shiftY * fy;
  };
  for (const e of I.extras) shift(e.id, e.fx, e.fy);

  // penyempitan mata/mulut saat menoleh (sisi yang menjauh lebih sempit, sisi yang mendekat sedikit lebih lebar)
  const sxFor = (side: Side): number => {
    const d = R.head.deform;
    if (side === 'both') return 1 - 0.1 * Math.abs(ya) * d;
    const away = side === 'R' ? Math.max(ya, 0) : Math.max(-ya, 0);
    const near = side === 'R' ? Math.max(-ya, 0) : Math.max(ya, 0);
    return 1 - 0.28 * d * away + 0.08 * d * near;
  };
  const syPitch = 1 - 0.06 * Math.abs(pa) * R.head.deform;

  // ---- mata ----
  const rig = new Map<string, { dx: number; dy: number; sx: number; sy: number; rot: number }>();
  const openOf = (side: Side) => (side === 'L' ? n.eyeOpenL : side === 'R' ? n.eyeOpenR : (n.eyeOpenL + n.eyeOpenR) / 2);
  const sideSign = (s: Side) => (s === 'L' ? 1 : s === 'R' ? -1 : 0);
  const sq = clamp(n.eyeSquint, -1, 1);
  const sm = clamp(n.eyeSmile, 0, 1);
  const eyeRot = clamp(n.eyeAngle, -1, 1) * 12 * DEG;
  for (const e of I.eyes) {
    const side = I.eyeSide.get(e.id) ?? 'both';
    const fSq = sq >= 0 ? 1 - 0.35 * sq : 1 + 0.15 * -sq;
    const t = {
      dx: shiftX * PARALLAX.eyes.x,
      dy: shiftY * PARALLAX.eyes.y + e.h * (0.1 * sm + 0.03 * Math.max(sq, 0)),
      sx: sxFor(side),
      sy: openFactor(openOf(side), gEyes) * fSq * (1 - 0.35 * sm) * syPitch,
      rot: sideSign(side) * eyeRot,
    };
    rig.set(e.id, t);
    const o = ov(e.id);
    o.dx += t.dx;
    o.dy += t.dy;
    o.sx *= t.sx;
    o.sy *= t.sy;
    o.rot = (o.rot ?? 0) + t.rot;
  }

  // ---- pupil: anak mata; arah pandang dibatasi di area mata ----
  if (I.pupils.length) {
    const gx = on.pupils ? displayGazeX(n, S.gaze) * gEyes : 0;
    const gy = on.pupils ? n.gazeY * gEyes : 0;
    const mag = Math.hypot(gx, gy);
    const k = mag > 1 ? 1 / mag : 1; // vektor arah tetap di dalam lingkaran satuan -> elips ruang gerak
    const pupSide = assignSides(I.pupils);
    for (const p of I.pupils) {
      const e = I.pupilEye.get(p.id) ?? null;
      const t = e ? rig.get(e.id) : undefined;
      const pSide = pupSide.get(p.id) ?? 'both';
      const manual = R.eyes.pupil.sync || pSide !== 'R' ? R.eyes.pupil.size : R.eyes.pupil.sizeR;
      const ps = pupilScale(clamp(n.pupilSize + manual, -1, 1), R.eyes.pupil.min, R.eyes.pupil.max);
      const sxE = t?.sx ?? 1;
      const syE = t?.sy ?? openFactor(openOf(pSide), gEyes);
      const { tx, ty } = pupilTravel(e, p, ps, R.eyes.pupilRange);
      const offX = e ? p.x - e.x : 0;
      const offY = e ? p.y - e.y : 0;
      // posisi pupil dalam kerangka mata: offset istirahat + arah pandang, lalu skala dan rotasi mata
      const lx = (offX + gx * k * tx) * sxE;
      const ly = (offY + gy * k * ty) * syE;
      const rot = t?.rot ?? 0;
      const c = Math.cos(rot);
      const s = Math.sin(rot);
      const wx = lx * c - ly * s;
      const wy = lx * s + ly * c;
      const o = ov(p.id);
      o.dx += (t?.dx ?? 0) + wx - offX;
      o.dy += (t?.dy ?? 0) + wy - offY;
      o.sx *= ps * sxE;
      o.sy *= ps * syE;
      o.rot = (o.rot ?? 0) + rot;
    }
  }

  // ---- alis ----
  if (I.brows.length) {
    const ref = headW * 0.06;
    const dy = on.brows ? clamp(-n.brow * gEyes * ref * R.brows.range, -ref, ref) : 0;
    const bRot = on.brows ? clamp(n.browAngle, -1, 1) * 14 * DEG * R.brows.range : 0;
    for (const b of I.brows) {
      shift(b.id, PARALLAX.eyebrows.x, PARALLAX.eyebrows.y);
      const o = ov(b.id);
      o.dy += dy;
      // alis kiri/kanan bergerak mandiri: tilt positif mengangkat alis kanan layar dan menurunkan kiri
      const bs2 = I.browSide.get(b.id) ?? 'both';
      if (R.brows.independent && on.brows && bs2 !== 'both') o.dy += (bs2 === 'R' ? -1 : 1) * clamp(n.browTilt, -1, 1) * ref * 0.5 * R.brows.range;
      const sign = sideSign(I.browSide.get(b.id) ?? 'both');
      if (bRot) o.rot = (o.rot ?? 0) + sign * bRot;
      if (on.head) o.sx *= sxFor(I.browSide.get(b.id) ?? 'both');
    }
  }

  // ---- mulut ----
  for (const m of I.mouths) shift(m.id, PARALLAX.mouth.x, PARALLAX.mouth.y);
  if (I.mouths.length) {
    const plan = input.mouthPlan ?? mouthPlan(I.mouths, S.mouthMap, input.mouth);
    if (on.mouth) {
      if (plan.ids.length >= 2) {
        for (const id of plan.ids) {
          const o = ov(id);
          const w = input.mouthFade ? input.mouthFade.get(id) ?? (id === plan.chosen ? 1 : 0) : id === plan.chosen ? 1 : 0;
          o.visible = w > 0.01;
          if (w < 0.99) o.opacity = w;
        }
      } else {
        // satu sprite mulut: bentuk diperkirakan dengan skala (bukan sprite berbeda)
        const open = clamp(n.mouthOpen * gMouth, 0, 1);
        for (const m of I.mouths) {
          const o = ov(m.id);
          o.sy *= 1 + 0.9 * open;
          o.sx *= 1 + 0.5 * (n.mouthWidth - 0.5);
        }
      }
      if (on.head) for (const m of I.mouths) ov(m.id).sx *= sxFor('both');
    }
  }

  // ---- merona: layer bernama pipi/blush/merona hanya tampil saat ekspresi "merona" ----
  for (const id of I.blush) ov(id).visible = input.expression === 'merona';
  return out;
}
