// Physics ringan: pegas-peredam (pendulum) per bone rambut/aksesori yang "tertinggal" saat bone induk
// bergerak. Murni dan deterministik: waktu = delta time dari scheduler, langkah simulasi tetap.
//
// - Hanya menambah delta rotasi runtime (Pose); rest pose, pivot, hirarki, dan binding tidak berubah.
// - Total rotasi (pose lain + physics) tetap dibatasi batas rotasi bone.
// - Bone badan utama (kepala, leher, dada, perut, pinggang) tidak pernah disimulasikan.
// - Tanpa bone rambut/aksesori: tidak melakukan apa pun dan tidak error.

import { DEG, computeWorld, type Bone, type BoneRole, type Pose } from '../rig';
import { clamp } from './types';

export const PHYSICS_ROLES: readonly BoneRole[] = ['hair', 'accessory', 'custom'];
/** peran yang aktif secara bawaan (custom harus dinyalakan pengguna) */
export const DEFAULT_ON_ROLES: readonly BoneRole[] = ['hair', 'accessory'];

export interface PhysicsParams {
  enabled: boolean;
  /** 0..1.5 pengali keluaran */
  intensity: number;
  stiffness: number;
  damping: number;
  gravity: number;
  inertia: number;
  /** langkah simulasi (detik) */
  step: number;
  maxSubsteps: number;
  /** peran yang boleh disimulasikan pada profil ini */
  roles: readonly BoneRole[];
  /** id bone -> aktif/tidak (tanpa entri = bawaan peran) */
  bones: Record<string, boolean>;
  /** pengali kekuatan per kelompok rambut (tanpa = 1) */
  groups?: GroupScale;
}

/** Kelompok rambut: kekuatan gerak dapat diatur per kelompok (nama bone menentukan kelompok). */
export const HAIR_GROUPS = ['depan', 'samping', 'belakang', 'lain'] as const;
export type HairGroup = (typeof HAIR_GROUPS)[number];
export const HAIR_GROUP_LABELS: Record<HairGroup, string> = { depan: 'Rambut depan (poni)', samping: 'Rambut samping', belakang: 'Rambut belakang / kuncir', lain: 'Lainnya (aksesori, kustom)' };
export type GroupScale = Record<HairGroup, number>;
export const DEFAULT_GROUP_SCALE: GroupScale = { depan: 1, samping: 1, belakang: 1, lain: 1 };

const GROUP_WORDS: Array<[HairGroup, RegExp]> = [
  ['depan', /depan|front|poni|bang|fringe/i],
  ['samping', /samping|side|sisi/i],
  ['belakang', /belakang|back|ekor|tail|kuncir|ponytail|kepang|braid/i],
];

/** Kelompok sebuah bone dari namanya; bone non-rambut selalu 'lain'. */
export function hairGroupOf(b: Pick<Bone, 'name' | 'role'>): HairGroup {
  if (b.role !== 'hair') return 'lain';
  for (const [g, re] of GROUP_WORDS) if (re.test(b.name)) return g;
  return 'lain';
}

export function eligibleBones(bones: readonly Bone[]): Bone[] {
  return bones.filter((b) => PHYSICS_ROLES.includes(b.role));
}

export function isBoneEnabled(b: Bone, p: Pick<PhysicsParams, 'bones' | 'roles'>): boolean {
  if (!PHYSICS_ROLES.includes(b.role) || !p.roles.includes(b.role)) return false;
  return p.bones[b.id] ?? DEFAULT_ON_ROLES.includes(b.role);
}

interface Node {
  bone: Bone;
  theta: number;
  prevTheta: number;
  omega: number;
}

const ACC_MAX = 6000; // px/s^2
const ALPHA_MAX = 400; // rad/s^2
const OMEGA_MAX = 40; // rad/s
const FALLBACK_LIMIT = 40 * DEG;
const EPS = 1e-4;

export class PhysicsSim {
  params: PhysicsParams = { enabled: true, intensity: 1, stiffness: 0.5, damping: 0.45, gravity: 0.3, inertia: 0.8, step: 1 / 60, maxSubsteps: 4, roles: DEFAULT_ON_ROLES, bones: {} };
  private bones: readonly Bone[] = [];
  private nodes: Node[] = [];
  private acc = 0;
  private gain = 0;
  private drive = new Map<string, { px: number; py: number; vx: number; vy: number; ax: number; ay: number; ang: number; angV: number; angA: number }>();
  private hasDrive = false;
  /** jumlah langkah simulasi yang dijalankan (metrik) */
  steps = 0;

  setParams(p: PhysicsParams): void {
    this.params = p;
    this.rebuild();
  }
  setRig(bones: readonly Bone[]): void {
    this.bones = bones;
    this.rebuild();
  }

  private rebuild(): void {
    const keep = new Map(this.nodes.map((n) => [n.bone.id, n]));
    const order = topo(this.bones);
    this.nodes = order
      .filter((b) => isBoneEnabled(b, this.params))
      .map((b) => {
        const old = keep.get(b.id);
        return old ? { ...old, bone: b } : { bone: b, theta: 0, prevTheta: 0, omega: 0 };
      });
    this.drive.clear();
    this.hasDrive = false;
  }

  /** Menghapus semua gerak (mis. setelah tab kembali aktif atau ganti rig). */
  reset(): void {
    for (const n of this.nodes) {
      n.theta = 0;
      n.prevTheta = 0;
      n.omega = 0;
    }
    this.acc = 0;
    this.drive.clear();
    this.hasDrive = false;
  }

  /** Hindari lonjakan: panggil saat dt besar/tab kembali; kecepatan dibuang, posisi dipertahankan. */
  resync(): void {
    for (const n of this.nodes) n.omega = 0;
    this.drive.clear();
    this.hasDrive = false;
    this.acc = 0;
  }

  get boneCount(): number {
    return this.nodes.length;
  }

  /** True selama masih ada gerak/energi (scheduler boleh tidur setelah semuanya diam dan tak ada penggerak). */
  isMoving(): boolean {
    if (this.nodes.length === 0) return false;
    const target = this.params.enabled ? Math.min(this.params.intensity, 1.5) : 0;
    if (Math.abs(this.gain - target) > 1e-3 && (this.params.enabled || this.gain > EPS)) return true;
    return this.nodes.some((n) => Math.abs(n.theta) > EPS || Math.abs(n.omega) > 1e-3);
  }

  /**
   * Memajukan simulasi dt detik. `pose`/`offsets` = gerakan bone lain (tracking+animasi) pada frame ini.
   * Mengembalikan delta rotasi physics per bone (tambahkan ke pose, lalu clamp oleh rig).
   */
  step(dtRaw: number, pose: Pose, offsets: Record<string, { dx: number; dy: number }>): Pose {
    const out: Pose = {};
    if (this.nodes.length === 0) return out;
    const P = this.params;
    const dt = clamp(Number.isFinite(dtRaw) ? dtRaw : 0, 0, 0.1);
    this.gain += clamp((P.enabled ? Math.min(P.intensity, 1.5) : 0) - this.gain, -dt / 0.25, dt / 0.25);
    if (!P.enabled && this.gain <= EPS) {
      for (const n of this.nodes) {
        n.theta = n.prevTheta = n.omega = 0;
      }
      return out;
    }

    // ---- penggerak: posisi pivot dunia dan sudut induk (per frame) ----
    const full: Pose = { ...pose };
    for (const n of this.nodes) full[n.bone.id] = (full[n.bone.id] ?? 0) + n.theta;
    const world = computeWorld(this.bones, full);
    const byId = new Map(this.bones.map((b) => [b.id, b]));
    const shiftOf = (id: string) => {
      let sx = 0;
      let sy = 0;
      let cur: Bone | undefined = byId.get(id);
      let guard = 0;
      while (cur && guard++ < 300) {
        const o = offsets[cur.id];
        if (o) {
          sx += o.dx;
          sy += o.dy;
        }
        cur = cur.parentId !== null ? byId.get(cur.parentId) : undefined;
      }
      return { sx, sy };
    };
    const drv = new Map<string, { ax: number; ay: number; alpha: number; psi: number }>();
    for (const n of this.nodes) {
      const w = world.get(n.bone.id);
      if (!w) continue;
      const sh = shiftOf(n.bone.id);
      const px = w.x + sh.sx;
      const py = w.y + sh.sy;
      const parent = n.bone.parentId !== null ? world.get(n.bone.parentId) : undefined;
      const ang = parent ? parent.rot : 0;
      const prev = this.drive.get(n.bone.id);
      let ax = 0;
      let ay = 0;
      let alpha = 0;
      if (prev && this.hasDrive && dt > 1e-4) {
        const vx = (px - prev.px) / dt;
        const vy = (py - prev.py) / dt;
        const angV = (ang - prev.ang) / dt;
        // sedikit low-pass agar derau pengukuran tidak menjadi percepatan palsu
        const f = 1 - Math.exp(-dt / 0.025); // low-pass berbasis waktu: tidak bergantung pada FPS render
        ax = clamp(prev.ax + (((vx - prev.vx) / dt) - prev.ax) * f, -ACC_MAX, ACC_MAX);
        ay = clamp(prev.ay + (((vy - prev.vy) / dt) - prev.ay) * f, -ACC_MAX, ACC_MAX);
        alpha = clamp(prev.angA + (((angV - prev.angV) / dt) - prev.angA) * f, -ALPHA_MAX, ALPHA_MAX);
        this.drive.set(n.bone.id, { px, py, vx, vy, ax, ay, ang, angV, angA: alpha });
      } else if (dt > 1e-4 || !prev) {
        this.drive.set(n.bone.id, { px, py, vx: 0, vy: 0, ax: 0, ay: 0, ang, angV: 0, angA: 0 });
      }
      drv.set(n.bone.id, { ax, ay, alpha, psi: w.rot });
    }
    this.hasDrive = true;

    // ---- langkah tetap dengan batas substep ----
    const h = P.step;
    this.acc = Math.min(this.acc + dt, h * P.maxSubsteps);
    const k = 10 + clamp(P.stiffness, 0, 1) * 190;
    const zeta = 0.08 + clamp(P.damping, 0, 1) * 1.0;
    const c = 2 * zeta * Math.sqrt(k);
    const g = clamp(P.gravity, 0, 1) * 900;
    while (this.acc >= h) {
      this.acc -= h;
      this.steps++;
      for (const n of this.nodes) {
        const d = drv.get(n.bone.id);
        if (!d) continue;
        n.prevTheta = n.theta;
        const L = Math.max(n.bone.length, 20);
        const px = -Math.sin(d.psi);
        const py = Math.cos(d.psi);
        const force = -d.ax * px - d.ay * py;
        const acc = -k * n.theta - c * n.omega + (P.inertia * force) / L + (g * py) / L - P.inertia * d.alpha;
        n.omega = clamp(n.omega + acc * h, -OMEGA_MAX, OMEGA_MAX);
        n.theta += n.omega * h;
        // batas rotasi: total (pose lain + physics) tidak boleh melewati limit bone
        const base = pose[n.bone.id] ?? 0;
        const lo = n.bone.limitOn ? n.bone.limitMin - base : -FALLBACK_LIMIT;
        const hi = n.bone.limitOn ? n.bone.limitMax - base : FALLBACK_LIMIT;
        if (n.theta > hi) {
          n.theta = hi;
          if (n.omega > 0) n.omega = 0;
        } else if (n.theta < lo) {
          n.theta = lo;
          if (n.omega < 0) n.omega = 0;
        }
        if (!Number.isFinite(n.theta) || !Number.isFinite(n.omega)) {
          n.theta = n.prevTheta = n.omega = 0;
        }
      }
    }

    // ---- keluaran: interpolasi antar langkah agar halus pada frame rate berbeda ----
    const alphaMix = this.acc / h;
    for (const n of this.nodes) {
      const v = (n.prevTheta + (n.theta - n.prevTheta) * alphaMix) * this.gain * (P.groups?.[hairGroupOf(n.bone)] ?? 1);
      if (Math.abs(v) > 1e-6) out[n.bone.id] = v;
    }
    return out;
  }
}

/** Urutan induk-sebelum-anak untuk bone yang diberikan (aman terhadap data rusak). */
function topo(bones: readonly Bone[]): Bone[] {
  const ids = new Set(bones.map((b) => b.id));
  const seen = new Set<string>();
  const out: Bone[] = [];
  const visit = (b: Bone, depth: number) => {
    if (seen.has(b.id) || depth > 300) return;
    seen.add(b.id);
    out.push(b);
    for (const c of bones) if (c.parentId === b.id) visit(c, depth + 1);
  };
  for (const b of bones) if (b.parentId === null || !ids.has(b.parentId)) visit(b, 0);
  return out;
}
