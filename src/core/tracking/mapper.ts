// Pemetaan hasil tracking -> pose runtime (sementara) pada rig Fase 3 dan override layer.
//
// Prinsip (spesifikasi Fase 4):
//  - Tidak mengubah struktur bone atau transform tersimpan; hasilnya hanya `RuntimePose` yang dipakai
//    saat render dan dibuang saat tracking berhenti.
//  - Rotasi selalu melewati `clampDelta` (batas rotasi bone dihormati), pivot/hirarki memakai
//    `applyPose` milik rig.
//  - Bagian tertentu dapat dimatikan lewat pengaturan.

import type { Layer } from '../model';
import { DEG, applyPose, boundLayerIds, clampDelta, descendantsOf, type Bone, type BoneRole, type Pose, type RigState } from '../rig';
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
  dx: number;
  dy: number;
  sx: number;
  sy: number;
  visible?: boolean;
}

export interface RuntimePose {
  pose: Pose;
  /** pergeseran subtree bone (bone + keturunannya) */
  offsets: Record<string, { dx: number; dy: number }>;
  layers: Record<string, LayerOverride>;
  mouth: MouthShape;
}

export const EMPTY_RUNTIME: RuntimePose = Object.freeze({ pose: {}, offsets: {}, layers: {}, mouth: 'tutup' }) as RuntimePose;

/** Batas bawaan (derajat) untuk bone tanpa batas rotasi. */
const DEFAULT_MAX_DEG: Partial<Record<BoneRole, number>> = { head: 28, neck: 18, chest: 14, abdomen: 10, waist: 8 };

function boneOfRole(bones: readonly Bone[], role: BoneRole): Bone | undefined {
  return bones.find((b) => b.role === role);
}

/** Rotasi (rad) untuk nilai ternormalisasi v (-1..1) dengan menghormati batas rotasi dan `range`. */
export function rotationFor(bone: Bone, v: number, range: number): number {
  const fallback = (DEFAULT_MAX_DEG[bone.role] ?? 10) * DEG;
  const x = clamp(v, -1, 1);
  const maxPos = bone.limitOn ? Math.max(bone.limitMax, 0) : fallback;
  const maxNeg = bone.limitOn ? Math.max(-bone.limitMin, 0) : fallback;
  const angle = (x >= 0 ? x * maxPos : x * maxNeg) * clamp(range, 0, 1);
  return clampDelta(bone, angle);
}

export interface MapInput {
  n: Normalized;
  expression: Expression;
  mouth: MouthShape;
  rig: RigState;
  layers: readonly LayerInfo[];
  settings: TrackingSettings;
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

type Side = 'L' | 'R' | 'both';
/** Sisi layar tiap layer pada satu kelompok (mata/pupil) berdasarkan posisi X. */
export function assignSides(items: readonly LayerInfo[]): Map<string, Side> {
  const out = new Map<string, Side>();
  if (items.length === 0) return out;
  if (items.length === 1) {
    out.set(items[0].id, 'both');
    return out;
  }
  const xs = items.map((i) => i.x).sort((a, b) => a - b);
  const mid = xs[Math.floor((xs.length - 1) / 2)] + (xs[Math.ceil((xs.length - 1) / 2)] - xs[Math.floor((xs.length - 1) / 2)]) / 2;
  for (const i of items) out.set(i.id, i.x < mid ? 'L' : i.x > mid ? 'R' : 'both');
  return out;
}

const MOUTH_WORDS: Record<MouthShape, RegExp> = {
  tutup: /tutup|closed|close|rapat/i,
  kecil: /kecil|small/i,
  sedang: /sedang|medium|mid/i,
  lebar: /lebar|wide|besar|large|open|buka/i,
  senyum: /senyum|smile|happy/i,
};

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

const ORDER: MouthShape[] = ['tutup', 'kecil', 'sedang', 'lebar'];
function nearestMapped(shape: MouthShape, map: Partial<Record<MouthShape, string>>): string | undefined {
  if (map[shape]) return map[shape];
  const base = shape === 'senyum' ? 'kecil' : shape;
  const i = ORDER.indexOf(base);
  for (let d = 1; d < ORDER.length; d++) {
    for (const j of [i - d, i + d]) if (j >= 0 && j < ORDER.length && map[ORDER[j]]) return map[ORDER[j]];
  }
  return map.senyum;
}

export const BLUSH_WORDS = /pipi|blush|merona|rona/i;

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

/** Bone akar (tanpa induk) dari rantai yang memuat `id`. */
export function rootBone(bones: readonly Bone[], id: string): Bone | undefined {
  const byId = new Map(bones.map((b) => [b.id, b]));
  let cur = byId.get(id);
  for (let guard = 0; cur && cur.parentId !== null && guard < 300; guard++) {
    const next = byId.get(cur.parentId);
    if (!next) break;
    cur = next;
  }
  return cur;
}

export function mapTracking(input: MapInput): RuntimePose {
  const { n, rig, layers, settings: S } = input;
  const bones = rig.bones;
  const sens = S.sensitivity;
  const gHead = sens.global * sens.head;
  const gEyes = sens.global * sens.eyes;
  const gMouth = sens.global * sens.mouth;
  const gBody = sens.global * sens.body;
  const on = S.parts;
  const range = S.range;

  const pose: Pose = {};
  const offsets: RuntimePose['offsets'] = {};
  const addPose = (b: Bone | undefined, v: number) => {
    if (!b) return;
    pose[b.id] = (pose[b.id] ?? 0) + rotationFor(b, v, range);
    pose[b.id] = clampDelta(b, pose[b.id]);
  };
  // Translasi tubuh kaku HANYA boleh dipasang pada bone akar rantai: menggeser anak saja akan membuat
  // celah di sendi (mis. kepala terlepas dari leher/badan). Gerak kepala relatif terhadap badan dinyatakan
  // sebagai rotasi (roll leher/kepala), bukan translasi.
  const addOffset = (b: Bone | undefined, dx: number, dy: number) => {
    const root = b ? rootBone(bones, b.id) : undefined;
    if (!root) return;
    b = root;
    const o = offsets[b.id] ?? { dx: 0, dy: 0 };
    o.dx += dx;
    o.dy += dy;
    offsets[b.id] = o;
  };

  const head = boneOfRole(bones, 'head');
  const neck = boneOfRole(bones, 'neck');
  const chest = boneOfRole(bones, 'chest');
  const abdomen = boneOfRole(bones, 'abdomen');
  const waist = boneOfRole(bones, 'waist');

  // ---- kepala dan leher ----
  const headOn = on.head && !!head;
  const neckOn = on.neck && !!neck;
  const wHead = headOn ? (neckOn ? 0.65 : 1) : 0;
  const wNeck = neckOn ? (headOn ? 0.35 : 1) : 0;
  if (headOn) addPose(head, n.roll * gHead * wHead);
  if (neckOn) addPose(neck, (n.roll * wNeck + n.headX * 0.2) * gHead);
  if (headOn && head) {
    const ref = Math.max(head.length, 20);
    addOffset(head, n.headX * gHead * 0.3 * ref, n.headY * gHead * 0.2 * ref);
  }

  // ---- badan ----
  if (on.chest) addPose(chest, (n.shoulderRoll * 0.7 + n.lean * 0.45) * gBody);
  if (on.abdomen) addPose(abdomen, (n.lean * 0.35 + n.shoulderRoll * 0.1) * gBody);
  if (on.waist) addPose(waist, (n.hipRoll * 0.6 + n.lean * 0.25) * gBody);
  if (on.chest && chest) {
    const ref = Math.max(chest.length, 30);
    addOffset(chest, (n.bodyX * 0.25 + n.torsoTurn * 0.1) * gBody * ref, n.bodyY * 0.2 * gBody * ref);
  }

  // ---- override layer (wajah) ----
  const by = (cat: string) => layers.filter((l) => l.category === cat);
  const eyes = by('eyes');
  const pupils = by('pupils');
  const brows = by('eyebrows');
  const mouths = by('mouth');
  const heads = by('head');
  const out: Record<string, LayerOverride> = {};
  const ov = (id: string): LayerOverride => (out[id] ??= { dx: 0, dy: 0, sx: 1, sy: 1 });

  const headW = heads[0]?.w ?? (eyes.length > 1 ? (Math.max(...eyes.map((e) => e.x)) - Math.min(...eyes.map((e) => e.x))) * 2.2 : 200);
  const faceLayers = [...eyes, ...pupils, ...brows, ...mouths];
  if (on.head) {
    const px = n.yaw * gHead * 0.1 * headW;
    const py = n.pitch * gHead * 0.06 * headW;
    for (const l of faceLayers) {
      const o = ov(l.id);
      o.dx += px;
      o.dy += py;
    }
  }

  const blink = (open: number) => {
    const o = clamp(1 - (1 - open) * gEyes, 0, 1);
    return o >= 0.9 ? 1 : lerp(0.08, 1, o / 0.9);
  };
  const eyeSides = assignSides(eyes);
  const openOf = (side: Side) => (side === 'L' ? n.eyeOpenL : side === 'R' ? n.eyeOpenR : (n.eyeOpenL + n.eyeOpenR) / 2);
  if (on.eyes) for (const e of eyes) ov(e.id).sy *= blink(openOf(eyeSides.get(e.id) ?? 'both'));

  const pupilSides = assignSides(pupils);
  if (pupils.length) {
    for (const p of pupils) {
      const nearest = eyes.length ? eyes.reduce((a, b) => (Math.abs(b.x - p.x) < Math.abs(a.x - p.x) ? b : a)) : null;
      // pupil mengikuti sisi mata terdekat (bila ada); tanpa mata, dari posisinya sendiri
      const side = nearest ? (eyeSides.get(nearest.id) ?? 'both') : (pupilSides.get(p.id) ?? 'both');
      const maxPx = (nearest ? nearest.w : p.w * 1.5) * 0.22;
      const o = ov(p.id);
      if (on.pupils) {
        o.dx += displayGazeX(n, S.gaze) * gEyes * maxPx;
        o.dy += n.gazeY * gEyes * maxPx * 0.7;
      }
      if (on.eyes) o.sy *= blink(openOf(side));
    }
  }

  if (on.brows) {
    const ref = headW * 0.06;
    for (const b of brows) ov(b.id).dy += -n.brow * gEyes * ref;
  }

  // ---- mulut ----
  const map = resolveMouthMap(mouths, S.mouthMap);
  const mapped = Object.keys(map).length;
  if (on.mouth && mouths.length) {
    if (mapped >= 2) {
      const chosen = nearestMapped(input.mouth, map);
      const mappedIds = new Set(Object.values(map));
      for (const m of mouths) if (mappedIds.has(m.id)) ov(m.id).visible = m.id === chosen;
    } else {
      // satu sprite mulut: bentuk diperkirakan dengan skala (bukan sprite berbeda)
      const open = clamp(n.mouthOpen * gMouth, 0, 1);
      for (const m of mouths) {
        const o = ov(m.id);
        // sprite apa adanya = posisi netral (skala 1); membuka mulut memperbesar sprite
        o.sy *= 1 + 0.9 * open;
        o.sx *= 1 + 0.5 * (n.mouthWidth - 0.5);
      }
    }
  }

  // ---- merona: layer bernama pipi/blush/merona hanya tampil saat ekspresi "merona" ----
  for (const l of layers) {
    if (BLUSH_WORDS.test(l.name)) ov(l.id).visible = input.expression === 'merona';
  }

  return { pose, offsets, layers: out, mouth: input.mouth };
}

/**
 * Menghasilkan layer untuk dirender: pose rig (kaku) + geser subtree + override layer.
 * Murni: tidak mengubah `layers` maupun `rig`.
 */
export function applyRuntime(layers: readonly Layer[], rig: RigState, rt: RuntimePose): Layer[] {
  const posed = applyPose(layers, rig, rt.pose);
  const shift = new Map<string, { dx: number; dy: number }>();
  for (const [boneId, off] of Object.entries(rt.offsets)) {
    if (!off.dx && !off.dy) continue;
    const ids = [boneId, ...descendantsOf(rig.bones, boneId)];
    for (const b of ids) {
      for (const lid of boundLayerIds(rig.bindings, b)) {
        const s = shift.get(lid) ?? { dx: 0, dy: 0 };
        s.dx += off.dx;
        s.dy += off.dy;
        shift.set(lid, s);
      }
    }
  }
  return posed.map((l) => {
    const s = shift.get(l.id);
    const o = rt.layers[l.id];
    if (!s && !o) return l;
    return {
      ...l,
      x: l.x + (s?.dx ?? 0) + (o?.dx ?? 0),
      y: l.y + (s?.dy ?? 0) + (o?.dy ?? 0),
      scaleX: l.scaleX * (o?.sx ?? 1),
      scaleY: l.scaleY * (o?.sy ?? 1),
      visible: o?.visible ?? l.visible,
    };
  });
}
