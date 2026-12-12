import 'fake-indexeddb/auto';
import { openDB } from 'idb';
import { beforeEach, describe, expect, it } from 'vitest';
import { DB_VERSION, Store } from './db';
import { newLayerFromPart, type Assembly, type Part } from '../core/model';
import { makeBone, type Rig } from '../core/rig';

let counter = 0;
let store: Store;

beforeEach(async () => {
  counter += 1;
  store = await Store.open(`test-db-v3-${counter}`);
});

async function projectWithLayers(layerIds: string[]) {
  const project = await store.createProject('P');
  const asset = await store.addAsset(project.id, {
    name: 'sheet', mime: 'image/png', size: 1, width: 100, height: 100, data: new Uint8Array([1]).buffer,
  });
  const parts: Part[] = layerIds.map((id, i) => ({
    id: `part-${id}`, projectId: project.id, assetId: asset.id, name: id, category: 'custom',
    x: i * 10, y: 0, w: 10, h: 10, order: i, createdAt: 1,
  }));
  await store.replacePartsForAsset(asset.id, parts);
  const asm: Assembly = {
    projectId: project.id,
    layers: layerIds.map((id, i) => newLayerFromPart(id, { id: `part-${id}`, w: 10, h: 10 }, i, i)),
    groups: [],
    updatedAt: 1,
  };
  await store.saveAssembly(asm);
  return project;
}

const rigOf = (projectId: string, over: Partial<Rig> = {}): Rig => ({
  projectId,
  bones: [
    makeBone({ id: 'root', name: 'Root', x: 5, y: 50, rotation: -Math.PI / 2 }),
    makeBone({ id: 'head', name: 'Kepala', parentId: 'root', role: 'head', x: 50 }),
  ],
  bindings: [{ layerId: 'l1', boneId: 'head' }],
  template: null,
  updatedAt: 1,
  ...over,
});

describe('migrasi v2 ke v3', () => {
  it('mempertahankan data v2 dan menambah store rigs', async () => {
    expect(DB_VERSION).toBe(3);
    const name = `migrasi-v3-${counter}`;
    const v2 = await openDB(name, 2, {
      upgrade(db) {
        db.createObjectStore('projects', { keyPath: 'id' });
        const assets = db.createObjectStore('assets', { keyPath: 'id' });
        assets.createIndex('by-project', 'projectId');
        db.createObjectStore('meta', { keyPath: 'key' });
        const parts = db.createObjectStore('parts', { keyPath: 'id' });
        parts.createIndex('by-asset', 'assetId');
        parts.createIndex('by-project', 'projectId');
        db.createObjectStore('assemblies', { keyPath: 'projectId' });
      },
    });
    await v2.put('projects', { id: 'p1', name: 'Lama', createdAt: 1, updatedAt: 1 });
    await v2.put('assemblies', { projectId: 'p1', layers: [], groups: [], updatedAt: 1 });
    v2.close();

    const migrated = await Store.open(name);
    expect((await migrated.getProject('p1'))?.name).toBe('Lama');
    expect((await migrated.getAssembly('p1'))?.projectId).toBe('p1');
    expect(await migrated.getRig('p1')).toBeUndefined();
    await migrated.saveRig(rigOf('p1', { bindings: [] }));
    expect((await migrated.getRig('p1'))?.bones).toHaveLength(2);
  });
});

describe('rig', () => {
  it('menyimpan dan memuat kembali rig (pemulihan setelah reload)', async () => {
    const project = await projectWithLayers(['l1']);
    await store.saveRig(rigOf(project.id, { template: 'tubuh-penuh' }));
    const loaded = await store.getRig(project.id);
    expect(loaded?.template).toBe('tubuh-penuh');
    expect(loaded?.bones.map((b) => b.id)).toEqual(['root', 'head']);
    expect(loaded?.bones[1].parentId).toBe('root');
    expect(loaded?.bones[0].limitOn).toBe(true);
    expect(loaded?.bindings).toEqual([{ layerId: 'l1', boneId: 'head' }]);
  });

  it('menimpa rig sebelumnya dengan versi baru', async () => {
    const project = await projectWithLayers(['l1']);
    await store.saveRig(rigOf(project.id));
    await store.saveRig(rigOf(project.id, { bones: [makeBone({ id: 'solo', name: 'Solo' })], bindings: [] }));
    expect((await store.getRig(project.id))?.bones.map((b) => b.id)).toEqual(['solo']);
  });

  it('menolak rig dengan induk hilang, siklus, atau ikatan ke bone yang tidak ada', async () => {
    const project = await projectWithLayers(['l1']);
    await expect(
      store.saveRig(rigOf(project.id, { bones: [makeBone({ id: 'a', name: 'A', parentId: 'hilang' })], bindings: [] })),
    ).rejects.toThrow('Induk');
    await expect(
      store.saveRig(
        rigOf(project.id, {
          bones: [makeBone({ id: 'a', name: 'A', parentId: 'b' }), makeBone({ id: 'b', name: 'B', parentId: 'a' })],
          bindings: [],
        }),
      ),
    ).rejects.toThrow('siklus');
    await expect(
      store.saveRig(rigOf(project.id, { bindings: [{ layerId: 'l1', boneId: 'tidak-ada' }] })),
    ).rejects.toThrow();
    expect(await store.getRig(project.id)).toBeUndefined(); // tidak ada yang tersimpan
  });

  it('menolak proyek yang tidak ada', async () => {
    await expect(store.saveRig(rigOf('tidak-ada'))).rejects.toThrow('Proyek');
  });

  it('membuang ikatan ke layer yang sudah tidak ada di rakitan', async () => {
    const project = await projectWithLayers(['l1']);
    await store.saveRig(
      rigOf(project.id, {
        bindings: [
          { layerId: 'l1', boneId: 'head' },
          { layerId: 'layer-hilang', boneId: 'root' },
        ],
      }),
    );
    expect((await store.getRig(project.id))?.bindings).toEqual([{ layerId: 'l1', boneId: 'head' }]);
  });

  it('duplikat proyek menyalin rig; hapus proyek menghapus rig', async () => {
    const project = await projectWithLayers(['l1']);
    await store.saveRig(rigOf(project.id));
    const copy = await store.duplicateProject(project.id);
    const copied = await store.getRig(copy.id);
    expect(copied?.projectId).toBe(copy.id);
    expect(copied?.bones).toHaveLength(2);
    expect(copied?.bindings).toEqual([{ layerId: 'l1', boneId: 'head' }]);
    await store.deleteProject(project.id);
    expect(await store.getRig(project.id)).toBeUndefined();
    expect(await store.getRig(copy.id)).toBeDefined(); // salinan tidak terpengaruh
  });
});
