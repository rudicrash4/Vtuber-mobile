import { describe, expect, it } from 'vitest';
import type { Layer, Part } from '../model';
import { makeBone, type Bone } from '../rig';
import { FORMAT_VERSION, LIMITS, VtModelError, buildPackage, migrateDocs, packageFileName, parsePackage, validateForExport, type ModelSource } from './format';
import { crc32, isSafePath, unzip, zipStore, type ZipFile } from './zip';

const LIM = { maxEntries: 100, maxEntryBytes: 1 << 20, maxTotalBytes: 1 << 22 };

/** PNG sintetis: tanda tangan + IHDR dengan ukuran yang benar; sisanya data semu (parser tidak men-decode piksel). */
function fakePng(w: number, h: number, fill = 7): Uint8Array {
  const d = new Uint8Array(64).fill(fill);
  d.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52], 0);
  new DataView(d.buffer).setUint32(16, w);
  new DataView(d.buffer).setUint32(20, h);
  return d;
}
const L = (id: string, partId: string, x: number, y: number, extra: Partial<Layer> = {}): Layer => ({
  id, partId, x, y, rotation: 0.1, scaleX: 1.5, scaleY: -1, pivotX: 5, pivotY: 6, opacity: 0.8, visible: true, locked: false, groupId: null, ...extra,
});
const part = (id: string, assetId: string, over: Partial<Part> = {}): Part => ({
  id, projectId: 'P', assetId, name: id, category: 'head', x: 0, y: 0, w: 20, h: 20, order: 0, createdAt: 5, ...over,
});
function source(): ModelSource {
  const bones: Bone[] = [
    makeBone({ id: 'root', name: 'Root', role: 'waist', x: 10, y: 400, rotation: -1.5, length: 60, limitOn: true, limitMin: -0.3, limitMax: 0.4 }),
    makeBone({ id: 'head', name: 'Kepala', role: 'head', parentId: 'root', x: 0, y: -60, rotation: 0.2, length: 40 }),
  ];
  return {
    name: 'Karakter Uji',
    assets: [
      { asset: { id: 'A1', projectId: 'P', name: 'Sheet 1', mime: 'image/png', size: 64, width: 100, height: 80, createdAt: 1, data: new ArrayBuffer(0) }, data: fakePng(100, 80, 1) },
      { asset: { id: 'A2', projectId: 'P', name: 'Atlas PSD', mime: 'image/png', size: 64, width: 50, height: 50, createdAt: 1, data: new ArrayBuffer(0), origin: { kind: 'psd', fileName: 'x.psd', docW: 800, docH: 900, layerCount: 3 } }, data: fakePng(50, 50, 2) },
    ],
    parts: [
      part('p1', 'A1', { name: 'Kepala', category: 'head', x: 5, y: 6, w: 30, h: 40, order: 0 }),
      part('p2', 'A1', { name: 'Mata', category: 'eyes', x: 40, y: 10, w: 20, h: 10, order: 1 }),
      part('p3', 'A2', { name: 'Rambut', category: 'hair_front', order: 0, source: { kind: 'psd', file: 'x.psd', docW: 800, docH: 900, left: 10, top: 20, stack: 3, path: ['Grup', 'Sub'], layerName: 'rambut', opacity: 0.5, blendMode: 'normal', hidden: true } }),
    ],
    assembly: {
      layers: [L('l-hair', 'p3', 1, 2), L('l-head', 'p1', 10, 20, { groupId: 'g1', opacity: 0.5, visible: false, locked: true }), L('l-eye', 'p2', 30, 40)],
      groups: [{ id: 'g1', name: 'Wajah' }],
    },
    rig: { template: 'standar', bones, bindings: [{ layerId: 'l-head', boneId: 'head' }, { layerId: 'l-eye', boneId: 'head' }, { layerId: 'l-hair', boneId: 'root' }] },
  };
}
const build = (s = source()) => buildPackage(s, '9.9.9', 123456);

/** Membongkar paket, mengubah isi, lalu menyusun ulang dengan manifest yang konsisten (untuk menguji validasi isi). */
async function tamper(bytes: Uint8Array, edit: (docs: Map<string, any>, files: Map<string, Uint8Array>) => void): Promise<Uint8Array> {
  const entries = await unzip(bytes, LIM);
  const files = new Map(entries.map((e) => [e.path, e.data]));
  const docs = new Map<string, any>();
  for (const p of ['model', 'assembly', 'rig', 'parts', 'assets']) docs.set(p, JSON.parse(new TextDecoder().decode(files.get(`${p}.json`))));
  edit(docs, files);
  for (const [p, v] of docs) files.set(`${p}.json`, new TextEncoder().encode(JSON.stringify(v)));
  files.delete('manifest.json');
  const manifest = JSON.parse(new TextDecoder().decode(entries.find((e) => e.path === 'manifest.json')!.data));
  manifest.files = Object.fromEntries([...files].map(([p, d]) => [p, { size: d.length, crc32: crc32(d) }]));
  return zipStore([{ path: 'manifest.json', data: new TextEncoder().encode(JSON.stringify(manifest)) }, ...[...files].map(([path, data]) => ({ path, data }))]);
}
const rejects = async (b: Uint8Array, re: RegExp) => {
  const err = await parsePackage(b).then(() => null, (e: unknown) => e);
  expect(err).toBeInstanceOf(VtModelError);
  expect((err as Error).message).toMatch(re);
};

describe('zip', () => {
  it('tulis lalu baca: isi, nama UTF-8, dan CRC kembali sama', async () => {
    const files: ZipFile[] = [{ path: 'a.txt', data: new TextEncoder().encode('halo') }, { path: 'dir/ü.bin', data: new Uint8Array([0, 255, 1, 2]) }];
    const out = await unzip(zipStore(files), LIM);
    expect(out.map((f) => f.path)).toEqual(['a.txt', 'dir/ü.bin']);
    expect([...out[1].data]).toEqual([0, 255, 1, 2]);
  });
  it('deterministik: isi sama menghasilkan arsip sama', () => {
    const f = [{ path: 'x', data: new Uint8Array([1, 2, 3]) }];
    expect([...zipStore(f)]).toEqual([...zipStore(f)]);
  });
  it('jalur tidak aman ditolak', () => {
    for (const p of ['../x', '/etc/passwd', 'a/../b', 'a\\b', 'C:/x', 'a//b', './a', '', 'a\0b', 'x'.repeat(200)]) expect(isSafePath(p)).toBe(false);
    for (const p of ['manifest.json', 'textures/t0001.png']) expect(isSafePath(p)).toBe(true);
    expect(() => zipStore([{ path: '../x', data: new Uint8Array(1) }])).toThrow();
  });
  it('path traversal di arsip yang dibuat tangan ditolak saat dibaca', async () => {
    for (const evil of ['../evil', '/evilxx', 'a\\evilx']) {
      const z = zipStore([{ path: 'x'.repeat(evil.length), data: new Uint8Array([1]) }]);
      const raw = new TextEncoder().encode(evil);
      const orig = new TextEncoder().encode('x'.repeat(evil.length));
      // ganti nama di header lokal dan direktori pusat
      for (let i = 0; i + orig.length <= z.length; i++) if (orig.every((b, k) => z[i + k] === b)) z.set(raw, i);
      await expect(unzip(z, LIM)).rejects.toThrow(/tidak aman/);
    }
  });
  it('ukuran yang dideklarasikan melampaui batas ditolak sebelum dibaca', async () => {
    const z = zipStore([{ path: 'big', data: new Uint8Array(10) }]);
    const v = new DataView(z.buffer);
    // ukuran tidak terkompresi di header pusat -> 500 MB
    const cd = v.getUint32(z.length - 22 + 16, true);
    v.setUint32(cd + 24, 500 * 1024 * 1024, true);
    await expect(unzip(z, LIM)).rejects.toThrow(/terlalu besar/);
  });
  it('berkas terpotong, bukan zip, dan kompresi tak didukung ditolak dengan pesan jelas', async () => {
    const z = zipStore([{ path: 'a', data: new Uint8Array(200).fill(3) }]);
    await expect(unzip(z.subarray(0, z.length - 30), LIM)).rejects.toThrow();
    await expect(unzip(new Uint8Array(500).fill(1), LIM)).rejects.toThrow(/ZIP/);
    const d = zipStore([{ path: 'a', data: new Uint8Array(5) }]);
    const v = new DataView(d.buffer);
    v.setUint16(v.getUint32(d.length - 22 + 16, true) + 10, 8, true); // metode deflate pada direktori pusat
    await expect(unzip(d, LIM)).rejects.toThrow(/kompresi/);
  });
  it('jumlah berkas dibatasi', async () => {
    const many = Array.from({ length: 12 }, (_, i) => ({ path: `f${i}`, data: new Uint8Array(1) }));
    await expect(unzip(zipStore(many), { ...LIM, maxEntries: 5 })).rejects.toThrow(/batas/);
  });
});

describe('ekspor .vtmodel', () => {
  it('menghasilkan berkas .vtmodel (ZIP) berisi manifest dan tekstur asli', async () => {
    const r = build();
    expect(r.fileName).toBe('Karakter Uji.vtmodel');
    expect(String.fromCharCode(r.bytes[0], r.bytes[1])).toBe('PK');
    const names = (await unzip(r.bytes, LIM)).map((f) => f.path).sort();
    expect(names).toEqual(['assembly.json', 'assets.json', 'manifest.json', 'model.json', 'parts.json', 'rig.json', 'textures/t0001.png', 'textures/t0002.png']);
  });
  it('nama berkas aman dari karakter berbahaya', () => {
    expect(packageFileName('a/b\\c:*?"<>|d')).toBe('abcd.vtmodel');
    expect(packageFileName('///')).toBe('Model.vtmodel');
  });
  it('validasi kelengkapan: layer kosong, bagian/sheet hilang, gambar kosong, rig tidak valid', () => {
    const empty = source();
    empty.assembly.layers = [];
    expect(validateForExport(empty).errors.length).toBeGreaterThan(0);
    expect(() => build(empty)).toThrow(/Ekspor dibatalkan/);
    const noPart = source();
    noPart.parts = noPart.parts.filter((p) => p.id !== 'p1');
    expect(() => build(noPart)).toThrow(/tidak ada/);
    const noAsset = source();
    noAsset.assets = noAsset.assets.slice(1);
    expect(() => build(noAsset)).toThrow(/sprite sheet/);
    const noData = source();
    noData.assets[0].data = new Uint8Array(0);
    expect(() => build(noData)).toThrow(/kosong/);
    const cyc = source();
    cyc.rig!.bones[0].parentId = 'head';
    expect(() => build(cyc)).toThrow(/Rig tidak valid/);
  });
  it('model tanpa rig tetap dapat diekspor dengan peringatan', () => {
    const s = source();
    s.rig = null;
    expect(build(s).warnings.join(' ')).toMatch(/Bone Rigging/);
  });
});

describe('impor .vtmodel: pemulihan penuh (round-trip)', () => {
  it('texture, posisi sprite, urutan layer, bone, hirarki, dan binding kembali persis', async () => {
    const src = source();
    const out = await parsePackage(build(src).bytes);
    expect(out.name).toBe('Karakter Uji');
    expect(out.manifest.formatVersion).toBe(FORMAT_VERSION);
    expect(out.manifest.appVersion).toBe('9.9.9');
    // tekstur: byte identik (bukan di-flatten/di-encode ulang)
    expect(out.assets.map((a) => [...a.data])).toEqual(src.assets.map((a) => [...a.data]));
    expect(out.assets.map((a) => [a.id, a.name, a.width, a.height, a.mime])).toEqual(src.assets.map((a) => [a.asset.id, a.asset.name, a.asset.width, a.asset.height, a.asset.mime]));
    expect(out.assets[1].origin).toEqual(src.assets[1].asset.origin);
    // bagian
    expect(out.parts.map((p) => [p.id, p.assetId, p.name, p.category, p.x, p.y, p.w, p.h, p.order])).toEqual(src.parts.map((p) => [p.id, p.assetId, p.name, p.category, p.x, p.y, p.w, p.h, p.order]));
    expect(out.parts[2].source).toEqual(src.parts[2].source);
    // layer: urutan z, posisi, rotasi, skala, pivot, opasitas, visibilitas, kunci, grup
    expect(out.layers).toEqual(src.assembly.layers);
    expect(out.groups).toEqual(src.assembly.groups);
    // rig: seluruh bone, hirarki, batas, dan binding
    expect(out.rig.bones).toEqual(src.rig!.bones);
    expect(out.rig.bindings).toEqual(src.rig!.bindings);
    expect(out.rig.template).toBe('standar');
  });
  it('export -> import -> export menghasilkan data yang sama (tidak ada kehilangan)', async () => {
    const a = await parsePackage(build().bytes);
    const again: ModelSource = {
      name: a.name,
      assets: a.assets.map((x) => ({ asset: { id: x.id, name: x.name, mime: x.mime, size: x.data.length, width: x.width, height: x.height, createdAt: 1, data: new ArrayBuffer(0), ...(x.origin ? { origin: x.origin } : {}) }, data: x.data })),
      parts: a.parts.map((p) => ({ ...p, projectId: 'Q' })),
      assembly: { layers: a.layers, groups: a.groups },
      rig: a.rig,
    };
    const b = await parsePackage(buildPackage(again, '9.9.9', 123456).bytes);
    expect(b.layers).toEqual(a.layers);
    expect(b.rig).toEqual(a.rig);
    expect(b.parts).toEqual(a.parts);
    expect(b.assets.map((x) => [...x.data])).toEqual(a.assets.map((x) => [...x.data]));
  });
});

describe('impor .vtmodel: file rusak ditolak dengan pesan jelas', () => {
  it('terpotong di titik mana pun: selalu VtModelError, tidak pernah crash', async () => {
    const b = build().bytes;
    for (const n of [0, 5, 21, 100, Math.floor(b.length / 2), b.length - 25, b.length - 1]) {
      const err = await parsePackage(b.subarray(0, n)).then(() => null, (e: unknown) => e);
      expect(err).toBeInstanceOf(VtModelError);
    }
  });
  it('byte teks acak, ZIP biasa tanpa manifest, dan format salah', async () => {
    await rejects(new TextEncoder().encode('ini bukan paket model sama sekali, hanya teks biasa'.repeat(3)), /ZIP/);
    await rejects(zipStore([{ path: 'a.txt', data: new Uint8Array(3) }]), /tak dikenal|manifest/);
    await rejects(zipStore([{ path: 'manifest.json', data: new TextEncoder().encode('{"format":"lain"}') }]), /bukan berkas model/);
    await rejects(zipStore([{ path: 'manifest.json', data: new TextEncoder().encode('{rusak') }]), /JSON/);
  });
  it('byte tekstur diubah (manifest tidak berubah): terdeteksi sebagai rusak', async () => {
    const entries = await unzip(build().bytes, LIM);
    const files = entries.map((e) => (e.path === 'textures/t0001.png' ? { ...e, data: e.data.map((b, i) => (i === 40 ? b ^ 0xff : b)) } : e));
    await rejects(zipStore(files), /manifest|rusak/);
  });
  it('berkas tak dikenal (mis. skrip) dalam paket ditolak', async () => {
    const entries = await unzip(build().bytes, LIM);
    await rejects(zipStore([...entries, { path: 'evil.js', data: new TextEncoder().encode('alert(1)') }]), /tak dikenal/);
  });
  it('versi format lebih baru ditolak dengan saran memperbarui aplikasi', async () => {
    const b = await tamper(build().bytes, () => undefined);
    const entries = await unzip(b, LIM);
    const m = JSON.parse(new TextDecoder().decode(entries.find((e) => e.path === 'manifest.json')!.data));
    m.formatVersion = FORMAT_VERSION + 1;
    const files = entries.map((e) => (e.path === 'manifest.json' ? { ...e, data: new TextEncoder().encode(JSON.stringify(m)) } : e));
    await rejects(zipStore(files), /lebih baru.*Perbarui/);
    m.formatVersion = 0;
    await rejects(zipStore(entries.map((e) => (e.path === 'manifest.json' ? { ...e, data: new TextEncoder().encode(JSON.stringify(m)) } : e))), /Versi format/);
  });
  it('isi tidak konsisten ditolak: layer ke bagian hilang, id ganda, tipe salah, bagian di luar sheet', async () => {
    await rejects(await tamper(build().bytes, (d) => (d.get('assembly').layers[0].partId = 'tidak-ada')), /bagian yang tidak ada/);
    await rejects(await tamper(build().bytes, (d) => (d.get('assembly').layers[1].id = 'l-hair')), /id layer ganda/);
    await rejects(await tamper(build().bytes, (d) => (d.get('assembly').layers[0].x = '10')), /bukan angka/);
    await rejects(await tamper(build().bytes, (d) => (d.get('assembly').layers[0].opacity = 4)), /opasitas/);
    await rejects(await tamper(build().bytes, (d) => (d.get('parts').parts[0].w = 9999)), /di luar sprite sheet/);
    await rejects(await tamper(build().bytes, (d) => (d.get('parts').parts[0].assetId = 'X')), /sprite sheet yang tidak ada/);
    await rejects(await tamper(build().bytes, (d) => (d.get('assembly').layers[1].groupId = 'zzz')), /grup yang tidak ada/);
    await rejects(await tamper(build().bytes, (d) => (d.get('assembly').layers = [])), /tidak memiliki layer/);
  });
  it('rig rusak ditolak: induk hilang, siklus, binding ke bone/layer tak ada, peran asing', async () => {
    await rejects(await tamper(build().bytes, (d) => (d.get('rig').bones[1].parentId = 'hantu')), /Rig tidak valid/);
    await rejects(await tamper(build().bytes, (d) => (d.get('rig').bones[0].parentId = 'head')), /Rig tidak valid/);
    await rejects(await tamper(build().bytes, (d) => (d.get('rig').bindings[0].boneId = 'hantu')), /Rig tidak valid/);
    await rejects(await tamper(build().bytes, (d) => (d.get('rig').bindings[0].layerId = 'hantu')), /layer yang tidak ada/);
    await rejects(await tamper(build().bytes, (d) => (d.get('rig').bones[0].role = 'dewa')), /peran/);
    await rejects(await tamper(build().bytes, (d) => (d.get('rig').bones[0].limitMin = 5)), /Rig tidak valid/);
  });
  it('tekstur: ukuran tidak cocok metadata, bukan gambar, berkas hilang', async () => {
    await rejects(await tamper(build().bytes, (d) => (d.get('assets').assets[0].width = 7)), /tidak sesuai metadata/);
    await rejects(await tamper(build().bytes, (_d, f) => f.set('textures/t0001.png', new Uint8Array(40).fill(9))), /bukan gambar/);
    await rejects(await tamper(build().bytes, (d) => (d.get('assets').assets[0].file = 'textures/tidak-ada.png')), /tidak ada dalam paket/);
    await rejects(await tamper(build().bytes, (d) => (d.get('assets').assets[0].width = LIMITS.maxTextureDim + 1)), /Ukuran sprite sheet/);
  });
  it('jumlah aset/bagian/layer melebihi batas ditolak', async () => {
    await rejects(await tamper(build().bytes, (d) => (d.get('assembly').layers = Array.from({ length: LIMITS.maxLayers + 1 }, (_, i) => ({ ...d.get('assembly').layers[0], id: `x${i}` })))), /terlalu banyak/);
  });
});

describe('versi format dan migrasi', () => {
  it('migrasi berurutan dari versi lama ke terbaru', () => {
    const seen: number[] = [];
    const m = { 1: (d: Record<string, unknown>) => (seen.push(1), { ...d, a: 1 }), 2: (d: Record<string, unknown>) => (seen.push(2), { ...d, b: 2 }) };
    expect(migrateDocs({}, 1, m, 3)).toEqual({ a: 1, b: 2 });
    expect(seen).toEqual([1, 2]);
    expect(migrateDocs({ x: 1 }, 3, m, 3)).toEqual({ x: 1 });
    expect(() => migrateDocs({}, 1, { 1: m[1] }, 3)).toThrow(/jalur migrasi/);
  });
});
