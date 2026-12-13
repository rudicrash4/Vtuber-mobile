// Model dan operasi rig bone 2D (Fase 3). Semua fungsi murni dan dapat diuji tanpa DOM.
//
// Konvensi:
//  - Setiap bone punya asal (origin/pivot) dan ujung (endpoint). Ujung berada pada jarak `length`
//    sepanjang sumbu +X lokal bone.
//  - (x, y) adalah posisi asal bone pada kerangka koordinat induknya (diputar mengikuti rotasi induk).
//    Untuk bone akar, (x, y) adalah koordinat dunia.
//  - `rotation` adalah rotasi istirahat (rest) relatif terhadap induk, dalam radian.
//  - Pose pratinjau hanya menambah delta rotasi per bone, dibatasi oleh batas rotasi bone (limit).
//  - Rigid sprite rig: setiap layer terikat ke tepat satu bone dan mengikuti transformasi rigidnya.

import type { Layer } from './model';

export const BONE_ROLES = ['waist', 'abdomen', 'chest', 'neck', 'head', 'hair', 'accessory', 'custom'] as const;
export type BoneRole = (typeof BONE_ROLES)[number];

export const ROLE_LABELS: Record<BoneRole, string> = {
  waist: 'Pinggang/Root',
  abdomen: 'Perut',
  chest: 'Dada',
  neck: 'Leher',
  head: 'Kepala',
  hair: 'Rambut',
  accessory: 'Aksesori',
  custom: 'Kustom',
};

export interface Bone {
  id: string;
  name: string;
  parentId: string | null;
  role: BoneRole;
  x: number;
  y: number;
  rotation: number;
  length: number;
  /** batas rotasi pose relatif terhadap rest, dalam radian */
  limitOn: boolean;
  limitMin: number;
  limitMax: number;
}

export interface Binding {
  layerId: string;
  boneId: string;
}

export interface RigState {
  bones: Bone[];
  bindings: Binding[];
}

export interface Rig extends RigState {
  projectId: string;
  /** id template asal (informasi saja; template tidak mengunci apa pun) */
  template: string | null;
  updatedAt: number;
}

/** Delta rotasi pose (radian) per id bone. */
export type Pose = Record<string, number>;

export interface BoneWorld {
  x: number;
  y: number;
  rot: number;
  tipX: number;
  tipY: number;
}

export const MAX_BONES = 200;
export const MIN_LENGTH = 1;
export const DEG = Math.PI / 180;

export class RigError extends Error {}

// ---------- Validasi ----------

export interface RigIssue {
  code:
    | 'duplicate-id'
    | 'missing-parent'
    | 'self-parent'
    | 'cycle'
    | 'bad-number'
    | 'bad-limit'
    | 'empty-name'
    | 'too-many'
    | 'duplicate-binding'
    | 'binding-missing-bone';
  boneId?: string;
  message: string;
}

const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);

/** Memeriksa hierarki dan nilai bone. Daftar kosong berarti rig valid. */
export function validateRig(bones: readonly Bone[], bindings: readonly Binding[] = []): RigIssue[] {
  const issues: RigIssue[] = [];
  if (bones.length > MAX_BONES) {
    issues.push({ code: 'too-many', message: `Jumlah bone melebihi batas ${MAX_BONES}.` });
  }
  const byId = new Map<string, Bone>();
  for (const b of bones) {
    if (byId.has(b.id)) issues.push({ code: 'duplicate-id', boneId: b.id, message: `Id bone ganda: ${b.id}.` });
    byId.set(b.id, b);
  }
  for (const b of bones) {
    if (!b.name || !b.name.trim()) issues.push({ code: 'empty-name', boneId: b.id, message: 'Nama bone tidak boleh kosong.' });
    if (![b.x, b.y, b.rotation, b.length].every(finite) || b.length < 0) {
      issues.push({ code: 'bad-number', boneId: b.id, message: `Nilai bone "${b.name}" tidak valid.` });
    }
    if (!finite(b.limitMin) || !finite(b.limitMax) || b.limitMin > b.limitMax) {
      issues.push({ code: 'bad-limit', boneId: b.id, message: `Batas rotasi bone "${b.name}" tidak valid (min harus <= maks).` });
    }
    if (b.parentId !== null) {
      if (b.parentId === b.id) {
        issues.push({ code: 'self-parent', boneId: b.id, message: `Bone "${b.name}" tidak boleh menjadi induk dirinya sendiri.` });
      } else if (!byId.has(b.parentId)) {
        issues.push({ code: 'missing-parent', boneId: b.id, message: `Induk bone "${b.name}" tidak ditemukan.` });
      }
    }
  }
  // siklus: telusuri rantai induk setiap bone
  for (const b of bones) {
    const seen = new Set<string>();
    let cur = b.parentId !== null ? byId.get(b.parentId) : undefined;
    while (cur) {
      if (cur.id === b.id || seen.has(cur.id)) {
        if (b.parentId !== b.id) {
          issues.push({ code: 'cycle', boneId: b.id, message: `Terdapat siklus pada hierarki di sekitar bone "${b.name}".` });
        }
        break;
      }
      seen.add(cur.id);
      cur = cur.parentId !== null ? byId.get(cur.parentId) : undefined;
    }
  }
  const layerSeen = new Set<string>();
  for (const bd of bindings) {
    if (layerSeen.has(bd.layerId)) {
      issues.push({ code: 'duplicate-binding', message: 'Satu layer hanya boleh terikat ke satu bone.' });
    }
    layerSeen.add(bd.layerId);
    if (!byId.has(bd.boneId)) {
      issues.push({ code: 'binding-missing-bone', message: 'Ada layer yang terikat ke bone yang tidak ada.' });
    }
  }
  return issues;
}

export function assertValidRig(bones: readonly Bone[], bindings: readonly Binding[] = []): void {
  const issues = validateRig(bones, bindings);
  if (issues.length > 0) throw new RigError(issues[0].message);
}

// ---------- Pembantu ----------

export function normAngle(a: number): number {
  const t = ((a + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI);
  return t - Math.PI;
}

export function clampDelta(bone: Pick<Bone, 'limitOn' | 'limitMin' | 'limitMax'>, delta: number): number {
  if (!bone.limitOn) return delta;
  return Math.min(bone.limitMax, Math.max(bone.limitMin, delta));
}

export function boneById(bones: readonly Bone[], id: string | null): Bone | undefined {
  return id === null ? undefined : bones.find((b) => b.id === id);
}

export function childrenOf(bones: readonly Bone[], id: string): Bone[] {
  return bones.filter((b) => b.parentId === id);
}

/** Semua keturunan (anak, cucu, ...) dari sebuah bone, tidak termasuk bone itu sendiri. */
export function descendantsOf(bones: readonly Bone[], id: string): Set<string> {
  const out = new Set<string>();
  const stack = [id];
  while (stack.length) {
    const cur = stack.pop()!;
    for (const b of bones) {
      if (b.parentId === cur && !out.has(b.id) && b.id !== id) {
        out.add(b.id);
        stack.push(b.id);
      }
    }
  }
  return out;
}

/** Urutan tampil pohon (induk sebelum anak) beserta kedalaman. Bone yatim dianggap akar. */
export function orderedTree(bones: readonly Bone[]): Array<{ bone: Bone; depth: number }> {
  const ids = new Set(bones.map((b) => b.id));
  const out: Array<{ bone: Bone; depth: number }> = [];
  const visited = new Set<string>();
  const visit = (b: Bone, depth: number) => {
    if (visited.has(b.id)) return;
    visited.add(b.id);
    out.push({ bone: b, depth });
    for (const c of bones) if (c.parentId === b.id) visit(c, depth + 1);
  };
  for (const b of bones) if (b.parentId === null || !ids.has(b.parentId)) visit(b, 0);
  for (const b of bones) visit(b, 0); // anggota siklus (tidak seharusnya ada)
  return out;
}

export function uniqueBoneName(bones: readonly Bone[], base: string): string {
  const names = new Set(bones.map((b) => b.name));
  if (!names.has(base)) return base;
  for (let i = 2; i < 10000; i++) if (!names.has(`${base} ${i}`)) return `${base} ${i}`;
  return `${base} ${Date.now()}`;
}

export function makeBone(partial: Partial<Bone> & Pick<Bone, 'id' | 'name'>): Bone {
  return {
    parentId: null,
    role: 'custom',
    x: 0,
    y: 0,
    rotation: 0,
    length: 50,
    limitOn: true,
    limitMin: -45 * DEG,
    limitMax: 45 * DEG,
    ...partial,
  };
}

// ---------- Transformasi dunia ----------

/** Menghitung transformasi dunia semua bone, dengan pose opsional. Induk hilang dianggap akar. */
export function computeWorld(bones: readonly Bone[], pose: Pose = {}): Map<string, BoneWorld> {
  const byId = new Map(bones.map((b) => [b.id, b]));
  const out = new Map<string, BoneWorld>();
  const visiting = new Set<string>();
  const resolve = (b: Bone): BoneWorld => {
    const cached = out.get(b.id);
    if (cached) return cached;
    if (visiting.has(b.id)) throw new RigError('Siklus terdeteksi pada hierarki bone.');
    visiting.add(b.id);
    const parent = b.parentId !== null ? byId.get(b.parentId) : undefined;
    const delta = clampDelta(b, pose[b.id] ?? 0);
    let x = b.x;
    let y = b.y;
    let rot = b.rotation + delta;
    if (parent) {
      const pw = resolve(parent);
      const c = Math.cos(pw.rot);
      const s = Math.sin(pw.rot);
      x = pw.x + c * b.x - s * b.y;
      y = pw.y + s * b.x + c * b.y;
      rot = pw.rot + b.rotation + delta;
    }
    visiting.delete(b.id);
    const w: BoneWorld = { x, y, rot, tipX: x + b.length * Math.cos(rot), tipY: y + b.length * Math.sin(rot) };
    out.set(b.id, w);
    return w;
  };
  for (const b of bones) resolve(b);
  return out;
}

/** Mengubah pose dunia (posisi + rotasi) menjadi koordinat lokal terhadap induk dengan transformasi dunia `parent`. */
export function localFromWorld(
  parent: BoneWorld | null,
  wx: number,
  wy: number,
  wrot: number,
): { x: number; y: number; rotation: number } {
  if (!parent) return { x: wx, y: wy, rotation: normAngle(wrot) };
  const dx = wx - parent.x;
  const dy = wy - parent.y;
  const c = Math.cos(-parent.rot);
  const s = Math.sin(-parent.rot);
  return { x: c * dx - s * dy, y: s * dx + c * dy, rotation: normAngle(wrot - parent.rot) };
}

// ---------- Operasi (mengembalikan state baru) ----------

export function addBone(state: RigState, bone: Bone): RigState {
  if (state.bones.some((b) => b.id === bone.id)) throw new RigError('Id bone sudah dipakai.');
  if (bone.parentId !== null && !state.bones.some((b) => b.id === bone.parentId)) {
    throw new RigError('Induk bone tidak ditemukan.');
  }
  if (state.bones.length >= MAX_BONES) throw new RigError(`Batas ${MAX_BONES} bone tercapai.`);
  const next = { ...state, bones: [...state.bones, bone] };
  assertValidRig(next.bones, next.bindings);
  return next;
}

export function updateBone(state: RigState, id: string, patch: Partial<Omit<Bone, 'id'>>): RigState {
  if (!state.bones.some((b) => b.id === id)) throw new RigError('Bone tidak ditemukan.');
  if (patch.parentId !== undefined) throw new RigError('Gunakan reparentBone untuk mengganti induk.');
  const bones = state.bones.map((b) => (b.id === id ? { ...b, ...patch } : b));
  assertValidRig(bones, state.bindings);
  return { ...state, bones };
}

export type ReparentCheck = { ok: true } | { ok: false; reason: string };

/** Memeriksa apakah `id` boleh dipindah ke `newParentId` (null = akar) tanpa mengubah apa pun. */
export function canReparent(bones: readonly Bone[], id: string, newParentId: string | null): ReparentCheck {
  if (!boneById(bones, id)) return { ok: false, reason: 'Bone tidak ditemukan.' };
  if (newParentId === null) return { ok: true };
  if (!boneById(bones, newParentId)) return { ok: false, reason: 'Induk baru tidak ditemukan.' };
  if (newParentId === id) return { ok: false, reason: 'Bone tidak bisa menjadi induk dirinya sendiri.' };
  if (descendantsOf(bones, id).has(newParentId)) return { ok: false, reason: 'Keturunan tidak bisa menjadi induk (membuat siklus).' };
  if (boneById(bones, id)!.parentId === newParentId) return { ok: false, reason: 'Induk sudah sama.' };
  return { ok: true };
}

/**
 * Mengganti induk bone dengan mempertahankan posisi dan rotasi dunia (rest).
 * Menolak bila induk baru adalah bone itu sendiri atau keturunannya (siklus).
 */
export function reparentBone(state: RigState, id: string, newParentId: string | null): RigState {
  const bone = boneById(state.bones, id);
  if (!bone) throw new RigError('Bone tidak ditemukan.');
  if (newParentId !== null) {
    if (!boneById(state.bones, newParentId)) throw new RigError('Induk baru tidak ditemukan.');
    if (newParentId === id || descendantsOf(state.bones, id).has(newParentId)) {
      throw new RigError('Induk tidak boleh berupa bone itu sendiri atau keturunannya (membuat siklus).');
    }
  }
  if (bone.parentId === newParentId) return state;
  const world = computeWorld(state.bones);
  const w = world.get(id)!;
  const local = localFromWorld(newParentId !== null ? world.get(newParentId)! : null, w.x, w.y, w.rot);
  const bones = state.bones.map((b) => (b.id === id ? { ...b, parentId: newParentId, ...local } : b));
  assertValidRig(bones, state.bindings);
  return { ...state, bones };
}

/**
 * Menghapus bone. Anak dipindah ke induk bone yang dihapus (pose dunia dipertahankan),
 * kecuali `withChildren` (seluruh keturunan ikut dihapus). Layer yang terikat dipindah ke induk
 * bone yang dihapus bila ada, atau dilepas.
 */
export function removeBone(state: RigState, id: string, withChildren = false): RigState {
  const bone = boneById(state.bones, id);
  if (!bone) throw new RigError('Bone tidak ditemukan.');
  const removed = new Set<string>([id]);
  if (withChildren) for (const d of descendantsOf(state.bones, id)) removed.add(d);
  const world = computeWorld(state.bones);
  const parentWorld = bone.parentId !== null ? world.get(bone.parentId)! : null;
  const bones: Bone[] = [];
  for (const b of state.bones) {
    if (removed.has(b.id)) continue;
    if (b.parentId === id) {
      const w = world.get(b.id)!;
      bones.push({ ...b, parentId: bone.parentId, ...localFromWorld(parentWorld, w.x, w.y, w.rot) });
    } else {
      bones.push(b);
    }
  }
  const bindings: Binding[] = [];
  for (const bd of state.bindings) {
    if (!removed.has(bd.boneId)) bindings.push(bd);
    else if (!withChildren && bd.boneId === id && bone.parentId !== null) bindings.push({ ...bd, boneId: bone.parentId });
  }
  assertValidRig(bones, bindings);
  return { bones, bindings };
}

/** Memindah asal (pivot) bone ke koordinat dunia; seluruh keturunan ikut bergeser. */
export function setBoneHeadWorld(state: RigState, id: string, wx: number, wy: number): RigState {
  const bone = boneById(state.bones, id);
  if (!bone) throw new RigError('Bone tidak ditemukan.');
  if (!finite(wx) || !finite(wy)) throw new RigError('Koordinat tidak valid.');
  const world = computeWorld(state.bones);
  const pw = bone.parentId !== null ? world.get(bone.parentId)! : null;
  const w = world.get(id)!;
  const local = localFromWorld(pw, wx, wy, w.rot);
  return updateBone(state, id, { x: local.x, y: local.y });
}

/**
 * Memindah ujung (endpoint) bone ke koordinat dunia: mengubah rotasi dan panjang.
 * Anak yang menempel pada ujung lama ikut menempel pada ujung baru.
 */
export function setBoneTipWorld(state: RigState, id: string, wx: number, wy: number): RigState {
  const bone = boneById(state.bones, id);
  if (!bone) throw new RigError('Bone tidak ditemukan.');
  if (!finite(wx) || !finite(wy)) throw new RigError('Koordinat tidak valid.');
  const world = computeWorld(state.bones);
  const w = world.get(id)!;
  const pw = bone.parentId !== null ? world.get(bone.parentId)! : null;
  const dx = wx - w.x;
  const dy = wy - w.y;
  const length = Math.max(MIN_LENGTH, Math.hypot(dx, dy));
  const rot = Math.hypot(dx, dy) < 1e-6 ? w.rot : Math.atan2(dy, dx);
  const rotation = localFromWorld(pw, w.x, w.y, rot).rotation;
  const bones = state.bones.map((b) => {
    if (b.id === id) return { ...b, rotation, length };
    if (b.parentId === id && Math.abs(b.x - bone.length) < 0.5 && Math.abs(b.y) < 0.5) return { ...b, x: length };
    return b;
  });
  assertValidRig(bones, state.bindings);
  return { ...state, bones };
}

/** Mengikat layer ke bone (atau melepas bila boneId null). Satu layer hanya punya satu ikatan. */
export function bindLayer(state: RigState, layerId: string, boneId: string | null): RigState {
  if (boneId !== null && !boneById(state.bones, boneId)) throw new RigError('Bone tidak ditemukan.');
  const rest = state.bindings.filter((b) => b.layerId !== layerId);
  return { ...state, bindings: boneId === null ? rest : [...rest, { layerId, boneId }] };
}

export function boundLayerIds(bindings: readonly Binding[], boneId: string): string[] {
  return bindings.filter((b) => b.boneId === boneId).map((b) => b.layerId);
}

/** Membuang ikatan ke layer yang sudah tidak ada. */
export function pruneBindings(bindings: readonly Binding[], layerIds: ReadonlySet<string>): Binding[] {
  return bindings.filter((b) => layerIds.has(b.layerId));
}

/**
 * Menerapkan pose ke layer yang terikat (rigid): setiap titik layer mengikuti perubahan
 * transformasi bone dari rest ke pose. Layer tanpa ikatan tidak berubah.
 */
export function applyPose(layers: readonly Layer[], state: RigState, pose: Pose): Layer[] {
  const rest = computeWorld(state.bones);
  const posed = computeWorld(state.bones, pose);
  const boneOf = new Map(state.bindings.map((b) => [b.layerId, b.boneId]));
  return layers.map((l) => {
    const bid = boneOf.get(l.id);
    const r = bid ? rest.get(bid) : undefined;
    const p = bid ? posed.get(bid) : undefined;
    if (!r || !p) return l;
    const d = p.rot - r.rot;
    if (Math.abs(d) < 1e-12 && Math.abs(p.x - r.x) < 1e-9 && Math.abs(p.y - r.y) < 1e-9) return l;
    const c = Math.cos(d);
    const s = Math.sin(d);
    const ox = l.x - r.x;
    const oy = l.y - r.y;
    return { ...l, x: p.x + c * ox - s * oy, y: p.y + s * ox + c * oy, rotation: l.rotation + d };
  });
}
