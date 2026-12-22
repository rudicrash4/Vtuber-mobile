import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { Store } from './db';
import { newLayerFromPart, type Part } from '../core/model';
import { makeBone, type Rig } from '../core/rig';
import { MAX_MODELS_PER_PROJECT } from '../core/models';
import { VtModelError, buildPackage, parsePackage } from '../core/vtmodel/format';

let counter = 0;
let store: Store;
beforeEach(async () => {
  counter += 1;
  store = await Store.open(`test-db-vtmodel-${counter}`);
});

function png(w: number, h: number): Uint8Array {
  const d = new Uint8Array(80).fill(9);
  d.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52], 0);
  new DataView(d.buffer).setUint32(16, w);
  new DataView(d.buffer).setUint32(20, h);
  return d;
}

/** Proyek dengan satu sprite sheet, tiga bagian, rakitan 3 layer, dan rig 3 bone. */
async function seedRigged(name = 'Sumber') {
  const p = await store.createProject(name);
  const bytes = png(120, 90);
  const asset = await store.addAsset(p.id, { name: 'Sheet', mime: 'image/png', size: bytes.length, width: 120, height: 90, data: bytes.buffer.slice(0) as ArrayBuffer });
  const mk = (id: string, nm: string, cat: string, x: number, y: number): Part => ({ id, projectId: p.id, assetId: asset.id, name: nm, category: cat, x, y, w: 30, h: 30, order: 0, createdAt: 1 });
  await store.replacePartsForAsset(asset.id, [mk('pt-head', 'Kepala', 'head', 0, 0), mk('pt-eye', 'Mata', 'eyes', 30, 0), mk('pt-body', 'Badan', 'chest', 60, 0)]);
  const model = await store.getActiveModel(p.id);
  const layers = [newLayerFromPart('ly-body', { id: 'pt-body', w: 30, h: 30 }, 50, 200), newLayerFromPart('ly-head', { id: 'pt-head', w: 30, h: 30 }, 50, 120), newLayerFromPart('ly-eye', { id: 'pt-eye', w: 30, h: 30 }, 60, 115)];
  layers[1].rotation = 0.3;
  layers[1].opacity = 0.7;
  layers[2].visible = false;
  await store.saveAssembly(model.id, { projectId: p.id, layers, groups: [{ id: 'g1', name: 'Wajah' }], updatedAt: 1 });
  const rig: Rig = {
    projectId: p.id,
    template: 'standar',
    bones: [
      makeBone({ id: 'b-root', name: 'Root', role: 'waist', x: 50, y: 220, rotation: -1.57, length: 40 }),
      makeBone({ id: 'b-chest', name: 'Dada', role: 'chest', parentId: 'b-root', x: 0, y: -40, length: 40, limitOn: true, limitMin: -0.2, limitMax: 0.2 }),
      makeBone({ id: 'b-head', name: 'Kepala', role: 'head', parentId: 'b-chest', x: 0, y: -40, length: 30 }),
    ],
    bindings: [{ layerId: 'ly-body', boneId: 'b-chest' }, { layerId: 'ly-head', boneId: 'b-head' }, { layerId: 'ly-eye', boneId: 'b-head' }],
    updatedAt: 1,
  };
  await store.saveRig(model.id, rig);
  return { p, model, asset, bytes };
}

const exportBytes = async (modelId: string) => buildPackage(await store.collectModel(modelId), 'test').bytes;
const snapshot = async (projectId: string) => ({
  assets: (await store.listAssets(projectId)).map((a) => a.id).sort(),
  parts: (await store.listParts(projectId)).map((x) => x.id).sort(),
  models: (await store.listModels(projectId)).map((m) => m.id).sort(),
});

describe('ekspor/impor .vtmodel di penyimpanan', () => {
  it('round-trip ke proyek lain: tekstur, posisi, urutan layer, bone, hirarki, dan binding pulih; model sumber utuh', async () => {
    const src = await seedRigged();
    const before = JSON.stringify([await store.getAssembly(src.model.id), await store.getRig(src.model.id)]);
    const parsed = await parsePackage(await exportBytes(src.model.id));
    const dest = await store.createProject('Tujuan');
    const imported = await store.importModel(dest.id, parsed);

    const asm = (await store.getAssembly(imported.id))!;
    const rig = (await store.getRig(imported.id))!;
    const srcAsm = (await store.getAssembly(src.model.id))!;
    const srcRig = (await store.getRig(src.model.id))!;
    // urutan z dan semua properti layer sama, kecuali partId yang dipetakan ke bagian baru
    expect(asm.layers.map((l) => l.id)).toEqual(srcAsm.layers.map((l) => l.id));
    const strip = (l: object) => ({ ...l, partId: undefined });
    expect(asm.layers.map(strip)).toEqual(srcAsm.layers.map(strip));
    expect(asm.groups).toEqual(srcAsm.groups);
    // bagian baru: nama/kategori/kotak sama, id berbeda, mengacu ke sheet baru di proyek tujuan
    const parts = await store.listParts(dest.id);
    const partOf = (id: string) => parts.find((p) => p.id === id)!;
    const srcParts = await store.listParts(src.p.id);
    asm.layers.forEach((l, i) => {
      const a = partOf(l.partId);
      const b = srcParts.find((p) => p.id === srcAsm.layers[i].partId)!;
      expect([a.name, a.category, a.x, a.y, a.w, a.h]).toEqual([b.name, b.category, b.x, b.y, b.w, b.h]);
      expect(a.id).not.toBe(b.id);
      expect(a.projectId).toBe(dest.id);
    });
    // rig: bone (hirarki, batas, posisi) dan binding
    expect(rig.bones).toEqual(srcRig.bones);
    expect(rig.bindings).toEqual(srcRig.bindings);
    expect(rig.template).toBe('standar');
    // tekstur: byte identik
    const [asset] = await store.listAssets(dest.id);
    expect([...new Uint8Array(asset.data)]).toEqual([...src.bytes]);
    expect(asset.projectId).toBe(dest.id);
    // model baru aktif; sumber tidak berubah
    expect((await store.getActiveModel(dest.id)).id).toBe(imported.id);
    expect(JSON.stringify([await store.getAssembly(src.model.id), await store.getRig(src.model.id)])).toBe(before);
  });

  it('impor ke proyek yang sama menambah model baru tanpa mengubah model dan pustaka lama', async () => {
    const src = await seedRigged();
    const parsed = await parsePackage(await exportBytes(src.model.id));
    const asmBefore = JSON.stringify(await store.getAssembly(src.model.id));
    const m = await store.importModel(src.p.id, parsed);
    expect(m.name).not.toBe(src.model.name); // nama dibuat unik
    expect((await store.listModels(src.p.id)).length).toBe(2);
    expect((await store.listAssets(src.p.id)).length).toBe(2);
    expect(JSON.stringify(await store.getAssembly(src.model.id))).toBe(asmBefore);
    // model hasil impor siap diedit: rakitan dan rig bisa disimpan lagi
    const asm = (await store.getAssembly(m.id))!;
    await store.saveAssembly(m.id, asm);
    expect((await store.getAssembly(m.id))!.layers.length).toBe(3);
  });

  it('impor gagal (batas model, file rusak, data tak dapat disimpan) tidak mengubah proyek', async () => {
    const src = await seedRigged();
    const bytes = await exportBytes(src.model.id);
    const dest = await store.createProject('Tujuan');
    const base = await snapshot(dest.id);

    // 1) file rusak: ditolak saat parsing, penyimpanan tidak tersentuh
    const broken = bytes.slice();
    broken[300] ^= 0xff;
    await expect(parsePackage(broken)).rejects.toBeInstanceOf(VtModelError);
    expect(await snapshot(dest.id)).toEqual(base);

    // 2) batas jumlah model tercapai
    const parsed = await parsePackage(bytes);
    for (let i = 1; i < MAX_MODELS_PER_PROJECT; i++) await store.createModel(dest.id);
    const full = await snapshot(dest.id);
    await expect(store.importModel(dest.id, parsed)).rejects.toThrow(/batas/);
    expect(await snapshot(dest.id)).toEqual(full);

    // 3) kegagalan di tengah transaksi (nilai tak dapat disimpan): semuanya dibatalkan (atomik)
    const dest2 = await store.createProject('Tujuan 2');
    const base2 = await snapshot(dest2.id);
    const bad = { ...parsed, groups: [{ id: 'g', name: (() => 1) as unknown as string }] };
    await expect(store.importModel(dest2.id, bad)).rejects.toThrow();
    expect(await snapshot(dest2.id)).toEqual(base2);
  });

  it('data lama tetap utuh setelah beberapa impor berturut-turut', async () => {
    const src = await seedRigged();
    const parsed = await parsePackage(await exportBytes(src.model.id));
    const dest = await store.createProject('Tujuan');
    await store.importModel(dest.id, parsed);
    await store.importModel(dest.id, parsed);
    expect((await store.listModels(dest.id)).length).toBe(3); // Model 1 bawaan + 2 impor
    expect((await store.listProjects()).length).toBe(2);
  });
});
