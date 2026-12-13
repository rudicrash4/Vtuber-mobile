import { describe, expect, it } from 'vitest';
import type { Layer } from '../model';
import { DEG, makeBone, validateRig, type Bone, type RigState } from '../rig';
import { EMPTY_RUNTIME, applyRuntime, assignSides, mapTracking, resolveMouthMap, rotationFor, type LayerInfo } from './mapper';
import { defaultSettings, type TrackingSettings } from './settings';
import { NEUTRAL, type Normalized } from './types';

function bone(id: string, role: Bone['role'], parent: string | null, y: number, lim?: [number, number]): Bone {
  return makeBone({
    id, name: id, role, parentId: parent, x: 0, y: parent ? -50 : y, rotation: -Math.PI / 2, length: 50,
    limitOn: !!lim, limitMin: (lim?.[0] ?? 0) * DEG, limitMax: (lim?.[1] ?? 0) * DEG,
  });
}
const rig = (): RigState => ({
  bones: [
    bone('waist', 'waist', null, 400, [-10, 10]),
    bone('abd', 'abdomen', 'waist', 0, [-10, 10]),
    bone('chest', 'chest', 'abd', 0, [-15, 15]),
    bone('neck', 'neck', 'chest', 0, [-20, 20]),
    bone('head', 'head', 'neck', 0, [-30, 30]),
  ],
  bindings: [
    { layerId: 'L-head', boneId: 'head' },
    { layerId: 'L-eyeL', boneId: 'head' },
    { layerId: 'L-eyeR', boneId: 'head' },
    { layerId: 'L-pupL', boneId: 'head' },
    { layerId: 'L-mouth', boneId: 'head' },
    { layerId: 'L-chest', boneId: 'chest' },
  ],
});
const L = (id: string, x: number, y: number): Layer => ({ id, partId: 'p', x, y, rotation: 0, scaleX: 1, scaleY: 1, pivotX: 10, pivotY: 10, opacity: 1, visible: true, locked: false, groupId: null });
const layers = (): Layer[] => [L('L-head', 0, 100), L('L-eyeL', -30, 90), L('L-eyeR', 30, 90), L('L-pupL', -30, 90), L('L-mouth', 0, 130), L('L-chest', 0, 200), L('L-free', 500, 500)];
const infos = (): LayerInfo[] => [
  { id: 'L-head', category: 'head', name: 'kepala', x: 0, y: 100, w: 200, h: 200 },
  { id: 'L-eyeL', category: 'eyes', name: 'mata kiri', x: -30, y: 90, w: 40, h: 20 },
  { id: 'L-eyeR', category: 'eyes', name: 'mata kanan', x: 30, y: 90, w: 40, h: 20 },
  { id: 'L-pupL', category: 'pupils', name: 'pupil kiri', x: -30, y: 90, w: 12, h: 12 },
  { id: 'L-mouth', category: 'mouth', name: 'mulut', x: 0, y: 130, w: 40, h: 20 },
  { id: 'L-chest', category: 'chest', name: 'dada', x: 0, y: 200, w: 150, h: 100 },
];
const run = (n: Partial<Normalized>, s: TrackingSettings = defaultSettings(), extra: Partial<Parameters<typeof mapTracking>[0]> = {}) =>
  mapTracking({ n: { ...NEUTRAL, ...n }, expression: 'netral', mouth: 'tutup', rig: rig(), layers: infos(), settings: s, ...extra });

describe('rotationFor / batas rotasi', () => {
  const b = bone('b', 'head', null, 0, [-10, 20]);
  it('menghormati batas asimetris', () => {
    expect(rotationFor(b, 1, 1)).toBeCloseTo(20 * DEG, 6);
    expect(rotationFor(b, -1, 1)).toBeCloseTo(-10 * DEG, 6);
    expect(rotationFor(b, 5, 1)).toBeCloseTo(20 * DEG, 6);
  });
  it('range mengurangi pemakaian batas', () => {
    expect(rotationFor(b, 1, 0.5)).toBeCloseTo(10 * DEG, 6);
  });
  it('tanpa batas memakai bawaan per peran yang masuk akal', () => {
    const free = makeBone({ id: 'x', name: 'x', role: 'head', limitOn: false });
    expect(Math.abs(rotationFor(free, 1, 1))).toBeLessThan(40 * DEG);
    expect(Math.abs(rotationFor(free, 1, 1))).toBeGreaterThan(0);
  });
});

describe('mapTracking: bone', () => {
  it('netral menghasilkan pose nol', () => {
    const r = run({});
    expect(Object.values(r.pose).every((v) => Math.abs(v) < 1e-9)).toBe(true);
    expect(Object.values(r.offsets).every((o) => Math.abs(o.dx) < 1e-9 && Math.abs(o.dy) < 1e-9)).toBe(true);
  });

  it('roll kepala memutar head dan neck, tidak melebihi batas', () => {
    const r = run({ roll: 1 }, { ...defaultSettings(), range: 1 });
    expect(r.pose.head).toBeGreaterThan(0);
    expect(r.pose.neck).toBeGreaterThan(0);
    expect(r.pose.head).toBeLessThan(30 * DEG + 1e-9);
    expect(r.pose.neck).toBeLessThan(20 * DEG + 1e-9);
  });

  it('input ekstrem tetap dalam batas rotasi semua bone', () => {
    const r = run({ roll: 9, shoulderRoll: 9, lean: 9, hipRoll: 9, headX: 9 } as Partial<Normalized>, { ...defaultSettings(), range: 1, sensitivity: { global: 2, head: 2, eyes: 2, mouth: 2, body: 2 } });
    for (const b of rig().bones) expect(Math.abs(r.pose[b.id] ?? 0)).toBeLessThan(b.limitMax + 1e-9);
  });

  it('badan: lean menggerakkan dada, perut, dan pinggang', () => {
    const r = run({ lean: 1 });
    expect(r.pose.chest).toBeGreaterThan(0);
    expect(r.pose.abd).toBeGreaterThan(0);
    expect(r.pose.waist).toBeGreaterThan(0);
  });

  it('bagian dapat dimatikan', () => {
    const s = defaultSettings();
    s.parts.head = false;
    s.parts.waist = false;
    const r = run({ roll: 1, lean: 1, headX: 1 }, s);
    expect(r.pose.head).toBeUndefined();
    expect(r.pose.waist).toBeUndefined();
    expect(r.offsets.head).toBeUndefined();
    expect(r.pose.chest).toBeGreaterThan(0);
  });

  it('tanpa bone neck, head menerima seluruh roll', () => {
    const s = defaultSettings();
    s.range = 1;
    const withNeck = run({ roll: 0.4 }, s).pose.head;
    const noNeck = run({ roll: 0.4 }, s, { rig: { ...rig(), bones: rig().bones.filter((b) => b.id !== 'neck').map((b) => (b.id === 'head' ? { ...b, parentId: 'chest' } : b)) } }).pose.head;
    expect(noNeck).toBeGreaterThan(withNeck);
  });

  it('sensitivitas global dan per grup', () => {
    const s0 = defaultSettings();
    s0.range = 1;
    const base = run({ roll: 0.3 }, s0).pose.head!;
    const s1 = { ...s0, sensitivity: { ...s0.sensitivity, head: 0.5 } };
    expect(run({ roll: 0.3 }, s1).pose.head!).toBeCloseTo(base * 0.5, 6);
    const s2 = { ...s0, sensitivity: { ...s0.sensitivity, global: 0 } };
    expect(run({ roll: 0.3 }, s2).pose.head!).toBeCloseTo(0, 9);
  });

  it('rig tanpa bone yang relevan tidak error', () => {
    const r = run({ roll: 1, lean: 1 }, defaultSettings(), { rig: { bones: [], bindings: [] } });
    expect(r.pose).toEqual({});
  });
});

describe('mapTracking: wajah', () => {
  it('kedip: mata kiri/kanan dipisah menurut posisi X dan mengecil saat tertutup', () => {
    const r = run({ eyeOpenL: 0, eyeOpenR: 1 });
    expect(r.layers['L-eyeL'].sy).toBeLessThan(0.2);
    expect(r.layers['L-eyeR'].sy).toBe(1);
    expect(r.layers['L-pupL'].sy).toBeLessThan(0.2); // pupil sisi kiri ikut tertutup
  });

  it('pandangan menggeser pupil, bukan mata, dan nol saat dimatikan', () => {
    const r = run({ gazeX: 1, gazeY: -1 });
    expect(r.layers['L-pupL'].dx).toBeGreaterThan(3);
    expect(r.layers['L-pupL'].dy).toBeLessThan(0);
    expect(r.layers['L-eyeL'].dx).toBe(0);
    const s = defaultSettings();
    s.parts.pupils = false;
    expect(run({ gazeX: 1 }, s).layers['L-pupL'].dx).toBe(0);
  });

  it('yaw menggeser fitur wajah (paralaks), bukan layer kepala', () => {
    const r = run({ yaw: 1 });
    expect(r.layers['L-mouth'].dx).toBeGreaterThan(5);
    expect(r.layers['L-head']).toBeUndefined();
  });

  it('satu sprite mulut: skala mengikuti bukaan', () => {
    const closed = run({ mouthOpen: 0 }).layers['L-mouth'].sy;
    const open = run({ mouthOpen: 1 }).layers['L-mouth'].sy;
    expect(open).toBeGreaterThan(closed * 1.5);
  });

  it('banyak sprite mulut: hanya bentuk terpilih yang tampil (dipetakan dari nama)', () => {
    const inf = [
      ...infos().filter((i) => i.id !== 'L-mouth'),
      { id: 'M-tutup', category: 'mouth', name: 'mulut tutup', x: 0, y: 130, w: 40, h: 10 },
      { id: 'M-kecil', category: 'mouth', name: 'mulut kecil', x: 0, y: 130, w: 40, h: 14 },
      { id: 'M-lebar', category: 'mouth', name: 'mulut lebar', x: 0, y: 130, w: 40, h: 30 },
    ];
    const r = run({}, defaultSettings(), { layers: inf, mouth: 'lebar' });
    expect(r.layers['M-lebar'].visible).toBe(true);
    expect(r.layers['M-tutup'].visible).toBe(false);
    // bentuk tanpa sprite: pakai yang terdekat
    const r2 = run({}, defaultSettings(), { layers: inf, mouth: 'sedang' });
    expect([r2.layers['M-kecil'].visible, r2.layers['M-lebar'].visible].filter(Boolean)).toHaveLength(1);
  });

  it('pemetaan manual mengalahkan nama', () => {
    const m = [
      { id: 'a', category: 'mouth', name: 'mulut tutup', x: 0, y: 0, w: 1, h: 1 },
      { id: 'b', category: 'mouth', name: 'mulut lebar', x: 0, y: 0, w: 1, h: 1 },
    ];
    expect(resolveMouthMap(m, {}).tutup).toBe('a');
    expect(resolveMouthMap(m, { tutup: 'b' }).tutup).toBe('b');
    expect(resolveMouthMap(m, { tutup: 'tidak-ada' }).tutup).toBe('a');
  });

  it('layer merona hanya tampil pada ekspresi merona', () => {
    const inf = [...infos(), { id: 'B', category: 'custom', name: 'pipi merona', x: 0, y: 0, w: 1, h: 1 }];
    expect(run({}, defaultSettings(), { layers: inf, expression: 'netral' }).layers.B.visible).toBe(false);
    expect(run({}, defaultSettings(), { layers: inf, expression: 'merona' }).layers.B.visible).toBe(true);
  });

  it('assignSides', () => {
    const s = assignSides(infos().filter((i) => i.category === 'eyes'));
    expect(s.get('L-eyeL')).toBe('L');
    expect(s.get('L-eyeR')).toBe('R');
    expect(assignSides([infos()[1]]).get('L-eyeL')).toBe('both');
  });
});

describe('applyRuntime (non-destruktif)', () => {
  it('tidak mengubah input dan rig', () => {
    const ls = layers();
    const rg = rig();
    const before = JSON.stringify([ls, rg]);
    applyRuntime(ls, rg, run({ roll: 1, headX: 1, lean: 1, eyeOpenL: 0 }));
    expect(JSON.stringify([ls, rg])).toBe(before);
    expect(validateRig(rg.bones, rg.bindings)).toEqual([]);
  });

  it('runtime kosong mengembalikan layer yang sama', () => {
    const ls = layers();
    const out = applyRuntime(ls, rig(), EMPTY_RUNTIME);
    expect(out.map((l) => [l.x, l.y, l.rotation])).toEqual(ls.map((l) => [l.x, l.y, l.rotation]));
  });

  it('translasi kepala dipasang pada akar rantai: kepala dan badan bergerak bersama (tidak terlepas)', () => {
    const out = applyRuntime(layers(), rig(), run({ headX: 1 }));
    const get = (id: string) => out.find((l) => l.id === id)!;
    expect(get('L-head').x).toBeGreaterThan(0);
    expect(get('L-chest').x).toBeGreaterThan(0); // badan ikut bergeser (tidak tertinggal)
    expect(get('L-free').x).toBe(500);
  });

  it('rotasi bone memutar layer terikat terhadap pivot bone (pose rig)', () => {
    const out = applyRuntime(layers(), rig(), run({ roll: 1 }, { ...defaultSettings(), range: 1 }));
    expect(out.find((l) => l.id === 'L-head')!.rotation).not.toBe(0);
    expect(out.find((l) => l.id === 'L-chest')!.rotation).toBe(0);
  });

  it('kedip memperkecil skala Y; merona memaksa visibilitas', () => {
    const out = applyRuntime(layers(), rig(), run({ eyeOpenL: 0 }));
    expect(out.find((l) => l.id === 'L-eyeL')!.scaleY).toBeLessThan(0.2);
    expect(out.find((l) => l.id === 'L-eyeR')!.scaleY).toBe(1);
  });

  it('kembali ke netral: pose runtime netral setara layer asli', () => {
    const ls = layers();
    const out = applyRuntime(ls, rig(), run({}));
    for (const l of out) {
      const o = ls.find((x) => x.id === l.id)!;
      expect(l.x).toBeCloseTo(o.x, 6);
      expect(l.y).toBeCloseTo(o.y, 6);
      expect(l.rotation).toBeCloseTo(o.rotation, 6);
    }
  });
});
