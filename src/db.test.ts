import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { Store } from './db';

let counter = 0;
let store: Store;

function fakeAsset(name = 'sheet') {
  return {
    name,
    mime: 'image/png',
    size: 4,
    width: 16,
    height: 16,
    data: new Uint8Array([1, 2, 3, 4]).buffer,
  };
}

beforeEach(async () => {
  counter += 1;
  store = await Store.open(`test-db-${counter}`);
});

describe('Store proyek', () => {
  it('membuat dan mendaftar proyek', async () => {
    const a = await store.createProject('  Avatar   Satu ');
    expect(a.name).toBe('Avatar Satu');
    const list = await store.listProjects();
    expect(list.map((p) => p.id)).toEqual([a.id]);
  });

  it('menolak nama kosong', async () => {
    await expect(store.createProject('   ')).rejects.toThrow('tidak boleh kosong');
  });

  it('mengganti nama proyek', async () => {
    const p = await store.createProject('Lama');
    const renamed = await store.renameProject(p.id, 'Baru');
    expect(renamed.name).toBe('Baru');
    expect((await store.getProject(p.id))?.name).toBe('Baru');
  });

  it('menggandakan proyek beserta asetnya', async () => {
    const p = await store.createProject('Asli');
    await store.addAsset(p.id, fakeAsset());
    const copy = await store.duplicateProject(p.id);
    expect(copy.id).not.toBe(p.id);
    expect(copy.name).toBe('Asli (salinan)');
    expect(await store.countAssets(copy.id)).toBe(1);
    expect(await store.countAssets(p.id)).toBe(1);
  });

  it('menghapus proyek beserta asetnya', async () => {
    const p = await store.createProject('Hapus');
    const other = await store.createProject('Tetap');
    await store.addAsset(p.id, fakeAsset());
    await store.addAsset(other.id, fakeAsset());
    await store.deleteProject(p.id);
    expect(await store.getProject(p.id)).toBeUndefined();
    expect(await store.countAssets(p.id)).toBe(0);
    expect(await store.countAssets(other.id)).toBe(1);
  });
});

describe('Store aset', () => {
  it('menyimpan data biner apa adanya', async () => {
    const p = await store.createProject('P');
    const asset = await store.addAsset(p.id, fakeAsset('a'));
    const [loaded] = await store.listAssets(p.id);
    expect(loaded.id).toBe(asset.id);
    expect(Array.from(new Uint8Array(loaded.data))).toEqual([1, 2, 3, 4]);
  });

  it('menolak aset untuk proyek yang tidak ada', async () => {
    await expect(store.addAsset('tidak-ada', fakeAsset())).rejects.toThrow('tidak ditemukan');
  });

  it('menghapus satu aset', async () => {
    const p = await store.createProject('P');
    const asset = await store.addAsset(p.id, fakeAsset());
    await store.deleteAsset(asset.id);
    expect(await store.countAssets(p.id)).toBe(0);
  });
});

describe('Store meta', () => {
  it('menyimpan dan membaca nilai meta (pemulihan sesi)', async () => {
    expect(await store.getMeta('currentProjectId')).toBeUndefined();
    await store.setMeta('currentProjectId', 'abc');
    expect(await store.getMeta<string>('currentProjectId')).toBe('abc');
    await store.deleteMeta('currentProjectId');
    expect(await store.getMeta('currentProjectId')).toBeUndefined();
  });
});
