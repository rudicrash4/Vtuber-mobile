// Pemetaan hasil tracking -> pose runtime (sementara) pada rig Fase 3 dan override layer.
//
// Prinsip (spesifikasi Fase 4):
//  - Tidak mengubah struktur bone atau transform tersimpan; hasilnya hanya `RuntimePose` yang dipakai
//    saat render dan dibuang saat tracking berhenti.
//  - Rotasi selalu melewati `clampDelta` (batas rotasi bone dihormati), pivot/hirarki memakai
//    `applyPose` milik rig.
//  - Bagian tertentu dapat dimatikan lewat pengaturan.

import { hairGroupOf, type HairGroup } from '../animation/physics';
import type { Layer } from '../model';
import { buildFaceIndex, mapFace, type FaceIndex, type LayerInfo, type LayerOverride } from './faceRig';
import { DEG, applyPose, boundLayerIds, clampDelta, descendantsOf, type Binding, type Bone, type BoneRole, type Pose, type RigState } from '../rig';
import type { Expression, MouthShape, Normalized } from './types';
import { clamp } from './types';
import type { TrackingSettings } from './settings';

export { BLUSH_WORDS, assignSides, displayGazeX, resolveMouthMap } from './faceRig';
export type { LayerInfo, LayerOverride } from './faceRig';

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
  /** indeks wajah yang sudah dihitung (hindari membangun ulang tiap frame) */
  index?: FaceIndex;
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

/** Rotasi (rad) dari nilai ternormalisasi v (-1..1) dengan batas sudut `maxDeg`; batas rotasi bone tetap dihormati. */
function rotationDeg(bone: Bone, v: number, maxDeg: number): number {
  return clampDelta(bone, clamp(v, -1, 1) * maxDeg * DEG);
}

/**
 * Rig wajah hierarkis: layer mata/pupil/alis/mulut yang belum terikat ke bone dipasang ke bone kepala
 * (hanya saat runtime; ikatan tersimpan tidak diubah) sehingga ikut berputar dan bergeser bersama kepala.
 * Layer rambut yang belum terikat mengikuti bone rambut sekelompok, atau kepala bila tidak ada.
 */
const HAIR_CATEGORY_GROUP: Record<string, HairGroup> = { hair_front: 'depan', hair_side: 'samping', hair_back: 'belakang' };

export function withFaceHierarchy(rig: RigState, layers: readonly LayerInfo[]): RigState {
  const head = boneOfRole(rig.bones, 'head');
  if (!head) return rig;
  const bound = new Set(rig.bindings.map((b) => b.layerId));
  const face = new Set(['eyes', 'pupils', 'eyebrows', 'mouth']);
  const extra: Binding[] = [];
  for (const l of layers) if (face.has(l.category) && !bound.has(l.id)) extra.push({ layerId: l.id, boneId: head.id });
  // Rambut yang belum terikat: ke bone rambut sekelompok (depan/samping/belakang) bila ada, selain itu ikut kepala.
  const hairBones = rig.bones.filter((b) => b.role === 'hair');
  for (const l of layers) {
    const g = HAIR_CATEGORY_GROUP[l.category];
    if (!g || bound.has(l.id)) continue;
    const match = hairBones.find((b) => hairGroupOf(b) === g);
    extra.push({ layerId: l.id, boneId: match ? match.id : head.id });
  }
  return extra.length ? { bones: rig.bones, bindings: [...rig.bindings, ...extra] } : rig;
}

/** Pose bone dan pergeseran subtree dari nilai tracking (tanpa layer wajah). */
export function mapPose(input: MapInput): Pick<RuntimePose, 'pose' | 'offsets'> {
  const { n, rig, settings: S } = input;
  const bones = rig.bones;
  const sens = S.sensitivity;
  const gHead = sens.global * sens.head;
  const gBody = sens.global * sens.body;
  const on = S.parts;
  const R = S.rig.head;

  const pose: Pose = {};
  const offsets: RuntimePose['offsets'] = {};
  const addPose = (b: Bone | undefined, angle: number) => {
    if (!b) return;
    pose[b.id] = clampDelta(b, (pose[b.id] ?? 0) + angle);
  };
  // Translasi tubuh kaku HANYA boleh dipasang pada bone akar rantai: menggeser anak saja akan membuat
  // celah di sendi (mis. kepala terlepas dari leher/badan). Gerak kepala relatif terhadap badan dinyatakan
  // sebagai rotasi (roll leher/kepala), bukan translasi.
  const addOffset = (b: Bone | undefined, dx: number, dy: number) => {
    const root = b ? rootBone(bones, b.id) : undefined;
    if (!root) return;
    const o = offsets[root.id] ?? { dx: 0, dy: 0 };
    o.dx += dx;
    o.dy += dy;
    offsets[root.id] = o;
  };

  const head = boneOfRole(bones, 'head');
  const neck = boneOfRole(bones, 'neck');
  const chest = boneOfRole(bones, 'chest');
  const abdomen = boneOfRole(bones, 'abdomen');
  const waist = boneOfRole(bones, 'waist');

  // ---- Head Angle Z (miring) dibagi ke kepala dan leher; sudut dibatasi `rollMax` ----
  const headOn = on.head && !!head;
  const neckOn = on.neck && !!neck;
  const wHead = headOn ? (neckOn ? 0.65 : 1) : 0;
  const wNeck = neckOn ? (headOn ? 0.35 : 1) : 0;
  const roll = clamp(n.roll * gHead, -1, 1);
  if (headOn) addPose(head, rotationDeg(head!, roll * wHead, R.rollMax));
  if (neckOn) addPose(neck, rotationDeg(neck!, roll * wNeck + clamp(n.headX * gHead, -1, 1) * 0.2, R.rollMax));
  if (headOn && head && R.move > 0) {
    const ref = Math.max(head.length, 20);
    addOffset(head, n.headX * gHead * R.move * ref, n.headY * gHead * R.move * 0.67 * ref);
  }

  // ---- badan ----
  const range = S.range;
  const body = (b: Bone | undefined, v: number) => addPose(b, rotationFor(b as Bone, v, range));
  if (on.chest && chest) body(chest, (n.shoulderRoll * 0.7 + n.lean * 0.45) * gBody);
  if (on.abdomen && abdomen) body(abdomen, (n.lean * 0.35 + n.shoulderRoll * 0.1) * gBody);
  if (on.waist && waist) body(waist, (n.hipRoll * 0.6 + n.lean * 0.25) * gBody);
  if (on.chest && chest) {
    const ref = Math.max(chest.length, 30);
    addOffset(chest, (n.bodyX * 0.25 + n.torsoTurn * 0.1) * gBody * ref, n.bodyY * 0.2 * gBody * ref);
  }
  return { pose, offsets };
}

/** Pemetaan lengkap (pose + layer wajah). Dipakai langsung oleh tes dan jalur tanpa penggabungan animasi. */
export function mapTracking(input: MapInput): RuntimePose {
  const { pose, offsets } = mapPose(input);
  const index = input.index ?? buildFaceIndex(input.layers);
  const layers = mapFace({ n: input.n, expression: input.expression, mouth: input.mouth, index, settings: input.settings });
  return { pose, offsets, layers, mouth: input.mouth };
}

/**
 * Menghasilkan layer untuk dirender: pose rig (kaku) + geser subtree + override layer.
 * Override dinyatakan dalam kerangka lokal bone layer: dx/dy diputar sebesar perubahan sudut bone layer itu
 * (mis. kepala miring), sehingga bagian wajah tidak mengalami transformasi ganda. Murni.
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
  return posed.map((l, i) => {
    const s = shift.get(l.id);
    const o = rt.layers[l.id];
    if (!s && !o) return l;
    let odx = o?.dx ?? 0;
    let ody = o?.dy ?? 0;
    const d = l.rotation - layers[i].rotation; // perubahan sudut bone yang diikuti layer
    if (d !== 0 && (odx || ody)) {
      const c = Math.cos(d);
      const sn = Math.sin(d);
      const rx = odx * c - ody * sn;
      ody = odx * sn + ody * c;
      odx = rx;
    }
    return {
      ...l,
      x: l.x + (s?.dx ?? 0) + odx,
      y: l.y + (s?.dy ?? 0) + ody,
      rotation: l.rotation + (o?.rot ?? 0),
      scaleX: l.scaleX * (o?.sx ?? 1),
      scaleY: l.scaleY * (o?.sy ?? 1),
      visible: o?.visible ?? l.visible,
      opacity: o?.opacity !== undefined ? l.opacity * o.opacity : l.opacity,
    };
  });
}
