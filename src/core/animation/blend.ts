// Penggabungan gerakan per kanal: tracking (diinterpolasi), animasi (add/fill), ekspresi, dan mulut.
//
// Prioritas (per kanal, bukan satu sumber menguasai seluruh avatar):
//   ekspresi/mulut : kunci manual > tracking > preset > idle/netral
//   kanal gerak    : tracking mengendalikan kanal yang sedang dilacak; animasi 'add' (napas, gestur preset)
//                    tetap ditambahkan; animasi 'fill' (idle, kedip otomatis) hanya mengisi kanal yang
//                    TIDAK dilacak (bobot mengalir halus agar tidak ada loncatan saat tracking hilang/pulih).
// Semua keluaran adalah pose runtime sementara; rig/layer tersimpan tidak pernah diubah.

import { clampDelta, type Pose } from '../rig';
import { BLUSH_WORDS, type LayerInfo, type LayerOverride, type RuntimePose } from '../tracking/mapper';
import type { PartKey } from '../tracking/settings';
import { defaultSettings as defaultTracking, type TrackingSettings } from '../tracking/settings';
import { NEUTRAL, type Expression, type MouthShape, type Normalized } from '../tracking/types';
import type { RigState } from '../rig';
import { CHANNEL_GROUP, clamp, type AnimFrame, type AnimValues } from './types';

// ---------- interpolasi tracking ----------

const NKEYS = Object.keys(NEUTRAL) as (keyof Normalized)[];

/**
 * Menginterpolasi nilai tracking di antara pembaruan inferensi (mis. ~11 Hz) pada kecepatan render.
 * Pegas kritis (tanpa overshoot): halus, tidak menunggu inferensi berikutnya, dan tidak menambah data palsu —
 * hanya menghaluskan menuju hasil terbaru.
 */
export class TrackSmoother {
  value: Normalized = { ...NEUTRAL };
  private vel: Record<string, number> = {};
  private lastStamp = -Infinity;
  /** perkiraan interval antar pembaruan tracking (detik), diukur dari stempel waktu nyata */
  interval = 0.09;

  reset(to: Normalized = NEUTRAL): void {
    this.value = { ...to };
    this.vel = {};
    this.lastStamp = -Infinity;
  }

  update(target: Normalized, dt: number, stampMs: number, enabled = true): Normalized {
    if (stampMs !== this.lastStamp && Number.isFinite(stampMs)) {
      if (Number.isFinite(this.lastStamp)) {
        const iv = clamp((stampMs - this.lastStamp) / 1000, 0.016, 0.4);
        this.interval += (iv - this.interval) * 0.3;
      }
      this.lastStamp = stampMs;
    }
    if (!enabled || dt <= 0) {
      if (!enabled) this.reset(target);
      return this.value;
    }
    const base = clamp(this.interval * 0.85, 0.03, 0.2);
    for (const k of NKEYS) {
      const ts = k === 'eyeOpenL' || k === 'eyeOpenR' ? Math.max(base * 0.4, 0.02) : base;
      const omega = 2 / ts;
      const x = omega * dt;
      const e = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
      const cur = this.value[k];
      const change = cur - target[k];
      const v = this.vel[k] ?? 0;
      const tmp = (v + omega * change) * dt;
      this.vel[k] = (v - omega * tmp) * e;
      this.value[k] = target[k] + (change + tmp) * e;
      // sisa yang tak terlihat: tempel tepat pada target agar avatar kembali persis ke pose netral
      if (Math.abs(this.value[k] - target[k]) < 1e-3 && Math.abs(this.vel[k]) < 1e-2) {
        this.value[k] = target[k];
        this.vel[k] = 0;
      }
    }
    return this.value;
  }

  converged(target: Normalized): boolean {
    return NKEYS.every((k) => Math.abs(this.value[k] - target[k]) < 1e-3 && Math.abs(this.vel[k] ?? 0) < 1e-2);
  }
}

// ---------- bobot "isi kanal" ----------

/** Bobot animasi 'fill' per kelompok (1 = tidak dilacak, animasi mengisi; 0 = sepenuhnya dilacak). */
export class FillWeights {
  face = 1;
  body = 1;
  update(faceLive: boolean, bodyLive: boolean, dt: number, seconds = 0.4): void {
    const step = dt / seconds;
    this.face += clamp((faceLive ? 0 : 1) - this.face, -step, step);
    this.body += clamp((bodyLive ? 0 : 1) - this.body, -step, step);
  }
  settled(faceLive: boolean, bodyLive: boolean): boolean {
    return Math.abs(this.face - (faceLive ? 0 : 1)) < 1e-3 && Math.abs(this.body - (bodyLive ? 0 : 1)) < 1e-3;
  }
}

// ---------- ekspresi ----------

/** Pengaruh tiap ekspresi pada kanal wajah/kepala (hanya dari sumber manual/preset). Tidak mengarang sprite. */
export const EXPRESSION_PROFILE: Record<Expression, { v: AnimValues; mouth: MouthShape | null }> = {
  netral: { v: {}, mouth: null },
  // Fase 6.3: ekspresi mengatur beberapa parameter wajah sekaligus (alis, mata, pupil, mulut). Pupil tetap
  // stabil (pada senang) atau berubah ukuran saja (terkejut/marah/sedih); posisi pupil tidak disentuh.
  senang: { v: { brow: 0.25, smile: 0.6, roll: 0.03, eyeSquint: 0.25, eyeSmile: 0.5, browAngle: -0.1 }, mouth: 'senyum' },
  sedih: { v: { brow: -0.25, browAngle: -0.7, eyeAngle: -0.4, eyeOpen: -0.12, gazeY: 0.15, headY: 0.06, pitch: 0.1, pupilSize: 0.2 }, mouth: 'sedih' },
  terkejut: { v: { brow: 0.9, mouthOpen: 0.5, pitch: -0.08, eyeSquint: -0.7, pupilSize: 0.6 }, mouth: 'sedang' },
  marah: { v: { brow: -0.5, browAngle: 0.85, pitch: 0.06, eyeSquint: 0.35, eyeAngle: 0.5, pupilSize: -0.3 }, mouth: 'kecil' },
  merona: { v: { smile: 0.25, gazeY: 0.12, headY: 0.03, eyeSmile: 0.2 }, mouth: 'kecil' },
};

export type ExpressionSource = 'manual' | 'tracking' | 'preset' | 'none';

export interface ExpressionInput {
  manual: Expression | 'auto';
  /** kunci ekspresi dari halaman Lacak (pipeline) */
  trackLocked: boolean;
  trackValue: Expression;
  faceLive: boolean;
  preset: AnimFrame['expression'];
}

/** Prioritas: kunci manual > tracking (ekspresi terdeteksi/terkunci) > preset > netral. */
export function resolveExpression(i: ExpressionInput): { value: Expression; source: ExpressionSource; presetWeight: number } {
  if (i.manual !== 'auto') return { value: i.manual, source: 'manual', presetWeight: 1 };
  if (i.trackLocked) return { value: i.trackValue, source: 'tracking', presetWeight: 1 };
  if (i.faceLive && i.trackValue !== 'netral') return { value: i.trackValue, source: 'tracking', presetWeight: 1 };
  if (i.preset && i.preset.weight > 0.01) return { value: i.preset.value, source: 'preset', presetWeight: i.preset.weight };
  return { value: 'netral', source: 'none', presetWeight: 0 };
}

/** Transisi ekspresi: memudar keluar ekspresi lama lalu masuk yang baru (tanpa lompatan visual). */
export class ExpressionBlender {
  shown: Expression = 'netral';
  mix = 0;
  update(target: Expression, targetMix: number, dt: number, transition: number): void {
    const rate = dt / Math.max(transition, 0.03);
    if (target === this.shown) {
      this.mix += clamp(targetMix - this.mix, -rate, rate);
      return;
    }
    // ekspresi berganti: pudar ke 0 dulu, lalu masuk yang baru
    this.mix -= rate;
    if (this.mix <= 0) {
      this.mix = 0;
      this.shown = target;
    }
  }
  settled(target: Expression, targetMix: number): boolean {
    return this.shown === target && Math.abs(this.mix - targetMix) < 1e-3;
  }
}

const EXPR_WORDS: Record<Exclude<Expression, 'netral' | 'merona'>, RegExp> = {
  senang: /senang|happy|gembira/i,
  sedih: /sedih|sad/i,
  terkejut: /terkejut|kaget|surprise/i,
  marah: /marah|angry|kesal/i,
};

/** Layer non-mulut yang namanya menandakan sprite ekspresi (merona ditangani mapper lewat BLUSH_WORDS). */
export function expressionLayerIds(layers: readonly LayerInfo[]): Map<string, Expression> {
  const out = new Map<string, Expression>();
  for (const l of layers) {
    if (l.category === 'mouth' || BLUSH_WORDS.test(l.name)) continue;
    for (const [e, re] of Object.entries(EXPR_WORDS)) if (re.test(l.name)) out.set(l.id, e as Expression);
  }
  return out;
}

/** Apakah proyek punya sprite khusus untuk ekspresi ini? (untuk peringatan di UI) */
export function hasExpressionSprite(layers: readonly LayerInfo[], e: Expression): boolean {
  if (e === 'netral') return true;
  if (e === 'merona') return layers.some((l) => BLUSH_WORDS.test(l.name));
  return [...expressionLayerIds(layers).values()].includes(e);
}

// ---------- mulut ----------

export interface MouthInput {
  manual: MouthShape | 'auto';
  trackMouth: MouthShape;
  faceLive: boolean;
  preset: MouthShape | null;
  expression: Expression;
  /** bentuk dari level mikrofon (null/undefined = mikrofon mati atau diam) */
  mic?: MouthShape | null;
}

/** Peringkat bukaan untuk membandingkan sumber (tracking vs mikrofon). Bentuk non-bukaan (senyum/sedih) = 0. */
const OPEN_RANK: Partial<Record<MouthShape, number>> = { tutup: 0, kecil: 1, sedang: 2, lebar: 3 };

export function resolveMouth(i: MouthInput): MouthShape {
  if (i.manual !== 'auto') return i.manual; // manual selalu menang (termasuk atas mikrofon)
  let base: MouthShape;
  if (i.faceLive) base = i.trackMouth === 'tutup' && i.expression === 'senang' ? 'senyum' : i.trackMouth === 'tutup' && i.expression === 'sedih' ? 'sedih' : i.trackMouth;
  else if (i.preset) base = i.preset;
  else base = EXPRESSION_PROFILE[i.expression].mouth ?? 'tutup';
  // mikrofon hanya MEMBUKA mulut: dipakai bila bukaannya lebih besar dari sumber lain
  if (i.mic && (OPEN_RANK[i.mic] ?? 0) > (OPEN_RANK[base] ?? 0)) return i.mic;
  return base;
}

/**
 * Crossfade antar sprite mulut: sprite masuk menguat, sprite keluar melemah dalam ~100 ms, sehingga
 * pergantian tidak berkedip. Murni: tidak menyentuh DOM.
 */
export class MouthFader {
  readonly weights = new Map<string, number>();
  constructor(private readonly duration = 0.1) {}
  update(ids: readonly string[], chosen: string | undefined, dt: number): ReadonlyMap<string, number> {
    const step = this.duration > 0 ? Math.max(0, dt) / this.duration : 1;
    for (const k of [...this.weights.keys()]) if (!ids.includes(k)) this.weights.delete(k);
    // tanpa riwayat: langsung ke sprite terpilih (tidak memudar dari kosong saat pertama kali tampil)
    const fresh = this.weights.size === 0;
    for (const id of ids) {
      const target = id === chosen ? 1 : 0;
      const cur = this.weights.get(id) ?? (fresh ? target : 0);
      this.weights.set(id, cur < target ? Math.min(target, cur + step) : Math.max(target, cur - step));
    }
    return this.weights;
  }
  settled(ids: readonly string[], chosen: string | undefined): boolean {
    return ids.every((id) => (this.weights.get(id) ?? 0) === (id === chosen ? 1 : 0));
  }
}

/** Menahan bentuk mulut minimal beberapa milidetik agar sprite tidak berkedip saat nilai di ambang. */
export class MouthSelector {
  current: MouthShape = 'tutup';
  private pending: MouthShape | null = null;
  private timer = 0;
  constructor(private readonly dwell = 0.08) {}
  update(candidate: MouthShape, dt: number, immediate = false): MouthShape {
    if (candidate === this.current) {
      this.pending = null;
      return this.current;
    }
    if (immediate) {
      this.current = candidate;
      this.pending = null;
      return candidate;
    }
    if (this.pending !== candidate) {
      this.pending = candidate;
      this.timer = 0;
    }
    this.timer += dt;
    if (this.timer >= this.dwell) {
      this.current = candidate;
      this.pending = null;
    }
    return this.current;
  }
}

// ---------- animasi -> Normalized ----------

/** Kanal khusus Rig (tidak dilacak kamera): profil ekspresi tetap berlaku walau ekspresi berasal dari tracking. */
const RIG_ONLY: ReadonlySet<string> = new Set(['eyeSmile', 'eyeAngle', 'pupilSize', 'browAngle']);

export function animationNormalized(a: AnimFrame, fillW: { face: number; body: number }, profile: AnimValues, profileScale: number, rigScale = profileScale): Normalized {
  const n: Normalized = { ...NEUTRAL };
  const total = (ch: keyof AnimValues): number => {
    const g = CHANNEL_GROUP[ch];
    const w = g === 'face' ? fillW.face : fillW.body;
    return (a.add[ch] ?? 0) + (a.fill[ch] ?? 0) * w + (profile[ch] ?? 0) * (RIG_ONLY.has(ch) ? rigScale : profileScale);
  };
  n.roll = total('roll');
  n.yaw = total('yaw');
  n.pitch = total('pitch');
  n.headX = total('headX');
  n.headY = total('headY');
  n.gazeX = total('gazeX');
  n.gazeY = total('gazeY');
  n.brow = total('brow');
  n.eyeSquint = clamp(total('eyeSquint'), -1, 1);
  n.eyeSmile = clamp(total('eyeSmile'), 0, 1);
  n.eyeAngle = clamp(total('eyeAngle'), -1, 1);
  n.pupilSize = clamp(total('pupilSize'), -1, 1);
  n.browAngle = clamp(total('browAngle'), -1, 1);
  n.mouthOpen = clamp(total('mouthOpen'), 0, 1);
  n.smile = clamp(total('smile'), 0, 1);
  const eye = clamp(total('eyeOpen'), -1, 0);
  n.eyeOpenL = 1 + eye;
  n.eyeOpenR = 1 + eye;
  n.bodyX = total('bodyX');
  n.bodyY = total('bodyY');
  n.lean = total('lean');
  n.shoulderRoll = total('shoulderRoll');
  n.hipRoll = total('hipRoll');
  return n;
}

/** Pengaturan pemetaan untuk keluaran animasi: semua bagian aktif, sensitivitas 1 (intensitas diatur di sumber animasi). */
export function animationMapSettings(base: TrackingSettings = defaultTracking()): TrackingSettings {
  return {
    ...base,
    sensitivity: { global: 1, head: 1, eyes: 1, mouth: 1, body: 1 },
    range: 0.9,
    parts: { head: true, neck: true, chest: true, abdomen: true, waist: true, eyes: true, pupils: true, brows: true, mouth: true },
    mouthMap: {},
  };
}

// ---------- penggabungan runtime pose ----------

/**
 * Menggabungkan dua RuntimePose: rotasi dijumlah lalu dibatasi batas rotasi bone, offset dijumlah,
 * override layer: geser dijumlah, skala dikalikan, `visible` hanya dari `a` (tracking/ekspresi).
 */
export function mergeRuntime(a: RuntimePose, b: RuntimePose, rig: RigState): RuntimePose {
  const byId = new Map(rig.bones.map((x) => [x.id, x]));
  const pose: Pose = { ...a.pose };
  for (const [id, v] of Object.entries(b.pose)) {
    const bone = byId.get(id);
    pose[id] = (pose[id] ?? 0) + v;
    if (bone) pose[id] = clampDelta(bone, pose[id]);
  }
  const offsets: RuntimePose['offsets'] = {};
  for (const src of [a.offsets, b.offsets]) {
    for (const [id, o] of Object.entries(src)) {
      const cur = offsets[id] ?? { dx: 0, dy: 0 };
      offsets[id] = { dx: cur.dx + o.dx, dy: cur.dy + o.dy };
    }
  }
  const layers: Record<string, LayerOverride> = {};
  for (const [id, o] of Object.entries(a.layers)) layers[id] = { ...o };
  for (const [id, o] of Object.entries(b.layers)) {
    const cur = layers[id];
    if (!cur) {
      const { visible: _v, ...rest } = o;
      void _v;
      layers[id] = rest;
    } else {
      cur.dx += o.dx;
      cur.dy += o.dy;
      cur.sx *= o.sx;
      cur.sy *= o.sy;
    }
  }
  return { pose, offsets, layers, mouth: a.mouth };
}

// ---------- gabungan kanal wajah (tracking + animasi) ----------

/**
 * Menggabungkan kanal wajah tracking (sudah dihaluskan) dengan kontribusi animasi/ekspresi menjadi SATU
 * `Normalized` untuk Face Rig. Sensitivitas dan saklar bagian hanya berlaku untuk tracking; animasi
 * memakai intensitasnya sendiri. Dengan satu masukan gabungan, batas pupil dan sudut kepala dihitung
 * pada nilai akhir (bukan dijumlah dari dua hasil terpisah yang bisa melampaui batas).
 */
export function combineFace(
  tn: Normalized,
  an: Normalized,
  sens: TrackingSettings['sensitivity'],
  on: Record<PartKey, boolean>,
  open: { L: number; R: number },
): Normalized {
  const gHead = sens.global * sens.head;
  const gEyes = sens.global * sens.eyes;
  const gMouth = sens.global * sens.mouth;
  const f: Normalized = { ...NEUTRAL };
  f.yaw = clamp((on.head ? tn.yaw * gHead : 0) + an.yaw, -1, 1);
  f.pitch = clamp((on.head ? tn.pitch * gHead : 0) + an.pitch, -1, 1);
  f.roll = clamp((on.head ? tn.roll * gHead : 0) + an.roll, -1, 1);
  f.gazeX = clamp((on.pupils ? tn.gazeX * gEyes : 0) + an.gazeX, -1, 1);
  f.gazeY = clamp((on.pupils ? tn.gazeY * gEyes : 0) + an.gazeY, -1, 1);
  f.brow = clamp((on.brows ? tn.brow * gEyes : 0) + an.brow, -1, 1);
  f.browTilt = on.brows ? clamp(tn.browTilt * gEyes, -1, 1) : 0;
  f.eyeSquint = clamp((on.eyes ? tn.eyeSquint * gEyes : 0) + an.eyeSquint, -1, 1);
  f.eyeSmile = an.eyeSmile;
  f.eyeAngle = an.eyeAngle;
  f.pupilSize = an.pupilSize;
  f.browAngle = an.browAngle;
  f.mouthOpen = clamp((on.mouth ? tn.mouthOpen * gMouth : 0) + an.mouthOpen, 0, 1);
  f.smile = clamp(tn.smile + an.smile, 0, 1);
  f.mouthWidth = tn.mouthWidth;
  f.eyeOpenL = clamp(Math.min(open.L, an.eyeOpenL), 0, 1);
  f.eyeOpenR = clamp(Math.min(open.R, an.eyeOpenR), 0, 1);
  return f;
}
