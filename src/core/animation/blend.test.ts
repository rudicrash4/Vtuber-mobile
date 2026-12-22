import { describe, expect, it } from 'vitest';
import { DEG, makeBone, type Bone, type RigState } from '../rig';
import { mapTracking, type LayerInfo } from '../tracking/mapper';
import { NEUTRAL } from '../tracking/types';
import { defaultSettings as trk } from '../tracking/settings';
import { ExpressionBlender, FillWeights, MouthSelector, TrackSmoother, animationMapSettings, animationNormalized, expressionLayerIds, hasExpressionSprite, mergeRuntime, resolveExpression, resolveMouth } from './blend';

const frame = (o: Partial<{ add: any; fill: any; expression: any; mouth: any }> = {}) => ({ add: {}, fill: {}, expression: null, mouth: null, ...o });
const li = (id: string, category: string, name = id, x = 0): LayerInfo => ({ id, category, name, x, y: 0, w: 60, h: 40 });

describe('TrackSmoother (interpolasi tracking ~11 Hz)', () => {
  const step = (s: TrackSmoother, target: any, secs: number, hz: number, stamp0 = 0, stampHz = 11) => {
    const out: number[] = [];
    for (let t = 0; t < secs; t += 1 / hz) {
      const stamp = stamp0 + Math.floor(t * stampHz) * (1000 / stampHz);
      out.push(s.update(target(t), 1 / hz, stamp).roll);
    }
    return out;
  };
  it('tanpa interpolasi, render 60 Hz dari target 11 Hz melompat; dengan pegas, langkah per frame jauh lebih kecil', () => {
    const tgt = (t: number) => ({ ...NEUTRAL, roll: Math.sin(Math.floor(t * 11) / 11 * 2 * Math.PI * 0.5) }); // diperbarui 11x/detik
    const raw: number[] = []; for (let t = 0; t < 3; t += 1 / 60) raw.push(tgt(t).roll);
    const smooth = step(new TrackSmoother(), tgt, 3, 60);
    const maxStep = (a: number[]) => Math.max(...a.slice(1).map((v, i) => Math.abs(v - a[i])));
    expect(maxStep(smooth)).toBeLessThan(maxStep(raw) * 0.5);
    // frame berturutan di antara dua pembaruan tracking tetap bergerak (tidak membeku)
    const between = smooth.slice(70, 76);
    expect(new Set(between.map((v) => v.toFixed(5))).size).toBeGreaterThan(3);
  });
  it('mengikuti target tanpa overshoot dan konvergen', () => {
    const s = new TrackSmoother(); const tgt = { ...NEUTRAL, roll: 1 };
    let mx = 0; for (let i = 0; i < 120; i++) { s.update(tgt, 1 / 60, 0); mx = Math.max(mx, s.value.roll); }
    expect(mx).toBeLessThanOrEqual(1.0001);
    expect(s.value.roll).toBeGreaterThan(0.99);
    expect(s.converged(tgt)).toBe(true);
  });
  it('interval diukur dari stempel nyata (bukan dari jumlah frame render)', () => {
    const s = new TrackSmoother(); const tgt = { ...NEUTRAL };
    for (let i = 0; i < 90; i++) s.update(tgt, 1 / 60, Math.floor(i / 5.45) * 90.9);
    expect(s.interval).toBeGreaterThan(0.08); expect(s.interval).toBeLessThan(0.1);
  });
  it('hasil tidak bergantung berlebih pada FPS render (30 vs 60)', () => {
    const run = (hz: number) => { const s = new TrackSmoother(); s.interval = 0.09; for (let t = 0; t < 0.3; t += 1 / hz) s.update({ ...NEUTRAL, roll: 1 }, 1 / hz, 0); return s.value.roll; };
    expect(Math.abs(run(30) - run(60))).toBeLessThan(0.05);
  });
  it('dt besar (tab kembali) tidak menimbulkan overshoot/NaN', () => {
    const s = new TrackSmoother();
    for (const dt of [0.1, 0.1, 5, 0.1]) s.update({ ...NEUTRAL, roll: 1, yaw: -1 }, Math.min(dt, 0.1), 0);
    expect(Number.isFinite(s.value.roll)).toBe(true);
    expect(s.value.roll).toBeLessThanOrEqual(1.0001);
  });
  it('enabled=false menyalin target langsung', () => {
    const s = new TrackSmoother(); s.update({ ...NEUTRAL, roll: 0.7 }, 1 / 60, 0, false);
    expect(s.value.roll).toBe(0.7);
  });
});

describe('FillWeights', () => {
  it('bobot idle mengalir halus saat tracking hilang/pulih', () => {
    const w = new FillWeights();
    for (let i = 0; i < 60; i++) w.update(true, false, 1 / 60);
    expect(w.face).toBe(0); expect(w.body).toBe(1);
    w.update(false, false, 1 / 60);
    expect(w.face).toBeGreaterThan(0); expect(w.face).toBeLessThan(0.1);
    for (let i = 0; i < 60; i++) w.update(false, false, 1 / 60);
    expect(w.face).toBe(1); expect(w.settled(false, false)).toBe(true);
  });
});

describe('prioritas ekspresi dan mulut', () => {
  const base = { manual: 'auto' as const, trackLocked: false, trackValue: 'netral' as const, faceLive: false, preset: null };
  it('kunci manual mengalahkan tracking dan preset', () => {
    const r = resolveExpression({ ...base, manual: 'marah', trackValue: 'senang', faceLive: true, preset: { value: 'sedih', weight: 1 } });
    expect(r).toMatchObject({ value: 'marah', source: 'manual' });
  });
  it('kunci dari halaman Lacak (pipeline) dihormati walau wajah tidak terlihat', () => {
    expect(resolveExpression({ ...base, trackLocked: true, trackValue: 'sedih' })).toMatchObject({ value: 'sedih', source: 'tracking' });
  });
  it('tracking mengalahkan preset hanya saat wajah live dan ekspresi bukan netral', () => {
    expect(resolveExpression({ ...base, faceLive: true, trackValue: 'senang', preset: { value: 'sedih', weight: 1 } }).source).toBe('tracking');
    expect(resolveExpression({ ...base, faceLive: true, trackValue: 'netral', preset: { value: 'sedih', weight: 1 } })).toMatchObject({ value: 'sedih', source: 'preset' });
    expect(resolveExpression({ ...base, faceLive: false, trackValue: 'senang', preset: { value: 'sedih', weight: 0.8 } }).source).toBe('preset');
  });
  it('tanpa apa pun = netral', () => { expect(resolveExpression(base)).toMatchObject({ value: 'netral', source: 'none' }); });
  it('mulut: manual > tracking > preset > profil ekspresi > tutup', () => {
    const m = { manual: 'auto' as const, trackMouth: 'lebar' as const, faceLive: true, preset: 'senyum' as const, expression: 'sedih' as const };
    expect(resolveMouth({ ...m, manual: 'kecil' })).toBe('kecil');
    expect(resolveMouth(m)).toBe('lebar');
    expect(resolveMouth({ ...m, faceLive: false })).toBe('senyum');
    expect(resolveMouth({ ...m, faceLive: false, preset: null })).toBe('sedih'); // profil sedih (slot Sedih; cadangan ke tutup/kecil bila sprite belum ada)
    expect(resolveMouth({ ...m, faceLive: false, preset: null, expression: 'netral' })).toBe('tutup');
    expect(resolveMouth({ ...m, trackMouth: 'tutup', expression: 'senang' })).toBe('senyum');
  });
  it('MouthSelector menahan perubahan sesaat (anti-kedip) tetapi mengikuti perubahan menetap', () => {
    const s = new MouthSelector(0.08);
    expect(s.update('lebar', 0.016)).toBe('tutup');
    expect(s.update('tutup', 0.016)).toBe('tutup');
    for (let i = 0; i < 6; i++) s.update('lebar', 0.016);
    expect(s.current).toBe('lebar');
    expect(s.update('kecil', 0.016, true)).toBe('kecil');
  });
  it('ExpressionBlender: transisi keluar-lalu-masuk tanpa lompatan', () => {
    const b = new ExpressionBlender();
    for (let i = 0; i < 30; i++) b.update('senang', 1, 1 / 60, 0.25);
    expect(b.shown).toBe('senang'); expect(b.mix).toBe(1);
    const mixes: number[] = [];
    for (let i = 0; i < 60; i++) { b.update('sedih', 1, 1 / 60, 0.25); mixes.push(b.mix); }
    expect(b.shown).toBe('sedih'); expect(b.mix).toBe(1);
    expect(Math.min(...mixes)).toBe(0);
    for (let i = 1; i < mixes.length; i++) expect(Math.abs(mixes[i] - mixes[i - 1])).toBeLessThanOrEqual(1 / 60 / 0.25 + 1e-9);
  });
});

describe('sprite ekspresi dan fallback', () => {
  const layers = [li('a', 'eyes', 'mata'), li('b', 'head', 'wajah sedih'), li('c', 'mouth', 'mulut senyum'), li('d', 'custom', 'pipi'), li('e', 'custom', 'happy-eyes')];
  it('mengenali layer ekspresi non-mulut berdasarkan nama; mulut dan blush dikecualikan', () => {
    const ids = expressionLayerIds(layers);
    expect(ids.get('b')).toBe('sedih'); expect(ids.get('e')).toBe('senang'); expect(ids.has('c')).toBe(false); expect(ids.has('d')).toBe(false);
  });
  it('hasExpressionSprite: tidak mengarang; netral selalu ada', () => {
    expect(hasExpressionSprite(layers, 'sedih')).toBe(true);
    expect(hasExpressionSprite(layers, 'marah')).toBe(false);
    expect(hasExpressionSprite(layers, 'merona')).toBe(true);
    expect(hasExpressionSprite([], 'merona')).toBe(false);
    expect(hasExpressionSprite([], 'netral')).toBe(true);
  });
});

describe('animationNormalized dan penggabungan', () => {
  it('fill hanya berlaku sesuai bobot; add selalu; profil dikalikan skala', () => {
    const a = frame({ add: { bodyY: 0.2, roll: 0.1 }, fill: { roll: 0.5, lean: 0.4, eyeOpen: -1 } });
    const full = animationNormalized(a, { face: 1, body: 1 }, { brow: 0.4 }, 0.5);
    expect(full.roll).toBeCloseTo(0.6); expect(full.bodyY).toBeCloseTo(0.2); expect(full.lean).toBeCloseTo(0.4); expect(full.brow).toBeCloseTo(0.2);
    expect(full.eyeOpenL).toBe(0);
    const tracked = animationNormalized(a, { face: 0, body: 0 }, {}, 0);
    expect(tracked.roll).toBeCloseTo(0.1); expect(tracked.lean).toBe(0); expect(tracked.eyeOpenL).toBe(1); expect(tracked.bodyY).toBeCloseTo(0.2);
  });
  const bones: Bone[] = [
    makeBone({ id: 'chest', name: 'Dada', role: 'chest', x: 0, y: 0, length: 100, rotation: -Math.PI / 2, limitOn: true, limitMin: -10 * DEG, limitMax: 10 * DEG }),
    makeBone({ id: 'head', name: 'Kepala', role: 'head', parentId: 'chest', x: 100, y: 0, length: 80, rotation: 0, limitOn: true, limitMin: -20 * DEG, limitMax: 20 * DEG }),
  ];
  const rig: RigState = { bones, bindings: [{ layerId: 'L1', boneId: 'chest' }, { layerId: 'L2', boneId: 'head' }] };
  const layers = [li('L1', 'chest'), li('L2', 'head')];
  it('mergeRuntime menjumlah rotasi lalu menghormati batas rotasi bone', () => {
    const a = mapTracking({ n: { ...NEUTRAL, shoulderRoll: 1 }, expression: 'netral', mouth: 'tutup', rig, layers, settings: trk() });
    const b = mapTracking({ n: { ...NEUTRAL, shoulderRoll: 1, lean: 1 }, expression: 'netral', mouth: 'tutup', rig, layers, settings: animationMapSettings() });
    const m = mergeRuntime(a, b, rig);
    expect(m.pose.chest).toBeGreaterThan(a.pose.chest);
    expect(m.pose.chest).toBeLessThanOrEqual(10 * DEG + 1e-9);
  });
  it('mergeRuntime: skala dikalikan, geser dijumlah, visible hanya dari sumber pertama', () => {
    const a = { pose: {}, offsets: { head: { dx: 1, dy: 2 } }, layers: { x: { dx: 1, dy: 1, sx: 2, sy: 1, visible: false } }, mouth: 'lebar' as const };
    const b = { pose: {}, offsets: { head: { dx: 3, dy: 1 } }, layers: { x: { dx: 2, dy: 0, sx: 0.5, sy: 3, visible: true }, y: { dx: 0, dy: 0, sx: 1, sy: 1, visible: true } }, mouth: 'tutup' as const };
    const m = mergeRuntime(a, b, rig);
    expect(m.offsets.head).toEqual({ dx: 4, dy: 3 });
    expect(m.layers.x).toMatchObject({ dx: 3, sx: 1, sy: 3, visible: false });
    expect(m.layers.y.visible).toBeUndefined();
    expect(m.mouth).toBe('lebar');
  });
  it('tidak memodifikasi input', () => {
    const a = { pose: { chest: 0.1 }, offsets: {}, layers: { x: { dx: 0, dy: 0, sx: 1, sy: 1 } }, mouth: 'tutup' as const };
    const snap = JSON.stringify(a);
    mergeRuntime(a, { pose: { chest: 0.1 }, offsets: {}, layers: { x: { dx: 1, dy: 1, sx: 2, sy: 2 } }, mouth: 'tutup' }, rig);
    expect(JSON.stringify(a)).toBe(snap);
  });
});
