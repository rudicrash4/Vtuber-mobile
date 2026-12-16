import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { Store } from './db';
import type { ImportBatchItem } from '../core/psd/pipeline';
import type { PartSource } from '../core/model';

let counter = 0;
let store: Store;
beforeEach(async () => {
  counter += 1;
  store = await Store.open(`test-db-psd-${counter}`);
});

const src = (left: number, top: number, stack: number): PartSource => ({
  kind: 'psd', file: 'a.psd', docW: 100, docH: 100, left, top, stack, path: ['G'], layerName: 'L', opacity: 1, blendMode: 'normal',
});
const item = (name: string, ids: string[]): ImportBatchItem => ({
  asset: { name, mime: 'image/png', size: 4, width: 50, height: 50, data: new Uint8Array([1, 2, 3, 4]).buffer, origin: { kind: 'psd', fileName: 'a.psd', docW: 100, docH: 100, layerCount: ids.length } },
  parts: ids.map((id, i) => ({ id, name: `P${id}`, category: 'eyes', x: i * 10, y: 0, w: 10, h: 10, source: src(i, i, i) })),
});

async function rejection(p: Promise<unknown>): Promise<Error> {
  try {
    await p;
  } catch (e) {
    return e as Error;
  }
  throw new Error('diharapkan ditolak');
}

describe('addAssetsWithParts (Fase 6.1)', () => {
  it('menyimpan aset + bagian beserta sumber PSD, tanpa menyentuh model/rakitan/rig', async () => {
    const p = await store.createProject('P');
    const model = await store.getActiveModel(p.id);
    const assets = await store.addAssetsWithParts(p.id, [item('Sheet', ['a', 'b'])]);
    expect(assets).toHaveLength(1);
    const parts = await store.listParts(p.id);
    expect(parts.map((x) => x.id).sort()).toEqual(['a', 'b']);
    expect(parts[0].source?.kind).toBe('psd');
    expect(parts.every((x) => x.assetId === assets[0].id && x.projectId === p.id)).toBe(true);
    expect((await store.listAssets(p.id))[0].origin?.fileName).toBe('a.psd');
    expect(await store.getAssembly(model.id)).toBeUndefined();
    expect(await store.getRig(model.id)).toBeUndefined();
  });

  it('validasi gagal -> tidak ada yang tersimpan', async () => {
    const p = await store.createProject('P');
    const bad = item('Bad', ['x']);
    bad.parts[0].w = 500; // di luar sprite sheet
    const e = await rejection(store.addAssetsWithParts(p.id, [item('Ok', ['k']), bad]));
    expect(e.message.includes('luar sprite sheet')).toBe(true);
    expect(await store.listAssets(p.id)).toHaveLength(0);
    expect(await store.listParts(p.id)).toHaveLength(0);
  });

  it('kegagalan di tengah transaksi di-rollback seluruhnya', async () => {
    const p = await store.createProject('P');
    const broken = item('Broken', ['z']);
    (broken.asset as { data: unknown }).data = () => 1; // tidak dapat di-clone oleh IndexedDB
    await rejection(store.addAssetsWithParts(p.id, [item('First', ['f']), broken]));
    expect(await store.listAssets(p.id)).toHaveLength(0);
    expect(await store.listParts(p.id)).toHaveLength(0);
  });

  it('id bagian ganda, proyek tidak ada, dan daftar kosong ditolak', async () => {
    const p = await store.createProject('P');
    await rejection(store.addAssetsWithParts(p.id, [item('A', ['d']), item('B', ['d'])]));
    await rejection(store.addAssetsWithParts('tidak-ada', [item('A', ['q'])]));
    await rejection(store.addAssetsWithParts(p.id, []));
    expect(await store.listAssets(p.id)).toHaveLength(0);
  });

  it('impor PNG lama (addAsset) tetap bekerja dan aset tanpa origin/source valid', async () => {
    const p = await store.createProject('P');
    const a = await store.addAsset(p.id, { name: 'png', mime: 'image/png', size: 4, width: 10, height: 10, data: new Uint8Array(4).buffer });
    expect(a.origin).toBeUndefined();
    await store.addAssetsWithParts(p.id, [item('psd', ['m'])]);
    expect(await store.listAssets(p.id)).toHaveLength(2);
    expect(await store.countPartsByAsset(a.id)).toBe(0);
  });
});
