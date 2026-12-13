import 'fake-indexeddb/auto';
import { openDB } from 'idb';
import { beforeEach, describe, expect, it } from 'vitest';
import { Store, pruneAssembly } from './db';
import { newLayerFromPart, type Assembly, type Part } from '../core/model';

/** Id model aktif sebuah proyek (Fase 6: rakitan dan rig disimpan per model). */
const mid = async (s: Store, projectId: string) => (await s.getActiveModel(projectId)).id;

let counter = 0;
let store: Store;

beforeEach(async () => {
  counter += 1;
  store = await Store.open(`test-db-v2-${counter}`);
});

async function projectWithAsset() {
  const project = await store.createProject('P');
  const asset = await store.addAsset(project.id, {
    name: 'sheet',
    mime: 'image/png',
    size: 4,
    width: 100,
    height: 100,
    data: new Uint8Array([1, 2, 3, 4]).buffer,
  });
  return { project, asset };
}

function part(over: Partial<Part> & Pick<Part, 'id' | 'projectId' | 'assetId'>): Part {
  return {
    name: 'bagian',
    category: 'custom',
    x: 0,
    y: 0,
    w: 10,
    h: 10,
    order: 0,
    createdAt: 1,
    ...over,
  };
}

function assemblyOf(projectId: string, partIds: string[]): Assembly {
  return {
    projectId,
    layers: partIds.map((id, i) => newLayerFromPart(`layer-${i}`, { id, w: 10, h: 10 }, i, i)),
    groups: [],
    updatedAt: 1,
  };
}

describe('migrasi v1 ke v2', () => {
  it('mempertahankan data v1 dan menambah store baru', async () => {
    const name = `migrasi-${counter}`;
    const v1 = await openDB(name, 1, {
      upgrade(db) {
        db.createObjectStore('projects', { keyPath: 'id' });
        const assets = db.createObjectStore('assets', { keyPath: 'id' });
        assets.createIndex('by-project', 'projectId');
        db.createObjectStore('meta', { keyPath: 'key' });
      },
    });
    await v1.put('projects', { id: 'p1', name: 'Lama', createdAt: 1, updatedAt: 1 });
    await v1.put('assets', {
      id: 'a1',
      projectId: 'p1',
      name: 'sheet',
      mime: 'image/png',
      size: 1,
      width: 50,
      height: 50,
      createdAt: 1,
      data: new Uint8Array([9]).buffer,
    });
    v1.close();

    const migrated = await Store.open(name);
    expect((await migrated.getProject('p1'))?.name).toBe('Lama');
    expect(await migrated.countAssets('p1')).toBe(1);
    expect(await migrated.listParts('p1')).toEqual([]);
    await migrated.replacePartsForAsset('a1', [part({ id: 'x', projectId: 'p1', assetId: 'a1' })]);
    expect(await migrated.countPartsByAsset('a1')).toBe(1);
  });
});

describe('bagian (parts)', () => {
  it('menyimpan, mengurutkan ulang, dan menormalkan bagian', async () => {
    const { project, asset } = await projectWithAsset();
    await store.replacePartsForAsset(asset.id, [
      part({ id: 'b', projectId: 'salah', assetId: 'salah', name: '  Dua  ', order: 99 }),
      part({ id: 'a', projectId: project.id, assetId: asset.id, name: 'Satu', category: '' }),
    ]);
    const parts = await store.listPartsByAsset(asset.id);
    expect(parts.map((p) => p.id)).toEqual(['b', 'a']);
    expect(parts[0]).toMatchObject({ name: 'Dua', projectId: project.id, assetId: asset.id, order: 0 });
    expect(parts[1].category).toBe('custom');
  });

  it('menolak bagian di luar sheet, ukuran tidak valid, dan id ganda', async () => {
    const { project, asset } = await projectWithAsset();
    const base = { projectId: project.id, assetId: asset.id };
    await expect(
      store.replacePartsForAsset(asset.id, [part({ id: 'x', ...base, x: 95, w: 10 })]),
    ).rejects.toThrow('di luar');
    await expect(
      store.replacePartsForAsset(asset.id, [part({ id: 'x', ...base, w: 0 })]),
    ).rejects.toThrow('tidak valid');
    await expect(
      store.replacePartsForAsset(asset.id, [part({ id: 'x', ...base }), part({ id: 'x', ...base })]),
    ).rejects.toThrow('duplikat');
    expect(await store.countPartsByAsset(asset.id)).toBe(0);
  });

  it('mengganti bagian memangkas layer yang bagiannya hilang, mempertahankan id yang sama', async () => {
    const { project, asset } = await projectWithAsset();
    const base = { projectId: project.id, assetId: asset.id };
    await store.replacePartsForAsset(asset.id, [part({ id: 'keep', ...base }), part({ id: 'gone', ...base })]);
    await store.saveAssembly(await mid(store, project.id), assemblyOf(project.id, ['keep', 'gone']));
    await store.replacePartsForAsset(asset.id, [part({ id: 'keep', ...base, x: 5 })]);
    const asm = await store.getAssembly(await mid(store, project.id));
    expect(asm?.layers.map((l) => l.partId)).toEqual(['keep']);
  });

  it('updatePart dan deletePart', async () => {
    const { project, asset } = await projectWithAsset();
    const base = { projectId: project.id, assetId: asset.id };
    await store.replacePartsForAsset(asset.id, [part({ id: 'p1', ...base })]);
    await store.saveAssembly(await mid(store, project.id), assemblyOf(project.id, ['p1']));
    const updated = await store.updatePart('p1', { name: 'Mata', category: 'eyes' });
    expect(updated).toMatchObject({ name: 'Mata', category: 'eyes' });
    await expect(store.updatePart('p1', { name: '  ' })).rejects.toThrow('tidak boleh kosong');
    await store.deletePart('p1');
    expect(await store.listParts(project.id)).toEqual([]);
    expect((await store.getAssembly(await mid(store, project.id)))?.layers).toEqual([]);
  });
});

describe('rakitan (assembly)', () => {
  it('saveAssembly membuang layer yang merujuk bagian tak dikenal', async () => {
    const { project, asset } = await projectWithAsset();
    await store.replacePartsForAsset(asset.id, [part({ id: 'ada', projectId: project.id, assetId: asset.id })]);
    await store.saveAssembly(await mid(store, project.id), assemblyOf(project.id, ['ada', 'hantu']));
    const asm = await store.getAssembly(await mid(store, project.id));
    expect(asm?.layers.map((l) => l.partId)).toEqual(['ada']);
  });

  it('saveAssembly menolak proyek yang tidak ada', async () => {
    await expect(store.saveAssembly('model-tidak-ada', assemblyOf('tidak-ada', []))).rejects.toThrow('tidak ditemukan');
  });

  it('menghapus aset menghapus bagiannya dan memangkas rakitan', async () => {
    const { project, asset } = await projectWithAsset();
    await store.replacePartsForAsset(asset.id, [part({ id: 'p1', projectId: project.id, assetId: asset.id })]);
    await store.saveAssembly(await mid(store, project.id), assemblyOf(project.id, ['p1']));
    await store.deleteAsset(asset.id);
    expect(await store.listParts(project.id)).toEqual([]);
    expect((await store.getAssembly(await mid(store, project.id)))?.layers).toEqual([]);
  });
});

describe('duplikat dan hapus proyek dengan data Fase 2', () => {
  it('duplikat memetakan ulang id aset, bagian, dan layer', async () => {
    const { project, asset } = await projectWithAsset();
    await store.replacePartsForAsset(asset.id, [part({ id: 'p1', projectId: project.id, assetId: asset.id })]);
    await store.saveAssembly(await mid(store, project.id), assemblyOf(project.id, ['p1']));

    const copy = await store.duplicateProject(project.id);
    const copyParts = await store.listParts(copy.id);
    const copyAssets = await store.listAssets(copy.id);
    expect(copyParts).toHaveLength(1);
    expect(copyParts[0].id).not.toBe('p1');
    expect(copyParts[0].assetId).toBe(copyAssets[0].id);
    expect(copyAssets[0].id).not.toBe(asset.id);
    const copyAsm = await store.getAssembly(await mid(store, copy.id));
    expect(copyAsm?.layers.map((l) => l.partId)).toEqual([copyParts[0].id]);
    // asli tidak berubah
    expect((await store.getAssembly(await mid(store, project.id)))?.layers.map((l) => l.partId)).toEqual(['p1']);
  });

  it('menghapus proyek membersihkan bagian dan rakitan', async () => {
    const { project, asset } = await projectWithAsset();
    await store.replacePartsForAsset(asset.id, [part({ id: 'p1', projectId: project.id, assetId: asset.id })]);
    await store.saveAssembly(await mid(store, project.id), assemblyOf(project.id, ['p1']));
    const oldModel = await mid(store, project.id);
    await store.deleteProject(project.id);
    expect(await store.listParts(project.id)).toEqual([]);
    expect(await store.getAssembly(oldModel)).toBeUndefined();
  });
});

describe('pruneAssembly', () => {
  it('null bila tidak ada perubahan, dan membuang grup kosong', () => {
    const asm = assemblyOf('p', ['a', 'b']);
    expect(pruneAssembly(asm, new Set(['a', 'b']))).toBeNull();
    asm.layers[1].groupId = 'g1';
    asm.groups = [{ id: 'g1', name: 'Grup' }];
    const out = pruneAssembly(asm, new Set(['a']))!;
    expect(out.layers).toHaveLength(1);
    expect(out.groups).toEqual([]);
  });
});
