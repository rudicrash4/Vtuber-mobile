import { describe, expect, it } from 'vitest';
import { MouthFader, resolveMouth } from '../animation/blend';
import { MOUTH_FALLBACK, mapFace, buildFaceIndex, mouthPlan, nearestMapped, resolveMouthMap, type LayerInfo } from './faceRig';
import { defaultSettings } from './settings';
import { MOUTH_SHAPES, NEUTRAL, type MouthShape } from './types';

const mouth = (id: string, name: string): LayerInfo => ({ id, category: 'mouth', name, x: 0, y: 130, w: 40, h: 20 });
const names = (...n: string[]) => n.map((x, i) => mouth(`m${i}`, x));
const idOf = (layers: LayerInfo[], name: string) => layers.find((l) => l.name === name)!.id;

describe('Mulut multi-tekstur: pemetaan slot', () => {
  it('mengenali slot utama, sedih, dan vokal opsional dari nama bagian', () => {
    const ls = names('mulut tutup', 'mulut kecil', 'mulut sedang', 'mulut lebar', 'mulut senyum', 'mulut sedih', 'Mulut A', 'mouth_i', 'mulut u', 'mulut e', 'mulut o');
    const map = resolveMouthMap(ls, {});
    for (const s of MOUTH_SHAPES) expect(map[s], s).toBeDefined();
    expect(new Set(Object.values(map)).size).toBe(11);
    expect(map.a).toBe(idOf(ls, 'Mulut A'));
    expect(map.sedih).toBe(idOf(ls, 'mulut sedih'));
  });
  it('slot vokal tidak salah cocok pada kata biasa ("mulut kecil" bukan vokal)', () => {
    const map = resolveMouthMap(names('mulut kecil', 'mulut tutup'), {});
    expect(map.a ?? map.i ?? map.u ?? map.e ?? map.o).toBeUndefined();
  });
  it('pengaturan manual diprioritaskan; id tak dikenal diabaikan', () => {
    const ls = names('mulut tutup', 'mulut lebar', 'bebas');
    const map = resolveMouthMap(ls, { sedih: 'm2', senyum: 'tidak-ada' });
    expect(map.sedih).toBe('m2');
    expect(map.senyum).toBeUndefined();
  });
});

describe('Mulut multi-tekstur: cadangan (fallback)', () => {
  it('tidak mewajibkan semua slot: tiap bentuk punya jalur cadangan yang valid', () => {
    for (const s of MOUTH_SHAPES) expect(MOUTH_FALLBACK[s][0]).toBe(s);
    const map = { tutup: 'T', lebar: 'L' };
    expect(nearestMapped('sedih', map)).toBe('T'); // sedih -> tutup
    expect(nearestMapped('a', map)).toBe('L'); // vokal A -> lebar
    expect(nearestMapped('senyum', map)).toBe('T');
    expect(nearestMapped('kecil', map)).toBe('T');
    expect(nearestMapped('o', map)).toBe('L');
  });
  it('hanya satu sprite terpetakan: tetap dipakai untuk semua bentuk (tidak undefined)', () => {
    for (const s of MOUTH_SHAPES) expect(nearestMapped(s, { senyum: 'S' })).toBe('S');
  });
  it('tanpa slot terpetakan: tidak ada pilihan (mode skala satu sprite)', () => {
    expect(nearestMapped('tutup', {})).toBeUndefined();
    expect(mouthPlan(names('mulut'), {}, 'lebar').ids).toEqual([]);
    expect(mouthPlan(names('mulut tutup'), {}, 'lebar').ids).toEqual([]); // satu sprite = mode skala
  });
  it('mouthPlan memilih sprite sesuai bentuk dengan cadangan', () => {
    const ls = names('mulut tutup', 'mulut lebar');
    const p = mouthPlan(ls, {}, 'sedang');
    expect(p.ids.length).toBe(2);
    expect(p.chosen).toBe(idOf(ls, 'mulut lebar')); // sedang -> kecil -> lebar
  });
});

describe('Mulut multi-tekstur: crossfade tanpa berkedip', () => {
  it('berpindah bertahap (~100 ms), bobot di antara 0 dan 1, tanpa lompatan', () => {
    const f = new MouthFader(0.1);
    f.update(['A', 'B'], 'A', 0.016);
    expect(f.weights.get('A')).toBe(1);
    const seen: number[] = [];
    for (let i = 0; i < 10; i++) seen.push(f.update(['A', 'B'], 'B', 0.016).get('B')!);
    expect(seen[0]).toBeGreaterThan(0);
    expect(seen[0]).toBeLessThan(0.3);
    for (let i = 1; i < seen.length; i++) expect(seen[i]).toBeGreaterThanOrEqual(seen[i - 1]);
    expect(f.weights.get('B')).toBe(1);
    expect(f.weights.get('A')).toBe(0);
    expect(f.settled(['A', 'B'], 'B')).toBe(true);
  });
  it('kemunculan pertama langsung ke sprite terpilih; id yang hilang dibuang', () => {
    const f = new MouthFader();
    expect(f.update(['A', 'B'], 'B', 0.016).get('B')).toBe(1);
    f.update(['B'], 'B', 0.016);
    expect(f.weights.has('A')).toBe(false);
  });
  it('mapFace menerapkan bobot sebagai opasitas dan menyembunyikan sprite yang sudah 0', () => {
    const ls = names('mulut tutup', 'mulut lebar');
    const ov = mapFace({ n: NEUTRAL, expression: 'netral', mouth: 'lebar', mouthFade: new Map([['m0', 0.4], ['m1', 0.6]]), index: buildFaceIndex(ls), settings: defaultSettings() });
    expect(ov.m0.opacity).toBeCloseTo(0.4);
    expect(ov.m1.opacity).toBeCloseTo(0.6);
    expect(ov.m0.visible).toBe(true);
    const done = mapFace({ n: NEUTRAL, expression: 'netral', mouth: 'lebar', mouthFade: new Map([['m0', 0], ['m1', 1]]), index: buildFaceIndex(ls), settings: defaultSettings() });
    expect(done.m0.visible).toBe(false);
    expect(done.m1.opacity).toBeUndefined();
  });
});

describe('Mulut: sumber bentuk dan prioritas', () => {
  const base = { manual: 'auto' as const, trackMouth: 'tutup' as MouthShape, faceLive: true, preset: null, expression: 'netral' as const };
  it('ekspresi manual/sedih/senang menghasilkan slot Sedih/Senyum saat mulut diam', () => {
    expect(resolveMouth({ ...base, expression: 'sedih' })).toBe('sedih');
    expect(resolveMouth({ ...base, expression: 'senang' })).toBe('senyum');
  });
  it('mikrofon hanya membuka mulut dan tidak menimpa mulut manual', () => {
    expect(resolveMouth({ ...base, mic: 'sedang' })).toBe('sedang');
    expect(resolveMouth({ ...base, trackMouth: 'lebar', mic: 'kecil' })).toBe('lebar');
    expect(resolveMouth({ ...base, manual: 'senyum', mic: 'lebar' })).toBe('senyum');
    expect(resolveMouth({ ...base, expression: 'sedih', mic: null })).toBe('sedih');
  });
  it('slot vokal hanya dapat dipilih manual (tidak ada pengenalan fonem)', () => {
    expect(resolveMouth({ ...base, manual: 'a' })).toBe('a');
    for (const mic of ['kecil', 'sedang', 'lebar'] as const) expect(['a', 'i', 'u', 'e', 'o']).not.toContain(resolveMouth({ ...base, mic }));
  });
});
