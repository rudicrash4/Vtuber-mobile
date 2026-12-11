// Auto-rig: membuat DRAFT rig dari kategori sprite pada rakitan. Hasilnya selalu dapat diedit manual.
// Tidak menebak anatomi dari bentuk gambar; hanya memakai kategori (slot) yang ditetapkan pengguna.

import type { Rect } from './geometry';
import {
  DEG,
  MIN_LENGTH,
  ROLE_LABELS,
  localFromWorld,
  makeBone,
  uniqueBoneName,
  type Binding,
  type Bone,
  type BoneRole,
  type BoneWorld,
} from './rig';

export interface AutoLayer {
  id: string;
  name: string;
  /** id kategori bagian (lihat categories.ts) */
  category: string;
  /** kotak pembatas layer di dunia pada kondisi rest */
  bounds: Rect;
}

export interface AutoRigReport {
  /** peran bone tubuh yang dibuat */
  bodyRoles: BoneRole[];
  /** peran tubuh yang tidak punya sprite (slot kosong, tidak masalah) */
  missingRoles: BoneRole[];
  hairBones: number;
  accessoryBones: number;
  faceBound: number;
  /** id layer yang tidak terikat ke bone mana pun */
  unbound: string[];
}

export interface AutoRigResult {
  bones: Bone[];
  bindings: Binding[];
  report: AutoRigReport;
}

const BODY_CHAIN: Array<{ category: string; role: BoneRole; limit: number }> = [
  { category: 'waist', role: 'waist', limit: 10 },
  { category: 'abdomen', role: 'abdomen', limit: 12 },
  { category: 'chest', role: 'chest', limit: 15 },
  { category: 'neck', role: 'neck', limit: 30 },
  { category: 'head', role: 'head', limit: 35 },
];
const FACE = new Set(['eyes', 'pupils', 'eyebrows', 'mouth']);
const HANGING: Record<string, { role: BoneRole; label: string; limit: number }> = {
  hair_back: { role: 'hair', label: 'Rambut belakang', limit: 35 },
  hair_front: { role: 'hair', label: 'Rambut depan', limit: 35 },
  hair_side: { role: 'hair', label: 'Rambut samping', limit: 35 },
  accessory: { role: 'accessory', label: 'Aksesori', limit: 25 },
};

function unionBounds(rs: Rect[]): Rect {
  const x1 = Math.min(...rs.map((r) => r.x));
  const y1 = Math.min(...rs.map((r) => r.y));
  const x2 = Math.max(...rs.map((r) => r.x + r.w));
  const y2 = Math.max(...rs.map((r) => r.y + r.h));
  return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
}

function worldOf(x: number, y: number, rot: number, length: number): BoneWorld {
  return { x, y, rot, tipX: x + length * Math.cos(rot), tipY: y + length * Math.sin(rot) };
}

export function autoRig(layers: readonly AutoLayer[], nextId: () => string): AutoRigResult {
  const bones: Bone[] = [];
  const worlds = new Map<string, BoneWorld>();
  const bindings: Binding[] = [];
  const bound = new Set<string>();
  const byCat = new Map<string, AutoLayer[]>();
  for (const l of layers) byCat.set(l.category, [...(byCat.get(l.category) ?? []), l]);

  const place = (
    name: string,
    role: BoneRole,
    parent: Bone | null,
    ox: number,
    oy: number,
    tx: number,
    ty: number,
    limit: number,
  ): Bone => {
    const dist = Math.hypot(tx - ox, ty - oy);
    const length = Math.max(MIN_LENGTH, Math.round(dist));
    const rot = dist < 1e-6 ? -Math.PI / 2 : Math.atan2(ty - oy, tx - ox);
    const local = localFromWorld(parent ? worlds.get(parent.id)! : null, ox, oy, rot);
    const bone = makeBone({
      id: nextId(),
      name: uniqueBoneName(bones, name),
      role,
      parentId: parent ? parent.id : null,
      x: local.x,
      y: local.y,
      rotation: local.rotation,
      length,
      limitOn: true,
      limitMin: -limit * DEG,
      limitMax: limit * DEG,
    });
    bones.push(bone);
    worlds.set(bone.id, worldOf(ox, oy, rot, length));
    return bone;
  };

  const bind = (layerId: string, bone: Bone) => {
    bindings.push({ layerId, boneId: bone.id });
    bound.add(layerId);
  };

  // 1) rantai tubuh: asal di tengah-bawah sprite, ujung mengarah ke asal bone berikutnya (atau tengah-atas)
  const present = BODY_CHAIN.filter((c) => (byCat.get(c.category)?.length ?? 0) > 0);
  const boxes = present.map((c) => unionBounds(byCat.get(c.category)!.map((l) => l.bounds)));
  let prev: Bone | null = null;
  const bodyBone = new Map<string, Bone>();
  present.forEach((c, i) => {
    const b = boxes[i];
    const ox = b.x + b.w / 2;
    const oy = b.y + b.h;
    const next = boxes[i + 1];
    const tx = next ? next.x + next.w / 2 : ox;
    const ty = next ? next.y + next.h : b.y;
    const bone = place(ROLE_LABELS[c.role], c.role, prev, ox, oy, tx, ty, c.limit);
    bodyBone.set(c.category, bone);
    for (const l of byCat.get(c.category)!) bind(l.id, bone);
    prev = bone;
  });
  const topBody: Bone | null = prev;
  const headBone = bodyBone.get('head') ?? topBody;

  // 2) rambut dan aksesori: satu bone per layer, menggantung dari bagian atas sprite
  let hairBones = 0;
  let accessoryBones = 0;
  for (const [cat, spec] of Object.entries(HANGING)) {
    for (const l of byCat.get(cat) ?? []) {
      const cx = l.bounds.x + l.bounds.w / 2;
      const bone = place(`${spec.label} ${l.name}`, spec.role, headBone, cx, l.bounds.y, cx, l.bounds.y + l.bounds.h, spec.limit);
      bind(l.id, bone);
      if (spec.role === 'hair') hairBones++;
      else accessoryBones++;
    }
  }

  // 3) detail wajah ikut bone kepala (atau bone tubuh tertinggi bila tidak ada kepala)
  let faceBound = 0;
  if (headBone) {
    for (const cat of FACE) {
      for (const l of byCat.get(cat) ?? []) {
        bind(l.id, headBone);
        faceBound++;
      }
    }
  }

  const bodyRoles = present.map((c) => c.role);
  const missingRoles = BODY_CHAIN.filter((c) => !present.includes(c)).map((c) => c.role);
  return {
    bones,
    bindings,
    report: {
      bodyRoles,
      missingRoles,
      hairBones,
      accessoryBones,
      faceBound,
      unbound: layers.filter((l) => !bound.has(l.id)).map((l) => l.id),
    },
  };
}

/**
 * Mengikat layer ke bone yang SUDAH ADA (mis. dari template) berdasarkan kategori:
 * badan mengikuti peran bone yang sama, detail wajah ke bone kepala, rambut ke bone rambut
 * (dicocokkan lewat kata kunci nama bila ada), aksesori ke bone aksesori. Kategori lain dibiarkan
 * tidak terikat. Hanya titik awal; pengguna dapat memperbaikinya.
 */
export function bindByCategory(layers: readonly AutoLayer[], bones: readonly Bone[]): Binding[] {
  const byRole = (role: BoneRole) => bones.filter((b) => b.role === role);
  const head = byRole('head')[0];
  const hair = byRole('hair');
  const accessory = byRole('accessory');
  const out: Binding[] = [];
  const pick = (list: Bone[], keywords: string[]): Bone | undefined =>
    list.find((b) => keywords.some((k) => b.name.toLowerCase().includes(k))) ?? list[0];

  for (const l of layers) {
    let target: Bone | undefined;
    const chain = BODY_CHAIN.find((c) => c.category === l.category);
    if (chain) target = byRole(chain.role)[0];
    else if (FACE.has(l.category)) target = head ?? byRole('neck')[0] ?? byRole('chest')[0];
    else if (l.category === 'hair_back') target = pick(hair, ['belakang', 'back']);
    else if (l.category === 'hair_front') target = pick(hair, ['depan', 'front']);
    else if (l.category === 'hair_side') {
      target = pick(hair, ['samping', 'side', 'kiri', 'kanan']);
    } else if (l.category === 'accessory') target = accessory[0];
    if (target) out.push({ layerId: l.id, boneId: target.id });
  }
  return out;
}
