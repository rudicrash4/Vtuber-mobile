import { describe, expect, it } from 'vitest';
import { autoRig } from './autoRig';
import { validateRig, computeWorld } from './rig';
import { DEFAULT_FRAME, TEMPLATES, templateById } from './rigTemplates';

const counter = () => {
  let n = 0;
  return () => `b${++n}`;
};

describe('template skeleton', () => {
  it('semua template valid dan memiliki akar tunggal', () => {
    for (const t of TEMPLATES) {
      const bones = t.build(DEFAULT_FRAME, counter());
      expect(validateRig(bones), t.id).toEqual([]);
      expect(bones.filter((b) => b.parentId === null), t.id).toHaveLength(1);
    }
  });

  it('struktur dasar: Pinggang, Perut, Dada, Leher, Kepala berurutan', () => {
    const bones = templateById('tubuh-penuh')!.build(DEFAULT_FRAME, counter());
    expect(bones.map((b) => b.role)).toEqual(['waist', 'abdomen', 'chest', 'neck', 'head']);
    bones.slice(1).forEach((b, i) => expect(b.parentId).toBe(bones[i].id));
  });

  it('template rambut menambah bone rambut di bawah kepala', () => {
    const bones = templateById('tubuh-rambut')!.build(DEFAULT_FRAME, counter());
    const head = bones.find((b) => b.role === 'head')!;
    const hair = bones.filter((b) => b.role === 'hair');
    expect(hair).toHaveLength(4);
    expect(hair.every((b) => b.parentId === head.id)).toBe(true);
  });

  it('proporsi mengikuti bingkai karakter (tidak terkunci ke angka tetap)', () => {
    const small = templateById('tubuh-penuh')!.build({ cx: 100, top: 0, bottom: 200 }, counter());
    const big = templateById('tubuh-penuh')!.build({ cx: 100, top: 0, bottom: 2000 }, counter());
    expect(big[4].length).toBeGreaterThan(small[4].length * 5);
    const w = computeWorld(big);
    const head = w.get(big[4].id)!;
    expect(head.tipY).toBeGreaterThan(0);
    expect(head.tipY).toBeLessThan(500); // kepala di bagian atas bingkai
    expect(w.get(big[0].id)!.x).toBe(100);
  });

  it('template lain valid dan templateById tidak dikenal mengembalikan undefined', () => {
    expect(templateById('tidak-ada')).toBeUndefined();
    expect(templateById('kepala-saja')!.build(DEFAULT_FRAME, counter())).toHaveLength(2);
    expect(templateById('setengah-badan')!.build(DEFAULT_FRAME, counter())).toHaveLength(3);
  });
});

describe('autoRig', () => {
  const L = (id: string, category: string, x: number, y: number, w: number, h: number) => ({
    id, name: id, category, bounds: { x, y, w, h },
  });

  it('membuat rantai tubuh dari kategori yang ada dan mengikat layer', () => {
    const r = autoRig(
      [
        L('kepala', 'head', 40, 0, 40, 40),
        L('leher', 'neck', 55, 40, 10, 10),
        L('dada', 'chest', 30, 50, 60, 50),
        L('mata', 'eyes', 50, 15, 20, 5),
        L('poni', 'hair_front', 40, 0, 40, 10),
        L('x', 'custom', 0, 0, 5, 5),
      ],
      counter(),
    );
    expect(validateRig(r.bones, r.bindings)).toEqual([]);
    expect(r.report.bodyRoles).toEqual(['chest', 'neck', 'head']);
    expect(r.report.missingRoles).toEqual(['waist', 'abdomen']);
    expect(r.report.hairBones).toBe(1);
    expect(r.report.faceBound).toBe(1);
    expect(r.report.unbound).toEqual(['x']);
    const head = r.bones.find((b) => b.role === 'head')!;
    const neck = r.bones.find((b) => b.role === 'neck')!;
    expect(head.parentId).toBe(neck.id);
    expect(r.bindings.find((b) => b.layerId === 'mata')!.boneId).toBe(head.id);
    expect(r.bones.find((b) => b.role === 'hair')!.parentId).toBe(head.id);
    // asal bone kepala di tengah-bawah sprite kepala, ujung di tengah-atas
    const w = computeWorld(r.bones).get(head.id)!;
    expect(w.x).toBeCloseTo(60);
    expect(w.y).toBeCloseTo(40);
    expect(w.tipY).toBeCloseTo(0);
  });

  it('rantai tersambung: ujung bone mengarah ke asal bone berikutnya', () => {
    const r = autoRig([L('p', 'waist', 40, 150, 40, 30), L('d', 'chest', 40, 100, 40, 40)], counter());
    const w = computeWorld(r.bones);
    const [waist, chest] = r.bones;
    expect(w.get(waist.id)!.tipX).toBeCloseTo(w.get(chest.id)!.x);
    expect(w.get(waist.id)!.tipY).toBeCloseTo(w.get(chest.id)!.y);
  });

  it('tanpa layer menghasilkan rig kosong yang valid', () => {
    const r = autoRig([], counter());
    expect(r.bones).toEqual([]);
    expect(validateRig(r.bones, r.bindings)).toEqual([]);
  });

  it('tanpa bone kepala, detail wajah ikut bone tubuh tertinggi; tanpa tubuh tidak terikat', () => {
    const a = autoRig([L('d', 'chest', 0, 50, 40, 40), L('m', 'mouth', 10, 10, 10, 5)], counter());
    expect(a.bindings.find((b) => b.layerId === 'm')!.boneId).toBe(a.bones[0].id);
    const b = autoRig([L('m', 'mouth', 10, 10, 10, 5)], counter());
    expect(b.report.unbound).toEqual(['m']);
    expect(b.bones).toEqual([]);
  });

  it('beberapa layer pada kategori sama berbagi satu bone', () => {
    const r = autoRig([L('a', 'head', 0, 0, 10, 10), L('b', 'head', 20, 0, 10, 10)], counter());
    expect(r.bones).toHaveLength(1);
    expect(r.bindings).toHaveLength(2);
  });
});

import { bindByCategory } from './autoRig';

describe('bindByCategory', () => {
  const L = (id: string, category: string) => ({ id, name: id, category, bounds: { x: 0, y: 0, w: 10, h: 10 } });
  it('mengikat badan, wajah, rambut, dan aksesori ke bone template', () => {
    const bones = templateById('tubuh-rambut')!.build(DEFAULT_FRAME, counter());
    const get = (name: string) => bones.find((b) => b.name === name)!.id;
    const out = bindByCategory(
      [L('k', 'head'), L('m', 'eyes'), L('hb', 'hair_back'), L('hf', 'hair_front'), L('c', 'chest'), L('z', 'custom'), L('a', 'accessory')],
      bones,
    );
    const map = Object.fromEntries(out.map((b) => [b.layerId, b.boneId]));
    expect(map.k).toBe(get('Kepala'));
    expect(map.m).toBe(get('Kepala'));
    expect(map.hb).toBe(get('Rambut belakang'));
    expect(map.hf).toBe(get('Rambut depan'));
    expect(map.c).toBe(get('Dada'));
    expect(map.z).toBeUndefined(); // custom dibiarkan
    expect(map.a).toBeUndefined(); // template tanpa bone aksesori
    expect(validateRig(bones, out)).toEqual([]);
  });
  it('layer untuk peran yang tidak ada pada template tidak terikat', () => {
    const bones = templateById('kepala-saja')!.build(DEFAULT_FRAME, counter());
    const out = bindByCategory([L('p', 'waist'), L('k', 'head')], bones);
    expect(out).toHaveLength(1);
  });
});
