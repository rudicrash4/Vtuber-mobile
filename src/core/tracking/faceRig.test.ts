import { describe, expect, it } from 'vitest';
import type { Layer } from '../model';
import { DEG, makeBone, type Bone, type RigState } from '../rig';
import { EXPRESSION_PROFILE, combineFace } from '../animation/blend';
import { buildFaceIndex, mapFace, pupilScale, type LayerInfo } from './faceRig';
import { applyRuntime, mapPose, mapTracking, withFaceHierarchy } from './mapper';
import { defaultSettings, sanitizeSettings } from './settings';
import { NEUTRAL, type Normalized } from './types';

const bone = (id: string, role: Bone['role'], parent: string | null): Bone =>
  makeBone({ id, name: id, role, parentId: parent, x: 0, y: parent ? -50 : 400, rotation: -Math.PI / 2, length: 50, limitOn: false });
const rig = (bindFace = true): RigState => ({
  bones: [bone('waist', 'waist', null), bone('chest', 'chest', 'waist'), bone('neck', 'neck', 'chest'), bone('head', 'head', 'neck')],
  bindings: bindFace
    ? ['eyeL', 'eyeR', 'pupL', 'pupR', 'browL', 'browR', 'mouth', 'head'].map((l) => ({ layerId: `L-${l}`, boneId: 'head' }))
    : [{ layerId: 'L-head', boneId: 'head' }],
});
const L = (id: string, x: number, y: number): Layer => ({ id, partId: 'p', x, y, rotation: 0, scaleX: 1, scaleY: 1, pivotX: 10, pivotY: 10, opacity: 1, visible: true, locked: false, groupId: null });
const layers = (): Layer[] => [L('L-head', 0, 100), L('L-eyeL', -30, 90), L('L-eyeR', 30, 90), L('L-pupL', -30, 90), L('L-pupR', 30, 90), L('L-browL', -30, 70), L('L-browR', 30, 70), L('L-mouth', 0, 130)];
const infos = (): LayerInfo[] => [
  { id: 'L-head', category: 'head', name: 'kepala', x: 0, y: 100, w: 200, h: 200 },
  { id: 'L-eyeL', category: 'eyes', name: 'mata kiri', x: -30, y: 90, w: 40, h: 20 },
  { id: 'L-eyeR', category: 'eyes', name: 'mata kanan', x: 30, y: 90, w: 40, h: 20 },
  { id: 'L-pupL', category: 'pupils', name: 'pupil kiri', x: -30, y: 90, w: 12, h: 12 },
  { id: 'L-pupR', category: 'pupils', name: 'pupil kanan', x: 30, y: 90, w: 12, h: 12 },
  { id: 'L-browL', category: 'eyebrows', name: 'alis kiri', x: -30, y: 70, w: 36, h: 8 },
  { id: 'L-browR', category: 'eyebrows', name: 'alis kanan', x: 30, y: 70, w: 36, h: 8 },
  { id: 'L-mouth', category: 'mouth', name: 'mulut', x: 0, y: 130, w: 40, h: 20 },
];
const face = (n: Partial<Normalized>, s = defaultSettings()) => mapFace({ n: { ...NEUTRAL, ...n }, expression: 'netral', mouth: 'tutup', index: buildFaceIndex(infos()), settings: s });

describe('Eye Rig: pupil', () => {
  const info = new Map(infos().map((i) => [i.id, i]));
  /** kotak akhir layer (tanpa rotasi) setelah override */
  const box = (id: string, o: { dx: number; dy: number; sx: number; sy: number }) => {
    const i = info.get(id)!;
    return { x0: i.x + o.dx - (i.w * o.sx) / 2, x1: i.x + o.dx + (i.w * o.sx) / 2, y0: i.y + o.dy - (i.h * o.sy) / 2, y1: i.y + o.dy + (i.h * o.sy) / 2 };
  };
  it('pupil tidak pernah keluar dari area mata untuk semua arah pandang, ukuran, toleh, dan keterbukaan', () => {
    for (const gx of [-3, -1, -0.5, 0, 0.5, 1, 3]) for (const gy of [-3, -1, 0, 1, 3]) for (const ps of [-1, 0, 1]) for (const yaw of [-1, 0, 1]) for (const open of [0, 0.3, 1]) {
      const r = face({ gazeX: gx, gazeY: gy, pupilSize: ps, yaw, eyeOpenL: open, eyeOpenR: open });
      for (const [p, e] of [['L-pupL', 'L-eyeL'], ['L-pupR', 'L-eyeR']] as const) {
        const pb = box(p, r[p]);
        const eb = box(e, r[e]);
        const tol = 1e-6;
        expect(pb.x0).toBeGreaterThanOrEqual(eb.x0 - tol);
        expect(pb.x1).toBeLessThanOrEqual(eb.x1 + tol);
        expect(pb.y0).toBeGreaterThanOrEqual(eb.y0 - tol);
        expect(pb.y1).toBeLessThanOrEqual(eb.y1 + tol);
      }
    }
  });
  it('pandangan lurus = posisi netral (tanpa pergeseran), terpisah per mata', () => {
    const r = face({});
    expect(r['L-pupL'].dx).toBeCloseTo(0, 9);
    expect(r['L-pupL'].dy).toBeCloseTo(0, 9);
  });
  it('arah pandang digerakkan dan dibatasi (nilai ekstrem = nilai 1)', () => {
    const a = face({ gazeX: 1 })['L-pupL'].dx;
    const b = face({ gazeX: 9 })['L-pupL'].dx;
    expect(a).toBeGreaterThan(2);
    expect(b).toBeCloseTo(a, 6);
  });
  it('ukuran pupil: minimum, maksimum, halus dan kedua pupil tersinkron', () => {
    const s = defaultSettings();
    const small = face({ pupilSize: -1 })['L-pupL'].sx;
    const normal = face({ pupilSize: 0 })['L-pupL'].sx;
    const big = face({ pupilSize: 1 })['L-pupL'].sx;
    expect(small).toBeCloseTo(s.rig.eyes.pupil.min, 6);
    expect(normal).toBeCloseTo(1, 6);
    expect(big).toBeCloseTo(s.rig.eyes.pupil.max, 6);
    expect(face({ pupilSize: 0.5 })['L-pupR'].sx).toBeCloseTo(face({ pupilSize: 0.5 })['L-pupL'].sx, 9);
    expect(pupilScale(5, 0.7, 1.35)).toBeCloseTo(1.35, 9);
  });
  it('pengaturan manual: sinkron mengikuti satu nilai; tidak sinkron memisahkan pupil kanan', () => {
    const s = defaultSettings();
    s.rig.eyes.pupil.size = 0.5;
    s.rig.eyes.pupil.sizeR = -0.5;
    expect(face({}, s)['L-pupR'].sx).toBeCloseTo(face({}, s)['L-pupL'].sx, 9);
    s.rig.eyes.pupil.sync = false;
    const r = face({}, s);
    expect(r['L-pupR'].sx).toBeLessThan(r['L-pupL'].sx);
  });
  it('posisi pupil tetap benar saat ukuran berubah (tetap di tengah pada pandangan lurus)', () => {
    for (const ps of [-1, 1]) {
      const r = face({ pupilSize: ps })['L-pupL'];
      expect(r.dx).toBeCloseTo(0, 9);
      expect(r.dy).toBeCloseTo(0, 9);
    }
  });
});

describe('Eye Rig: mata dan alis', () => {
  it('Eye Open/Squint/Smile/Angle mengubah bentuk mata; sudut dicerminkan antar sisi', () => {
    const open = face({})['L-eyeL'];
    expect(face({ eyeOpenL: 0 })['L-eyeL'].sy).toBeLessThan(0.15);
    expect(face({ eyeSquint: 1 })['L-eyeL'].sy).toBeLessThan(open.sy);
    expect(face({ eyeSquint: -1 })['L-eyeL'].sy).toBeGreaterThan(open.sy);
    expect(face({ eyeSmile: 1 })['L-eyeL'].sy).toBeLessThan(open.sy);
    const ang = face({ eyeAngle: 1 });
    expect(ang['L-eyeL'].rot!).toBeCloseTo(-(ang['L-eyeR'].rot!), 9);
    expect(Math.abs(ang['L-eyeL'].rot!)).toBeLessThanOrEqual(12 * DEG + 1e-9);
  });
  it('mata kiri dan kanan berkedip terpisah', () => {
    const r = face({ eyeOpenL: 0, eyeOpenR: 1 });
    expect(r['L-eyeL'].sy).toBeLessThan(0.15);
    expect(r['L-eyeR'].sy).toBeCloseTo(1, 6);
  });
  it('alis: gerak dan rotasi dibatasi, tidak ekstrem karena nilai berlebih', () => {
    const ref = 200 * 0.06;
    for (const brow of [-9, -1, 0, 1, 9]) for (const ba of [-9, 0, 9]) {
      const r = face({ brow, browAngle: ba });
      for (const id of ['L-browL', 'L-browR']) {
        expect(Math.abs(r[id].dy)).toBeLessThanOrEqual(ref + 1e-9);
        expect(Math.abs(r[id].rot ?? 0)).toBeLessThanOrEqual(14 * DEG + 1e-9);
      }
    }
    const up = face({ brow: 1 })['L-browL'].dy;
    const down = face({ brow: -1 })['L-browL'].dy;
    expect(up).toBeLessThan(0);
    expect(down).toBeGreaterThan(0);
  });
});

describe('Face hierarchy: mengikuti kepala', () => {
  it('offset mata diputar bersama kepala miring (tidak memakai koordinat layar)', () => {
    const ang = 20 * DEG;
    const rt = { pose: { head: ang }, offsets: {}, layers: { 'L-eyeL': { dx: 10, dy: 0, sx: 1, sy: 1 } }, mouth: 'tutup' as const };
    const base = applyRuntime(layers(), rig(), { ...rt, layers: {} }).find((l) => l.id === 'L-eyeL')!;
    const out = applyRuntime(layers(), rig(), rt).find((l) => l.id === 'L-eyeL')!;
    expect(out.x - base.x).toBeCloseTo(10 * Math.cos(ang), 6);
    expect(out.y - base.y).toBeCloseTo(10 * Math.sin(ang), 6);
  });
  it('layer wajah yang belum terikat dipasang ke kepala saat runtime dan ikut berputar', () => {
    const bare = rig(false);
    const hier = withFaceHierarchy(bare, infos());
    expect(hier.bindings.some((b) => b.layerId === 'L-eyeL' && b.boneId === 'head')).toBe(true);
    expect(bare.bindings.length).toBe(1); // data tersimpan tidak diubah
    const posed = applyRuntime(layers(), hier, { pose: { head: 15 * DEG }, offsets: {}, layers: {}, mouth: 'tutup' });
    expect(posed.find((l) => l.id === 'L-eyeL')!.rotation).toBeCloseTo(15 * DEG, 6);
    const raw = applyRuntime(layers(), bare, { pose: { head: 15 * DEG }, offsets: {}, layers: {}, mouth: 'tutup' });
    expect(raw.find((l) => l.id === 'L-eyeL')!.rotation).toBe(0);
  });
  it('rotasi override ditambahkan ke rotasi bone (tidak ditimpa)', () => {
    const out = applyRuntime(layers(), rig(), { pose: { head: 10 * DEG }, offsets: {}, layers: { 'L-browL': { dx: 0, dy: 0, sx: 1, sy: 1, rot: 5 * DEG } }, mouth: 'tutup' });
    expect(out.find((l) => l.id === 'L-browL')!.rotation).toBeCloseTo(15 * DEG, 6);
  });
});

describe('Head Rig: sudut dan deformasi 2.5D', () => {
  const s = defaultSettings();
  it('Head Angle Z (miring) tidak melebihi batas rollMax walau masukan berlebihan', () => {
    for (const roll of [0.5, 1, 5, -5]) {
      const p = mapPose({ n: { ...NEUTRAL, roll }, expression: 'netral', mouth: 'tutup', rig: rig(), layers: infos(), settings: s });
      const total = (p.pose.head ?? 0) + (p.pose.neck ?? 0);
      expect(Math.abs(total)).toBeLessThanOrEqual(s.rig.head.rollMax * DEG + 1e-9);
    }
  });
  it('rollMax dapat dikalibrasi lewat pengaturan', () => {
    const s2 = sanitizeSettings({ ...s, rig: { ...s.rig, head: { ...s.rig.head, rollMax: 25 } } });
    const p = mapPose({ n: { ...NEUTRAL, roll: 1 }, expression: 'netral', mouth: 'tutup', rig: rig(), layers: infos(), settings: s2 });
    expect((p.pose.head ?? 0) + (p.pose.neck ?? 0)).toBeCloseTo(25 * DEG, 6);
  });
  it('Head Angle X/Y menggeser fitur wajah secara paralaks; sprite kepala tidak diputar penuh', () => {
    const r = mapTracking({ n: { ...NEUTRAL, yaw: 1, pitch: 1 }, expression: 'netral', mouth: 'tutup', rig: rig(), layers: infos(), settings: s });
    expect(r.layers['L-eyeL'].dx).toBeGreaterThan(5);
    expect(r.layers['L-eyeL'].dy).toBeGreaterThan(0);
    expect(r.layers['L-mouth'].dx).toBeGreaterThan(0);
    expect(r.layers['L-head']).toBeUndefined();
    expect(r.pose.head ?? 0).toBeCloseTo(0, 9);
  });
  it('menoleh: sisi yang menjauh lebih sempit, alis dan mata sama arah; nilai ekstrem dibatasi', () => {
    const r = face({ yaw: 1 });
    expect(r['L-eyeR'].sx).toBeLessThan(r['L-eyeL'].sx);
    expect(r['L-browR'].sx).toBeLessThan(1);
    expect(Math.sign(r['L-browL'].dx)).toBe(Math.sign(r['L-eyeL'].dx));
    expect(face({ yaw: 7 })['L-eyeL'].dx).toBeCloseTo(r['L-eyeL'].dx, 9);
  });
  it('deformasi tidak mengeluarkan mata/alis dari kepala di seluruh rentang sudut', () => {
    for (const yaw of [-1, 0, 1]) for (const pitch of [-1, 0, 1]) {
      const r = face({ yaw, pitch });
      for (const id of ['L-eyeL', 'L-eyeR', 'L-browL', 'L-browR', 'L-mouth']) {
        const i = infos().find((x) => x.id === id)!;
        expect(Math.abs(i.x + r[id].dx)).toBeLessThan(100 - i.w / 2 + 1);
        expect(Math.abs(i.y + r[id].dy - 100)).toBeLessThan(100);
      }
    }
  });
  it('deform = 0 mematikan paralaks', () => {
    const s0 = defaultSettings();
    s0.rig.head.deform = 0;
    expect(face({ yaw: 1 }, s0)['L-eyeL'].dx).toBeCloseTo(0, 9);
  });
  it('kembali ke netral: nilai netral menghasilkan override identitas', () => {
    const r = face({});
    for (const id of ['L-eyeL', 'L-browL', 'L-mouth', 'L-pupL']) {
      expect(r[id].dx).toBeCloseTo(0, 9);
      expect(r[id].dy).toBeCloseTo(0, 9);
      expect(r[id].sx).toBeCloseTo(1, 9);
      expect(r[id].sy).toBeCloseTo(1, 9);
    }
  });
});

describe('Expression Rig: beberapa parameter sekaligus', () => {
  const p = (e: keyof typeof EXPRESSION_PROFILE) => EXPRESSION_PROFILE[e].v;
  it('setiap ekspresi mengubah mata, alis, dan bagian lain (bukan satu bagian saja)', () => {
    for (const e of ['senang', 'sedih', 'terkejut', 'marah'] as const) expect(Object.keys(p(e)).length).toBeGreaterThanOrEqual(5);
  });
  it('arah parameter sesuai spesifikasi', () => {
    expect(p('senang').eyeSquint!).toBeGreaterThan(0);
    expect(p('senang').pupilSize ?? 0).toBe(0); // pupil tetap stabil
    expect(p('terkejut').eyeSquint!).toBeLessThan(0); // mata terbuka lebih lebar
    expect(p('terkejut').pupilSize!).toBeGreaterThan(0);
    expect(p('terkejut').brow!).toBeGreaterThan(0);
    expect(p('sedih').browAngle!).toBeLessThan(0);
    expect(p('sedih').eyeOpen!).toBeLessThan(0); // mata sedikit menurun
    expect(p('marah').browAngle!).toBeGreaterThan(0); // ujung dalam turun
    expect(p('marah').eyeSquint!).toBeGreaterThan(0);
  });
  it('combineFace: tracking dan ekspresi digabung satu kali dan dibatasi', () => {
    const tn = { ...NEUTRAL, gazeX: 0.9, brow: 0.9 };
    const an = { ...NEUTRAL, gazeX: 0.9, brow: 0.9 };
    const f = combineFace(tn, an, defaultSettings().sensitivity, defaultSettings().parts, { L: 1, R: 1 });
    expect(f.gazeX).toBe(1);
    expect(f.brow).toBe(1);
  });
});

describe('Hair Rig: ikatan otomatis rambut (runtime)', () => {
  const hairInfo = (id: string, cat: string): LayerInfo => ({ id, category: cat, name: id, x: 0, y: 40, w: 100, h: 60 });
  const rg: RigState = { bones: [...rig().bones, bone('h-front', 'hair', 'head'), bone('h-back', 'hair', 'head')].map((b) => (b.id === 'h-front' ? { ...b, name: 'poni depan' } : b.id === 'h-back' ? { ...b, name: 'kuncir belakang' } : b)), bindings: [] };
  it('rambut tak terikat mengikuti bone rambut sekelompok; tanpa bone rambut mengikuti kepala', () => {
    const f = withFaceHierarchy(rg, [hairInfo('Hf', 'hair_front'), hairInfo('Hb', 'hair_back'), hairInfo('Hs', 'hair_side')]);
    const to = (id: string) => f.bindings.find((b) => b.layerId === id)?.boneId;
    expect(to('Hf')).toBe('h-front');
    expect(to('Hb')).toBe('h-back');
    expect(to('Hs')).toBe('head'); // tidak ada bone rambut samping
    const none = withFaceHierarchy(rig(false), [hairInfo('Hf', 'hair_front')]);
    expect(none.bindings.find((b) => b.layerId === 'Hf')?.boneId).toBe('head');
  });
  it('ikatan yang dibuat pengguna tidak ditimpa; tanpa bone kepala tidak ada perubahan', () => {
    const own: RigState = { ...rg, bindings: [{ layerId: 'Hf', boneId: 'chest' }] };
    expect(withFaceHierarchy(own, [hairInfo('Hf', 'hair_front')]).bindings.filter((b) => b.layerId === 'Hf')).toEqual([{ layerId: 'Hf', boneId: 'chest' }]);
    const headless: RigState = { bones: [bone('waist', 'waist', null)], bindings: [] };
    expect(withFaceHierarchy(headless, [hairInfo('Hf', 'hair_front')])).toBe(headless);
  });
});

describe('Eyebrow Rig: alis kiri/kanan mandiri dan ekspresi', () => {
  it('tilt positif mengangkat alis kanan dan menurunkan kiri; nol = simetris', () => {
    const t = face({ browTilt: 1 });
    expect(t['L-browR'].dy).toBeLessThan(t['L-browL'].dy);
    const z = face({ browTilt: 0 });
    expect(z['L-browR'].dy).toBeCloseTo(z['L-browL'].dy);
    const neg = face({ browTilt: -1 });
    expect(neg['L-browL'].dy).toBeLessThan(neg['L-browR'].dy);
  });
  it('alis naik-turun, rotasi berlawanan arah sisi, dan batas tidak terlampaui', () => {
    const up = face({ brow: 1 });
    const down = face({ brow: -1 });
    expect(up['L-browL'].dy).toBeLessThan(down['L-browL'].dy);
    const r = face({ browAngle: 1 });
    expect(Math.sign(r['L-browL'].rot ?? 0)).toBe(-Math.sign(r['L-browR'].rot ?? 0));
    const extreme = face({ brow: 9, browTilt: 9, browAngle: 9 });
    for (const id of ['L-browL', 'L-browR']) {
      expect(Math.abs(extreme[id].dy)).toBeLessThan(40);
      expect(Math.abs(extreme[id].rot ?? 0)).toBeLessThanOrEqual((14 * Math.PI) / 180 + 1e-9);
    }
  });
  it('mode mandiri dimatikan: tilt diabaikan; tanpa layer alis tidak ada override', () => {
    const s = defaultSettings();
    s.rig.brows.independent = false;
    const t = face({ browTilt: 1 }, s);
    expect(t['L-browR'].dy).toBeCloseTo(t['L-browL'].dy);
    const none = mapFace({ n: { ...NEUTRAL, browTilt: 1, brow: 1 }, expression: 'netral', mouth: 'tutup', index: buildFaceIndex(infos().filter((i) => i.category !== 'eyebrows')), settings: defaultSettings() });
    expect(none['L-browL']).toBeUndefined();
  });
});
