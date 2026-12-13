import 'fake-indexeddb/auto';
import { openDB } from 'idb';
import { beforeEach, describe, expect, it } from 'vitest';
import { Store } from './db';
import { newLayerFromPart, type Assembly, type Part } from '../core/model';
import { makeBone, type Rig } from '../core/rig';

let counter = 0;
let store: Store;
beforeEach(async () => {
  counter += 1;
  store = await Store.open(`test-db-models-${counter}`);
});

const asmOf = (projectId: string, layerIds: string[], partId: string): Assembly => ({
  projectId,
  layers: layerIds.map((id, i) => newLayerFromPart(id, { id: partId, w: 10, h: 10 }, i, i)),
  groups: [],
  updatedAt: 1,
});
const rigOf = (projectId: string): Rig => ({
  projectId, template: 'kosong' as never, bones: [makeBone({ id: 'root', name: 'Root' })], bindings: [], updatedAt: 1,
});

async function seed() {
  const p = await store.createProject('P');
  const asset = await store.addAsset(p.id, { name: 'Sheet A', mime: 'image/png', size: 4, width: 100, height: 100, data: new Uint8Array([1, 2, 3, 4]).buffer });
  const part: Part = { id: 'part-1', projectId: p.id, assetId: asset.id, name: 'Mata', category: 'eyes', x: 0, y: 0, w: 10, h: 10, order: 0, createdAt: 1 };
  await store.replacePartsForAsset(asset.id, [part]);
  return { p, asset, part };
}

describe('multi-model (Fase 6)', () => {
  it('proyek baru otomatis punya "Model 1"; membuat, mengganti nama, mengganti aktif', async () => {
    const p = await store.createProject('P');
    const models = await store.listModels(p.id);
    expect(models.map((m) => m.name)).toEqual(['Model 1']);
    const b = await store.createModel(p.id);
    expect(b.name).toBe('Model 2');
    expect((await store.getActiveModel(p.id)).id).toBe(b.id);
    await store.renameModel(b.id, '  Kucing  ');
    expect((await store.getModel(b.id))?.name).toBe('Kucing');
    await store.setActiveModel(p.id, models[0].id);
    expect((await store.getActiveModel(p.id)).id).toBe(models[0].id);
    await expect(store.setActiveModel(p.id, 'nope')).rejects.toThrow('tidak ditemukan');
  });

  it('model tidak saling mengubah; bagian yang sama dipakai dua model tanpa menyalin aset', async () => {
    const { p, part } = await seed();
    const a = (await store.listModels(p.id))[0];
    const b = await store.createModel(p.id);
    await store.saveAssembly(a.id, asmOf(p.id, ['la1', 'la2'], part.id));
    await store.saveAssembly(b.id, asmOf(p.id, ['lb1'], part.id));
    expect((await store.getAssembly(a.id))?.layers).toHaveLength(2);
    expect((await store.getAssembly(b.id))?.layers).toHaveLength(1);
    await store.saveRig(a.id, { ...rigOf(p.id), bindings: [{ layerId: 'la1', boneId: 'root' }] });
    expect(await store.getRig(b.id)).toBeUndefined();
    expect(await store.listAssets(p.id)).toHaveLength(1);
    expect(await store.listParts(p.id)).toHaveLength(1);
  });

  it('menggandakan model menyalin rakitan+rig dan tidak membagi state', async () => {
    const { p, part } = await seed();
    const a = (await store.listModels(p.id))[0];
    await store.saveAssembly(a.id, asmOf(p.id, ['l1'], part.id));
    await store.saveRig(a.id, { ...rigOf(p.id), bindings: [{ layerId: 'l1', boneId: 'root' }] });
    const c = await store.duplicateModel(a.id);
    expect(c.name).toBe('Model 1 (salinan)');
    expect((await store.getAssembly(c.id))?.layers.map((l) => l.partId)).toEqual([part.id]);
    await store.saveAssembly(c.id, asmOf(p.id, [], part.id));
    expect((await store.getAssembly(a.id))?.layers).toHaveLength(1);
    expect((await store.getRig(c.id))?.bindings).toHaveLength(1);
    expect(await store.listAssets(p.id)).toHaveLength(1);
  });

  it('menghapus model tidak merusak model lain; model terakhir tidak bisa dihapus', async () => {
    const { p, part } = await seed();
    const a = (await store.listModels(p.id))[0];
    const b = await store.createModel(p.id);
    await store.saveAssembly(a.id, asmOf(p.id, ['l1'], part.id));
    await store.saveAssembly(b.id, asmOf(p.id, ['l2'], part.id));
    const next = await store.deleteModel(b.id);
    expect(next.id).toBe(a.id);
    expect(await store.getAssembly(b.id)).toBeUndefined();
    expect((await store.getAssembly(a.id))?.layers).toHaveLength(1);
    expect(await store.listParts(p.id)).toHaveLength(1);
    await expect(store.deleteModel(a.id)).rejects.toThrow('minimal satu');
  });

  it('menghapus bagian/aset memangkas layer dan ikatan di SEMUA model', async () => {
    const { p, asset, part } = await seed();
    const a = (await store.listModels(p.id))[0];
    const b = await store.createModel(p.id);
    for (const m of [a, b]) {
      await store.saveAssembly(m.id, asmOf(p.id, ['l1'], part.id));
      await store.saveRig(m.id, { ...rigOf(p.id), bindings: [{ layerId: 'l1', boneId: 'root' }] });
    }
    await store.deleteAsset(asset.id);
    for (const m of [a, b]) {
      expect((await store.getAssembly(m.id))?.layers).toEqual([]);
      expect((await store.getRig(m.id))?.bindings).toEqual([]);
    }
  });

  it('menduplikat proyek menyalin semua model dengan id aset/bagian baru; menghapus proyek membersihkan model', async () => {
    const { p, part } = await seed();
    const a = (await store.listModels(p.id))[0];
    const b = await store.createModel(p.id);
    await store.saveAssembly(a.id, asmOf(p.id, ['l1'], part.id));
    await store.saveAssembly(b.id, asmOf(p.id, ['l2', 'l3'], part.id));
    const copy = await store.duplicateProject(p.id);
    const models = await store.listModels(copy.id);
    expect(models.map((m) => m.name).sort()).toEqual(['Model 1', 'Model 2']);
    const newPart = (await store.listParts(copy.id))[0];
    for (const m of models) {
      const asm = await store.getAssembly(m.id);
      expect(asm?.layers.every((l) => l.partId === newPart.id)).toBe(true);
    }
    expect((await store.getActiveModel(copy.id)).name).toBe('Model 2');
    await store.deleteProject(p.id);
    expect(await store.getModel(a.id)).toBeUndefined();
    expect(await store.getAssembly(b.id)).toBeUndefined();
    expect(await store.listModels(copy.id)).toHaveLength(2);
  });

  it('migrasi: proyek sebelum Fase 6 dengan rakitan+rig tunggal menjadi "Model 1" (store lama dipertahankan)', async () => {
    const name = `migrasi-v4-${counter}`;
    const v3 = await openDB(name, 3, {
      upgrade(db) {
        db.createObjectStore('projects', { keyPath: 'id' });
        const assets = db.createObjectStore('assets', { keyPath: 'id' });
        assets.createIndex('by-project', 'projectId');
        db.createObjectStore('meta', { keyPath: 'key' });
        const parts = db.createObjectStore('parts', { keyPath: 'id' });
        parts.createIndex('by-asset', 'assetId');
        parts.createIndex('by-project', 'projectId');
        db.createObjectStore('assemblies', { keyPath: 'projectId' });
        db.createObjectStore('rigs', { keyPath: 'projectId' });
      },
    });
    await v3.put('projects', { id: 'p1', name: 'Lama', createdAt: 1, updatedAt: 1 });
    await v3.put('parts', { id: 'pt', projectId: 'p1', assetId: 'a', name: 'x', category: 'custom', x: 0, y: 0, w: 5, h: 5, order: 0, createdAt: 1 });
    const l = newLayerFromPart('l1', { id: 'pt', w: 5, h: 5 }, 0, 0);
    await v3.put('assemblies', { projectId: 'p1', layers: [l], groups: [], updatedAt: 1 });
    await v3.put('rigs', { projectId: 'p1', template: 'kosong', bones: [makeBone({ id: 'root', name: 'Root' })], bindings: [{ layerId: 'l1', boneId: 'root' }], updatedAt: 1 });
    v3.close();

    const s = await Store.open(name);
    const m = await s.getActiveModel('p1');
    expect(m.name).toBe('Model 1');
    expect((await s.getAssembly(m.id))?.layers.map((x) => x.id)).toEqual(['l1']);
    expect((await s.getRig(m.id))?.bindings).toEqual([{ layerId: 'l1', boneId: 'root' }]);
    expect(await s.listModels('p1')).toHaveLength(1); // idempoten: tidak membuat model ganda
    s.close();
    const raw = await openDB(name);
    expect(await raw.get('assemblies', 'p1')).toBeDefined(); // cadangan lama tidak dihapus
    raw.close();
  });
});
