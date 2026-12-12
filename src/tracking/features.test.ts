import { describe, expect, it } from 'vitest';
import { bodyFeatures, faceFeatures } from './features';
import { makeFaceLandmarks, makePoseLandmarks } from './fixtures';

const mir = { mirror: true };
const raw = { mirror: false };

describe('faceFeatures', () => {
  it('wajah di tengah menghasilkan nilai netral', () => {
    const f = faceFeatures(makeFaceLandmarks(), {}, 1, mir)!;
    expect(f.headX).toBeCloseTo(0, 3);
    expect(f.roll).toBeCloseTo(0, 3);
    expect(f.yaw).toBeCloseTo(0, 3);
    expect(f.eyeOpenL).toBe(1);
    expect(f.mouthOpen).toBe(0);
  });

  it('posisi: ke kanan gambar = ke kiri layar pada mode cermin, dan sebaliknya tanpa cermin', () => {
    const lm = makeFaceLandmarks({ cx: 0.7 });
    expect(faceFeatures(lm, {}, 1, mir)!.headX).toBeLessThan(0);
    expect(faceFeatures(lm, {}, 1, raw)!.headX).toBeGreaterThan(0);
    const down = makeFaceLandmarks({ cy: 0.7 });
    expect(faceFeatures(down, {}, 1, mir)!.headY).toBeGreaterThan(0);
  });

  it('roll: searah jarum jam pada gambar = berlawanan pada tampilan cermin', () => {
    const lm = makeFaceLandmarks({ rollImg: 0.3 });
    expect(faceFeatures(lm, {}, 1, raw)!.roll).toBeCloseTo(0.3, 2);
    expect(faceFeatures(lm, {}, 1, mir)!.roll).toBeCloseTo(-0.3, 2);
  });

  it('roll tidak terdistorsi oleh rasio aspek', () => {
    const lm = makeFaceLandmarks({ rollImg: 0.3, aspect: 16 / 9 });
    expect(faceFeatures(lm, {}, 16 / 9, raw)!.roll).toBeCloseTo(0.3, 2);
  });

  it('yaw: hidung bergeser ke kanan gambar', () => {
    const lm = makeFaceLandmarks({ noseT: 0.5 });
    expect(faceFeatures(lm, {}, 1, raw)!.yaw).toBeGreaterThan(0.3);
    expect(faceFeatures(lm, {}, 1, mir)!.yaw).toBeLessThan(-0.3);
  });

  it('pitch: hidung lebih rendah = pitch lebih besar', () => {
    const a = faceFeatures(makeFaceLandmarks({ pitch: 0.5 }), {}, 1, mir)!.pitch;
    const b = faceFeatures(makeFaceLandmarks({ pitch: 0.7 }), {}, 1, mir)!.pitch;
    expect(b).toBeGreaterThan(a);
  });

  it('kedip: blendshape Left = sisi kiri layar pada mode cermin', () => {
    const lm = makeFaceLandmarks();
    const f = faceFeatures(lm, { eyeBlinkLeft: 0.9, eyeBlinkRight: 0.1 }, 1, mir)!;
    expect(f.eyeOpenL).toBeCloseTo(0.1, 5);
    expect(f.eyeOpenR).toBeCloseTo(0.9, 5);
    const g = faceFeatures(lm, { eyeBlinkLeft: 0.9, eyeBlinkRight: 0.1 }, 1, raw)!;
    expect(g.eyeOpenR).toBeCloseTo(0.1, 5);
  });

  it('pandangan: arah dari blendshape', () => {
    const lm = makeFaceLandmarks();
    // kedua mata menatap ke kanan subjek: mata kiri In, mata kanan Out
    const f = faceFeatures(lm, { eyeLookInLeft: 0.6, eyeLookOutRight: 0.6 }, 1, mir)!;
    expect(f.gazeX).toBeGreaterThan(0.5);
    expect(faceFeatures(lm, { eyeLookInLeft: 0.6, eyeLookOutRight: 0.6 }, 1, raw)!.gazeX).toBeLessThan(-0.5);
    expect(faceFeatures(lm, { eyeLookUpLeft: 0.7, eyeLookUpRight: 0.7 }, 1, mir)!.gazeY).toBeLessThan(-0.6);
  });

  it('mulut dan alis dari blendshape', () => {
    const lm = makeFaceLandmarks();
    const f = faceFeatures(lm, { jawOpen: 0.8, mouthSmileLeft: 0.6, mouthSmileRight: 0.4, browInnerUp: 0.6, browDownLeft: 0.2, browDownRight: 0.2 }, 1, mir)!;
    expect(f.mouthOpen).toBeCloseTo(0.8, 5);
    expect(f.smile).toBeCloseTo(0.5, 5);
    expect(f.browUp).toBeGreaterThan(0.1);
    expect(f.browDown).toBeCloseTo(0.2, 5);
  });

  it('landmark tidak lengkap atau tidak valid -> null', () => {
    expect(faceFeatures([], {}, 1, mir)).toBeNull();
    const lm = makeFaceLandmarks();
    lm[1] = { x: NaN, y: 0, z: 0 };
    expect(faceFeatures(lm, {}, 1, mir)).toBeNull();
  });

  it('blendshape bukan angka diabaikan', () => {
    const f = faceFeatures(makeFaceLandmarks(), { jawOpen: NaN as unknown as number }, 1, mir)!;
    expect(f.mouthOpen).toBe(0);
  });
});

describe('bodyFeatures', () => {
  it('bahu rata dan pinggul lurus: lean 0', () => {
    const b = bodyFeatures(makePoseLandmarks(), 1, mir)!;
    expect(b.shoulderRoll).toBeCloseTo(0, 3);
    expect(b.lean!).toBeCloseTo(0, 3);
    expect(b.hipsVisible).toBe(true);
  });

  it('pinggul tidak terlihat: lean null dan ditandai', () => {
    const b = bodyFeatures(makePoseLandmarks({ hipOffsetX: null }), 1, mir)!;
    expect(b.lean).toBeNull();
    expect(b.hipsVisible).toBe(false);
  });

  it('condong: bahu bergeser terhadap pinggul', () => {
    // pinggul di kiri gambar dari bahu -> badan condong ke kanan gambar
    const b = bodyFeatures(makePoseLandmarks({ hipOffsetX: 0.1 }), 1, raw)!;
    expect(b.lean!).toBeGreaterThan(0.1);
    expect(bodyFeatures(makePoseLandmarks({ hipOffsetX: 0.1 }), 1, mir)!.lean!).toBeLessThan(-0.1);
  });

  it('bahu tidak terlihat -> null', () => {
    const lm = makePoseLandmarks();
    lm[11].visibility = 0.1;
    expect(bodyFeatures(lm, 1, mir)).toBeNull();
  });

  it('putaran badan dari kedalaman bahu', () => {
    const a = bodyFeatures(makePoseLandmarks({ dz: 0.1 }), 1, raw)!.torsoTurn;
    expect(a).toBeGreaterThan(0.2);
    expect(bodyFeatures(makePoseLandmarks({ dz: 0.1 }), 1, mir)!.torsoTurn).toBeLessThan(-0.2);
  });
});
