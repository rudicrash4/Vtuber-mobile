import { describe, expect, it } from 'vitest';
import {
  DEG,
  RigError,
  addBone,
  applyPose,
  bindLayer,
  canReparent,
  clampDelta,
  computeWorld,
  descendantsOf,
  makeBone,
  orderedTree,
  pruneBindings,
  removeBone,
  reparentBone,
  setBoneHeadWorld,
  setBoneTipWorld,
  uniqueBoneName,
  updateBone,
  validateRig,
  type RigState,
} from './rig';
import { newLayerFromPart } from './model';

const close = (a: number, b: number, eps = 1e-6) => expect(Math.abs(a - b)).toBeLessThan(eps);

// Rantai ke atas: root di (0,100) panjang 50, anak panjang 30, cucu panjang 20.
function chain(): RigState {
  const root = makeBone({ id: 'r', name: 'Root', x: 0, y: 100, rotation: -Math.PI / 2, length: 50, limitOn: false });
  const mid = makeBone({ id: 'm', name: 'Mid', parentId: 'r', x: 50, y: 0, length: 30, limitOn: false });
  const top = makeBone({ id: 't', name: 'Top', parentId: 'm', x: 30, y: 0, length: 20, limitOn: false });
  return { bones: [root, mid, top], bindings: [] };
}

describe('validateRig', () => {
  it('rig valid tidak menghasilkan masalah', () => {
    expect(validateRig(chain().bones)).toEqual([]);
    expect(validateRig([])).toEqual([]);
  });
  it('mendeteksi induk hilang', () => {
    const bones = [makeBone({ id: 'a', name: 'A', parentId: 'zzz' })];
    expect(validateRig(bones).map((i) => i.code)).toContain('missing-parent');
  });
  it('mendeteksi induk diri sendiri', () => {
    const bones = [makeBone({ id: 'a', name: 'A', parentId: 'a' })];
    expect(validateRig(bones).map((i) => i.code)).toEqual(['self-parent']);
  });
  it('mendeteksi siklus tidak langsung', () => {
    const bones = [
      makeBone({ id: 'a', name: 'A', parentId: 'c' }),
      makeBone({ id: 'b', name: 'B', parentId: 'a' }),
      makeBone({ id: 'c', name: 'C', parentId: 'b' }),
    ];
    expect(validateRig(bones).some((i) => i.code === 'cycle')).toBe(true);
  });
  it('mendeteksi id ganda, nama kosong, angka tidak valid, dan batas terbalik', () => {
    const codes = validateRig([
      makeBone({ id: 'a', name: 'A' }),
      makeBone({ id: 'a', name: ' ' }),
      makeBone({ id: 'b', name: 'B', length: NaN }),
      makeBone({ id: 'c', name: 'C', limitMin: 1, limitMax: -1 }),
    ]).map((i) => i.code);
    for (const c of ['duplicate-id', 'empty-name', 'bad-number', 'bad-limit']) expect(codes).toContain(c);
  });
  it('mendeteksi panjang negatif', () => {
    expect(validateRig([makeBone({ id: 'a', name: 'A', length: -1 })]).map((i) => i.code)).toContain('bad-number');
  });
  it('memeriksa ikatan layer', () => {
    const bones = chain().bones;
    const codes = validateRig(bones, [
      { layerId: 'l1', boneId: 'r' },
      { layerId: 'l1', boneId: 'm' },
      { layerId: 'l2', boneId: 'hilang' },
    ]).map((i) => i.code);
    for (const c of ['duplicate-binding', 'binding-missing-bone']) expect(codes).toContain(c);
  });
});

describe('computeWorld', () => {
  it('rantai lurus ke atas: ujung berada di y yang benar', () => {
    const w = computeWorld(chain().bones);
    close(w.get('r')!.x, 0);
    close(w.get('r')!.y, 100);
    close(w.get('r')!.tipY, 50);
    close(w.get('m')!.y, 50);
    close(w.get('t')!.tipY, 0);
    close(w.get('t')!.tipX, 0);
  });
  it('pose memutar bone dan anaknya mengikuti', () => {
    const { bones } = chain();
    const w = computeWorld(bones, { m: 90 * DEG });
    // Mid berputar 90 derajat searah jarum jam dari "atas" menjadi "kanan"
    close(w.get('m')!.tipX, 30);
    close(w.get('m')!.tipY, 50);
    close(w.get('t')!.x, 30);
    close(w.get('t')!.tipX, 50);
  });
  it('pose dibatasi oleh limit rotasi', () => {
    const { bones } = chain();
    const limited = bones.map((b) => (b.id === 'm' ? { ...b, limitOn: true, limitMin: -10 * DEG, limitMax: 20 * DEG } : b));
    const w = computeWorld(limited, { m: 90 * DEG });
    close(w.get('m')!.rot, -Math.PI / 2 + 20 * DEG);
    expect(clampDelta(limited[1], -1)).toBeCloseTo(-10 * DEG);
  });
  it('limit nonaktif tidak membatasi', () => {
    const b = makeBone({ id: 'a', name: 'A', limitOn: false });
    expect(clampDelta(b, 3)).toBe(3);
  });
  it('siklus melempar RigError', () => {
    const bones = [makeBone({ id: 'a', name: 'A', parentId: 'b' }), makeBone({ id: 'b', name: 'B', parentId: 'a' })];
    expect(() => computeWorld(bones)).toThrow(RigError);
  });
  it('induk hilang diperlakukan sebagai akar', () => {
    const w = computeWorld([makeBone({ id: 'a', name: 'A', parentId: 'x', x: 5, y: 6 })]);
    close(w.get('a')!.x, 5);
  });
});

describe('tambah, ubah, dan hapus bone', () => {
  it('addBone menolak induk hilang, id ganda, dan melebihi batas', () => {
    const s = chain();
    expect(() => addBone(s, makeBone({ id: 'n', name: 'N', parentId: 'x' }))).toThrow(RigError);
    expect(() => addBone(s, makeBone({ id: 'r', name: 'Lagi' }))).toThrow(RigError);
    const ok = addBone(s, makeBone({ id: 'n', name: 'N', parentId: 't' }));
    expect(ok.bones).toHaveLength(4);
    expect(s.bones).toHaveLength(3); // tidak memutasi
  });
  it('updateBone memvalidasi nilai dan menolak ganti induk', () => {
    const s = chain();
    expect(updateBone(s, 'm', { name: 'Baru' }).bones[1].name).toBe('Baru');
    expect(() => updateBone(s, 'm', { length: -5 })).toThrow(RigError);
    expect(() => updateBone(s, 'm', { limitMin: 5, limitMax: 1 })).toThrow(RigError);
    expect(() => updateBone(s, 'm', { parentId: null })).toThrow(RigError);
    expect(() => updateBone(s, 'tidak-ada', { name: 'x' })).toThrow(RigError);
  });
  it('reparentBone mempertahankan pose dunia dan menolak siklus', () => {
    const s = chain();
    const before = computeWorld(s.bones).get('t')!;
    const re = reparentBone(s, 't', 'r');
    const after = computeWorld(re.bones).get('t')!;
    close(after.x, before.x);
    close(after.y, before.y);
    close(after.rot, before.rot);
    expect(re.bones.find((b) => b.id === 't')!.parentId).toBe('r');
    expect(() => reparentBone(s, 'r', 't')).toThrow(RigError); // keturunan
    expect(() => reparentBone(s, 'm', 'm')).toThrow(RigError);
    const toRoot = reparentBone(s, 'm', null);
    close(computeWorld(toRoot.bones).get('m')!.y, 50);
  });
  it('removeBone memindahkan anak ke induk dengan pose dunia tetap dan memindah ikatan', () => {
    let s = chain();
    s = bindLayer(s, 'L1', 'm');
    const before = computeWorld(s.bones).get('t')!;
    const out = removeBone(s, 'm');
    expect(out.bones.map((b) => b.id)).toEqual(['r', 't']);
    expect(out.bones[1].parentId).toBe('r');
    const after = computeWorld(out.bones).get('t')!;
    close(after.x, before.x);
    close(after.y, before.y);
    close(after.rot, before.rot);
    expect(out.bindings).toEqual([{ layerId: 'L1', boneId: 'r' }]);
    expect(validateRig(out.bones, out.bindings)).toEqual([]);
  });
  it('removeBone akar melepas ikatan', () => {
    const s = bindLayer(chain(), 'L1', 'r');
    const out = removeBone(s, 'r');
    expect(out.bindings).toEqual([]);
    expect(out.bones.find((b) => b.id === 'm')!.parentId).toBeNull();
  });
  it('removeBone dengan anak menghapus seluruh keturunan dan ikatannya', () => {
    let s = chain();
    s = bindLayer(bindLayer(s, 'L1', 'm'), 'L2', 't');
    const out = removeBone(s, 'm', true);
    expect(out.bones.map((b) => b.id)).toEqual(['r']);
    expect(out.bindings).toEqual([]);
  });
  it('descendantsOf dan orderedTree', () => {
    const s = chain();
    expect([...descendantsOf(s.bones, 'r')].sort()).toEqual(['m', 't']);
    expect(descendantsOf(s.bones, 't').size).toBe(0);
    const tree = orderedTree([s.bones[2], s.bones[0], s.bones[1]]);
    expect(tree.map((x) => `${x.bone.id}:${x.depth}`)).toEqual(['r:0', 'm:1', 't:2']);
  });
  it('uniqueBoneName', () => {
    const s = chain();
    expect(uniqueBoneName(s.bones, 'Baru')).toBe('Baru');
    expect(uniqueBoneName(s.bones, 'Root')).toBe('Root 2');
  });
});

describe('pivot dan endpoint', () => {
  it('setBoneHeadWorld memindah asal bone dan seluruh anak ikut', () => {
    const s = chain();
    const out = setBoneHeadWorld(s, 'm', 10, 40);
    const w = computeWorld(out.bones);
    close(w.get('m')!.x, 10);
    close(w.get('m')!.y, 40);
    close(w.get('m')!.rot, -Math.PI / 2); // rotasi tetap
    close(w.get('t')!.x, 10);
    close(w.get('t')!.y, 10);
  });
  it('setBoneTipWorld mengubah rotasi dan panjang; anak yang menempel ikut ke ujung baru', () => {
    const s = chain();
    const out = setBoneTipWorld(s, 'm', 40, 50); // dari asal (0,50): arah kanan, panjang 40
    const w = computeWorld(out.bones);
    close(w.get('m')!.tipX, 40);
    close(w.get('m')!.tipY, 50);
    close(w.get('m')!.rot, 0);
    expect(out.bones.find((b) => b.id === 'm')!.length).toBeCloseTo(40);
    close(w.get('t')!.x, 40); // cucu tetap menempel di ujung
    close(w.get('t')!.y, 50);
  });
  it('setBoneTipWorld menjaga panjang minimum', () => {
    const out = setBoneTipWorld(chain(), 'm', 0, 50);
    expect(out.bones.find((b) => b.id === 'm')!.length).toBeGreaterThanOrEqual(1);
  });
  it('menolak koordinat tidak valid', () => {
    expect(() => setBoneHeadWorld(chain(), 'm', NaN, 0)).toThrow(RigError);
    expect(() => setBoneTipWorld(chain(), 'm', 0, Infinity)).toThrow(RigError);
  });
});

describe('ikatan layer dan pose rigid', () => {
  const layer = (id: string, x: number, y: number) => newLayerFromPart(id, { id: `p-${id}`, w: 10, h: 10 }, x, y);

  it('bindLayer mengganti ikatan lama dan melepas dengan null', () => {
    let s = bindLayer(chain(), 'L', 'r');
    s = bindLayer(s, 'L', 'm');
    expect(s.bindings).toEqual([{ layerId: 'L', boneId: 'm' }]);
    expect(bindLayer(s, 'L', null).bindings).toEqual([]);
    expect(() => bindLayer(s, 'L', 'hilang')).toThrow(RigError);
    expect(pruneBindings(s.bindings, new Set(['x']))).toEqual([]);
  });

  it('pose nol tidak mengubah layer', () => {
    const s = bindLayer(chain(), 'L', 'm');
    const layers = [layer('L', 3, 4)];
    expect(applyPose(layers, s, {})[0]).toBe(layers[0]);
  });

  it('layer terikat berputar mengelilingi asal bone', () => {
    // layer di ujung Mid (0,20); Mid berputar 90 derajat di sekitar asalnya (0,50)
    const s = bindLayer(chain(), 'L', 'm');
    const [out] = applyPose([layer('L', 0, 20)], s, { m: 90 * DEG });
    close(out.x, 30);
    close(out.y, 50);
    close(out.rotation, 90 * DEG);
  });

  it('layer tak terikat dan layer pada bone induk tidak ikut bergerak', () => {
    const s = bindLayer(bindLayer(chain(), 'A', 'r'), 'B', 'm');
    const layers = [layer('A', 0, 70), layer('B', 0, 30), layer('C', 5, 5)];
    const out = applyPose(layers, s, { m: 90 * DEG });
    expect(out[0]).toBe(layers[0]);
    expect(out[2]).toBe(layers[2]);
    expect(out[1].x).not.toBe(0);
  });

  it('pose dibatasi limit saat diterapkan ke layer', () => {
    let s = chain();
    s = updateBone(s, 'm', { limitOn: true, limitMin: -10 * DEG, limitMax: 10 * DEG });
    s = bindLayer(s, 'L', 'm');
    const [out] = applyPose([layer('L', 0, 20)], s, { m: 90 * DEG });
    close(out.rotation, 10 * DEG);
  });

  it('pose pada bone induk menggerakkan layer anak (hierarki)', () => {
    const s = bindLayer(chain(), 'L', 't');
    const [out] = applyPose([layer('L', 0, 10)], s, { r: 90 * DEG });
    expect(out.x).toBeGreaterThan(20); // berayun ke kanan mengikuti root
  });
});

describe('canReparent (Fase 6)', () => {
  const bones = [
    makeBone({ id: 'a', name: 'A' }),
    makeBone({ id: 'b', name: 'B', parentId: 'a' }),
    makeBone({ id: 'c', name: 'C', parentId: 'b' }),
    makeBone({ id: 'd', name: 'D' }),
  ];
  it('menolak diri sendiri, keturunan (siklus), bone tak dikenal, dan induk yang sama', () => {
    expect(canReparent(bones, 'a', 'a').ok).toBe(false);
    expect(canReparent(bones, 'a', 'c').ok).toBe(false);
    expect(canReparent(bones, 'a', 'zzz').ok).toBe(false);
    expect(canReparent(bones, 'zzz', 'a').ok).toBe(false);
    expect(canReparent(bones, 'b', 'a').ok).toBe(false);
  });
  it('mengizinkan induk valid dan akar', () => {
    expect(canReparent(bones, 'c', 'd').ok).toBe(true);
    expect(canReparent(bones, 'b', null).ok).toBe(true);
  });
});
