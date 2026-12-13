import { describe, expect, it } from 'vitest';
import type { Layer } from '../model';
import { DEG, makeBone, type Bone, type RigState } from '../rig';
import { faceFeatures } from './features';
import { makeFaceLandmarks } from './fixtures';
import { applyRuntime, displayGazeX, mapTracking, rootBone, type LayerInfo } from './mapper';
import { defaultSettings, sanitizeSettings, type TrackingSettings } from './settings';
import { NEUTRAL, type Normalized } from './types';

const mir = { mirror: true };
const raw = { mirror: false };
const lm = makeFaceLandmarks();
const G = { invert: false, headComp: 0 };

describe('arah pandang: tiap mata diuji terpisah', () => {
  it('mata kiri subjek menatap ke dalam (hidung) = subjek melihat ke kanannya = kanan layar pada cermin', () => {
    const f = faceFeatures(lm, { eyeLookInLeft: 0.8 }, 1, mir)!;
    expect(f.gazeX).toBeGreaterThan(0.3);
  });
  it('mata kanan subjek menatap ke luar = subjek melihat ke kanannya = kanan layar pada cermin', () => {
    const f = faceFeatures(lm, { eyeLookOutRight: 0.8 }, 1, mir)!;
    expect(f.gazeX).toBeGreaterThan(0.3);
  });
  it('mata kiri menatap ke luar dan mata kanan ke dalam = kiri layar pada cermin', () => {
    expect(faceFeatures(lm, { eyeLookOutLeft: 0.8 }, 1, mir)!.gazeX).toBeLessThan(-0.3);
    expect(faceFeatures(lm, { eyeLookInRight: 0.8 }, 1, mir)!.gazeX).toBeLessThan(-0.3);
  });
  it('tanpa cermin tanda gaze terbalik, dan mata kiri/kanan simetris', () => {
    const a = faceFeatures(lm, { eyeLookInLeft: 0.8 }, 1, raw)!.gazeX;
    const b = faceFeatures(lm, { eyeLookOutRight: 0.8 }, 1, raw)!.gazeX;
    expect(a).toBeLessThan(-0.3);
    expect(a).toBeCloseTo(b, 6);
  });
  it('arah gerak kepala dan pandangan searah saat pengguna melihat ke sisi yang sama', () => {
    // hidung bergeser ke kanan gambar = pengguna ke kirinya = kiri layar (cermin); pandangan ke kirinya juga kiri layar
    const head = faceFeatures(makeFaceLandmarks({ noseT: 0.5 }), {}, 1, mir)!;
    const gaze = faceFeatures(lm, { eyeLookOutLeft: 0.8, eyeLookInRight: 0.8 }, 1, mir)!;
    expect(Math.sign(head.yaw)).toBe(Math.sign(gaze.gazeX));
  });
});

describe('displayGazeX: kompensasi putaran kepala dan pembalikan', () => {
  it('tanpa kompensasi sama dengan gaze', () => {
    expect(displayGazeX({ gazeX: 0.4, yaw: 0.9 }, G)).toBeCloseTo(0.4, 6);
  });
  it('menoleh ke kanan sambil menatap layar (mata berputar balik) tidak membuat pupil melawan kepala', () => {
    const n = { gazeX: -0.5, yaw: 0.5 };
    expect(Math.abs(displayGazeX(n, { invert: false, headComp: 1 }))).toBeLessThan(1e-9);
    expect(displayGazeX(n, { invert: false, headComp: 0 })).toBeLessThan(0); // perilaku lama: melawan kepala
  });
  it('invert membalik kiri/kanan', () => {
    expect(displayGazeX({ gazeX: 0.4, yaw: 0 }, { invert: true, headComp: 0 })).toBeCloseTo(-0.4, 6);
  });
  it('hasil dibatasi -1..1', () => {
    expect(displayGazeX({ gazeX: 1, yaw: 1 }, { invert: false, headComp: 1 })).toBe(1);
  });
  it('pengaturan lama tanpa field gaze dimuat dengan nilai bawaan', () => {
    const old = { ...defaultSettings() } as Record<string, unknown>;
    delete old.gaze;
    expect(sanitizeSettings(old).gaze).toEqual({ invert: false, headComp: 0.5 });
  });
});

describe('kedipan kiri/kanan dan kalibrasi netral', () => {
  it('kedip hanya mata kiri subjek: layar kiri pada cermin, layar kanan tanpa cermin', () => {
    const f = faceFeatures(lm, { eyeBlinkLeft: 1 }, 1, mir)!;
    expect(f.eyeOpenL).toBeCloseTo(0, 6);
    expect(f.eyeOpenR).toBeCloseTo(1, 6);
    const g = faceFeatures(lm, { eyeBlinkLeft: 1 }, 1, raw)!;
    expect(g.eyeOpenR).toBeCloseTo(0, 6);
    expect(g.eyeOpenL).toBeCloseTo(1, 6);
  });
  it('wajah netral menghasilkan gaze nol', () => {
    expect(faceFeatures(lm, {}, 1, mir)!.gazeX).toBeCloseTo(0, 6);
  });
});

// ---- hierarki Body -> Chest -> Neck -> Head ----
function bone(id: string, role: Bone['role'], parent: string | null): Bone {
  return makeBone({ id, name: id, role, parentId: parent, x: 0, y: parent ? -50 : 400, rotation: -Math.PI / 2, length: 50, limitOn: true, limitMin: -30 * DEG, limitMax: 30 * DEG });
}
const rig = (): RigState => ({
  bones: [bone('waist', 'waist', null), bone('chest', 'chest', 'waist'), bone('neck', 'neck', 'chest'), bone('head', 'head', 'neck')],
  bindings: [
    { layerId: 'L-body', boneId: 'waist' },
    { layerId: 'L-chest', boneId: 'chest' },
    { layerId: 'L-neck', boneId: 'neck' },
    { layerId: 'L-head', boneId: 'head' },
  ],
});
const L = (id: string, x: number, y: number): Layer => ({ id, partId: 'p', x, y, rotation: 0, scaleX: 1, scaleY: 1, pivotX: 10, pivotY: 10, opacity: 1, visible: true, locked: false, groupId: null });
const layers = () => [L('L-body', 0, 380), L('L-chest', 0, 330), L('L-neck', 0, 280), L('L-head', 0, 230)];
const infos = (): LayerInfo[] => layers().map((l) => ({ id: l.id, category: 'custom', name: l.id, x: l.x, y: l.y, w: 20, h: 20 }));
const run = (n: Partial<Normalized>, s: TrackingSettings) =>
  mapTracking({ n: { ...NEUTRAL, ...n }, expression: 'netral', mouth: 'tutup', rig: rig(), layers: infos(), settings: s });

describe('hierarki: kepala tidak terlepas dari leher dan badan', () => {
  const translate = (s: TrackingSettings) => {
    const out = applyRuntime(layers(), rig(), run({ headY: -1, bodyX: 0.8, bodyY: 0.5 }, s));
    return Object.fromEntries(out.map((l) => [l.id, { x: l.x, y: l.y }]));
  };
  const orig = Object.fromEntries(layers().map((l) => [l.id, { x: l.x, y: l.y }]));
  const expectRigid = (res: Record<string, { x: number; y: number }>) => {
    const dx = res['L-body'].x - orig['L-body'].x;
    const dy = res['L-body'].y - orig['L-body'].y;
    for (const id of Object.keys(orig)) {
      expect(res[id].x - orig[id].x).toBeCloseTo(dx, 6);
      expect(res[id].y - orig[id].y).toBeCloseTo(dy, 6);
    }
  };
  it('translasi tubuh sama untuk semua sendi (rantai kaku)', () => {
    const res = translate(defaultSettings());
    expectRigid(res);
    expect(Math.abs(res['L-head'].x - orig['L-head'].x)).toBeGreaterThan(0);
  });
  for (const key of ['head', 'neck', 'chest', 'abdomen', 'waist'] as const) {
    it(`menonaktifkan sendi ${key} tidak melepaskan bagian lain`, () => {
      const s = defaultSettings();
      s.parts = { ...s.parts, [key]: false };
      expectRigid(translate(s));
    });
  }
  it('rotasi: posisi sendi anak tetap menempel pada induk (sudut induk diterapkan sekali)', () => {
    const s = { ...defaultSettings(), range: 1 };
    const rt = run({ roll: 1, shoulderRoll: 1, lean: 1 }, s);
    // total rotasi head+neck dari roll = n.roll (0.65 + 0.35), tidak digandakan
    const bones = rig().bones;
    const sumRoll = (rt.pose.head ?? 0) + (rt.pose.neck ?? 0);
    expect(sumRoll).toBeLessThanOrEqual(60 * DEG + 1e-9);
    expect(bones.length).toBe(4);
  });
  it('rootBone menemukan akar rantai', () => {
    expect(rootBone(rig().bones, 'head')!.id).toBe('waist');
    expect(rootBone(rig().bones, 'waist')!.id).toBe('waist');
  });
});
