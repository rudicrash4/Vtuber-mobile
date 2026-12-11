// Template kerangka bawaan. Template hanya titik awal: semua bone, posisi, panjang, dan batasnya
// dapat diubah, dan rig dapat dibuat dari nol tanpa template. Proporsi mengikuti bingkai karakter
// (hasil pengukuran rakitan), bukan angka tetap.

import { DEG, makeBone, type Bone, type BoneRole } from './rig';

/** Bingkai karakter di koordinat dunia: titik tengah horizontal serta batas atas dan bawah. */
export interface Frame {
  cx: number;
  top: number;
  bottom: number;
}

export interface TemplateDef {
  id: string;
  label: string;
  description: string;
  build(frame: Frame, nextId: () => string): Bone[];
}

export const DEFAULT_FRAME: Frame = { cx: 0, top: -300, bottom: 300 };

interface ChainSpec {
  role: BoneRole;
  name: string;
  /** panjang sebagai pecahan tinggi bingkai */
  len: number;
  limit: number;
}

const UP = -Math.PI / 2;
const DOWN_REL = Math.PI;

/** Rantai bone ke atas mulai dari asal (cx, startY); anak menempel pada ujung induk. */
function chain(specs: ChainSpec[], frame: Frame, startY: number, nextId: () => string): Bone[] {
  const H = Math.max(100, frame.bottom - frame.top);
  const out: Bone[] = [];
  let parent: Bone | null = null;
  for (const s of specs) {
    const bone = makeBone({
      id: nextId(),
      name: s.name,
      role: s.role,
      parentId: parent ? parent.id : null,
      x: parent ? parent.length : frame.cx,
      y: parent ? 0 : startY,
      rotation: parent ? 0 : UP,
      length: Math.round(s.len * H),
      limitOn: true,
      limitMin: -s.limit * DEG,
      limitMax: s.limit * DEG,
    });
    out.push(bone);
    parent = bone;
  }
  return out;
}

function hairBones(head: Bone, frame: Frame, nextId: () => string): Bone[] {
  const H = Math.max(100, frame.bottom - frame.top);
  const spec: Array<{ name: string; x: number; y: number; len: number }> = [
    { name: 'Rambut belakang', x: 0.5, y: 0, len: 0.22 },
    { name: 'Rambut depan', x: 0.95, y: 0, len: 0.12 },
    { name: 'Rambut kiri', x: 0.7, y: -0.3, len: 0.18 },
    { name: 'Rambut kanan', x: 0.7, y: 0.3, len: 0.18 },
  ];
  return spec.map((s) =>
    makeBone({
      id: nextId(),
      name: s.name,
      role: 'hair',
      parentId: head.id,
      x: Math.round(s.x * head.length),
      y: Math.round(s.y * head.length),
      rotation: DOWN_REL,
      length: Math.round(s.len * H),
      limitOn: true,
      limitMin: -35 * DEG,
      limitMax: 35 * DEG,
    }),
  );
}

const FULL: ChainSpec[] = [
  { role: 'waist', name: 'Pinggang', len: 0.09, limit: 10 },
  { role: 'abdomen', name: 'Perut', len: 0.12, limit: 12 },
  { role: 'chest', name: 'Dada', len: 0.15, limit: 15 },
  { role: 'neck', name: 'Leher', len: 0.07, limit: 30 },
  { role: 'head', name: 'Kepala', len: 0.3, limit: 35 },
];

export const TEMPLATES: readonly TemplateDef[] = [
  {
    id: 'tubuh-penuh',
    label: 'Tubuh: pinggang sampai kepala',
    description: 'Pinggang, Perut, Dada, Leher, Kepala. Struktur dasar yang disarankan.',
    build: (frame, nextId) => chain(FULL, frame, frame.top + 0.86 * Math.max(100, frame.bottom - frame.top), nextId),
  },
  {
    id: 'tubuh-rambut',
    label: 'Tubuh + rambut',
    description: 'Struktur dasar ditambah empat bone rambut (belakang, depan, kiri, kanan) di bawah Kepala.',
    build(frame, nextId) {
      const body = chain(FULL, frame, frame.top + 0.86 * Math.max(100, frame.bottom - frame.top), nextId);
      return [...body, ...hairBones(body[body.length - 1], frame, nextId)];
    },
  },
  {
    id: 'setengah-badan',
    label: 'Setengah badan: dada sampai kepala',
    description: 'Untuk avatar setengah badan: Dada, Leher, Kepala.',
    build: (frame, nextId) =>
      chain(
        [
          { role: 'chest', name: 'Dada', len: 0.2, limit: 15 },
          { role: 'neck', name: 'Leher', len: 0.09, limit: 30 },
          { role: 'head', name: 'Kepala', len: 0.4, limit: 35 },
        ],
        frame,
        frame.top + 0.9 * Math.max(100, frame.bottom - frame.top),
        nextId,
      ),
  },
  {
    id: 'kepala-saja',
    label: 'Kepala saja: leher dan kepala',
    description: 'Untuk avatar yang hanya menampilkan kepala: Leher, Kepala.',
    build: (frame, nextId) =>
      chain(
        [
          { role: 'neck', name: 'Leher', len: 0.12, limit: 30 },
          { role: 'head', name: 'Kepala', len: 0.6, limit: 35 },
        ],
        frame,
        frame.top + 0.95 * Math.max(100, frame.bottom - frame.top),
        nextId,
      ),
  },
];

export function templateById(id: string): TemplateDef | undefined {
  return TEMPLATES.find((t) => t.id === id);
}
