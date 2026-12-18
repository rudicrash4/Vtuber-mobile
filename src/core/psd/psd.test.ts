import { describe, expect, it } from 'vitest';
import { defaultImportName, suggestCategory } from './categorize';
import { defaultSelection, flatten, nodeState, selectedInOrder, setNodeSelected, toggleNode } from './tree';
import { packAtlases } from './atlas';
import { opaqueBounds, to8bit } from './trim';
import { PSD_LIMITS, checkSelected, validatePsdFile } from './limits';
import { ImportCancelled, runPsdImport, type AtlasFactory, type ImportBatchItem, type PsdSession } from './pipeline';
import type { PsdDoc, PsdNode } from './types';
import { isKnownCategory } from '../categories';

let seq = 0;
function node(name: string, over: Partial<PsdNode> = {}): PsdNode {
  return { id: `n${seq++}`, name, kind: 'layer', hidden: false, opacity: 1, blendMode: 'normal', bounds: { left: 0, top: 0, right: 10, bottom: 10 }, hasPixels: true, features: [], children: [], ...over };
}
const group = (name: string, children: PsdNode[], over: Partial<PsdNode> = {}) => node(name, { kind: 'group', hasPixels: false, children, ...over });
const doc = (roots: PsdNode[]): PsdDoc => ({ fileName: 'x.psd', fileBytes: 1000, width: 100, height: 100, bitsPerChannel: 8, roots });

describe('suggestCategory', () => {
  it('memetakan nama umum ke kategori yang valid', () => {
    const cases: Array<[string, string]> = [
      ['Head', 'head'], ['Face', 'head'], ['Eye_L', 'eyes'], ['pupil R', 'pupils'], ['Eyebrow', 'eyebrows'],
      ['Mouth open', 'mouth'], ['Hair Front', 'hair_front'], ['hair_back', 'hair_back'], ['HairSide', 'hair_side'],
      ['Neck', 'neck'], ['Chest', 'chest'], ['Abdomen', 'abdomen'], ['Waist', 'waist'], ['Ribbon', 'accessory'],
      ['Layer 12', 'custom'], ['mata kiri', 'eyes'], ['rambut belakang', 'hair_back'],
    ];
    for (const [name, cat] of cases) {
      const s = suggestCategory(name);
      expect(s.category).toBe(cat);
      expect(isKnownCategory(s.category)).toBe(true);
    }
  });
  it('mendeteksi sisi dan menandai layer yang sebaiknya diabaikan', () => {
    expect(suggestCategory('Eye_L').side).toBe('left');
    expect(suggestCategory('eye right').side).toBe('right');
    expect(suggestCategory('Eye').side).toBe(null);
    expect(suggestCategory('Background').ignore).toBe(true);
    expect(suggestCategory('sketch').ignore).toBe(true);
  });
  it('memakai nama grup bila nama layer tidak dikenal', () => {
    expect(suggestCategory('Layer 3', ['Body', 'Mouth']).category).toBe('mouth');
    expect(suggestCategory('Layer 3', ['Misc']).category).toBe('custom');
    expect(suggestCategory('Layer 3', ['Misc']).matched).toBe(false);
  });
  it('nama impor bawaan rapi', () => {
    expect(defaultImportName('  Eye  ', 'x')).toBe('Eye');
    expect(defaultImportName('   ', 'fallback')).toBe('fallback');
  });
});

describe('tree', () => {
  const a = node('a'), b = node('b', { hidden: true }), e = node('empty', { bounds: { left: 0, top: 0, right: 0, bottom: 0 } });
  const g = group('G', [a, b]);
  const adj = node('adj', { hasPixels: false });
  const hiddenGroup = group('HG', [node('inner')], { hidden: true });
  const roots = [g, e, adj, hiddenGroup];

  it('urutan belakang -> depan dan path grup', () => {
    const f = flatten(roots).filter((x) => x.node.kind === 'layer');
    expect(f.map((x) => x.node.name)).toEqual(['a', 'b', 'empty', 'adj', 'inner']);
    expect(f[0].path).toEqual(['G']);
    expect(f.map((x) => x.stack)).toEqual([0, 1, 2, 3, 4]);
    expect(f[4].effectiveHidden).toBe(true);
  });
  it('seleksi bawaan: terlihat, berpiksel, tidak kosong, tidak diabaikan', () => {
    const sel = defaultSelection(roots);
    expect([...sel]).toEqual([a.id]);
    expect([...defaultSelection(roots, new Set([a.id]))]).toEqual([]);
  });
  it('memilih grup memilih anak saja (tanpa duplikasi grup + anak)', () => {
    const s = setNodeSelected(g, new Set(), true);
    expect([...s].sort()).toEqual([a.id, b.id].sort());
    expect(nodeState(g, s)).toBe('all');
    expect(nodeState(g, toggleNode(a, s))).toBe('some');
    expect(nodeState(e, s)).toBe('disabled');
    expect(nodeState(adj, s)).toBe('disabled');
    expect(selectedInOrder(roots, s).map((x) => x.node.name)).toEqual(['a', 'b']);
    expect(selectedInOrder(roots, new Set([g.id, e.id, adj.id]))).toEqual([]);
  });
});

describe('trim, atlas, limits', () => {
  it('opaqueBounds dan to8bit', () => {
    const d = new Uint8ClampedArray(4 * 4 * 4);
    d[(1 * 4 + 2) * 4 + 3] = 255;
    expect(opaqueBounds({ width: 4, height: 4, data: d })).toEqual({ x: 2, y: 1, w: 1, h: 1 });
    expect(opaqueBounds({ width: 4, height: 4, data: new Uint8ClampedArray(64) })).toBe(null);
    expect(Array.from(to8bit({ width: 1, height: 1, data: new Uint16Array([65535, 256, 0, 65535]) }))).toEqual([255, 1, 0, 255]);
  });
  it('packAtlases menjaga urutan, tidak tumpang tindih, dan memecah atlas', () => {
    const items = Array.from({ length: 5 }, (_, i) => ({ key: `k${i}`, w: 60, h: 60 }));
    const r = packAtlases(items, 128, 2);
    expect(r.atlases.length).toBeGreaterThan(1);
    expect(r.atlases.flatMap((x) => x.items.map((p) => p.key))).toEqual(items.map((i) => i.key));
    for (const at of r.atlases) {
      expect(at.width).toBeLessThanOrEqual(128);
      expect(at.height).toBeLessThanOrEqual(128);
      for (const p of at.items) {
        expect(p.x + p.w).toBeLessThanOrEqual(at.width);
        expect(p.y + p.h).toBeLessThanOrEqual(at.height);
      }
    }
    expect(packAtlases([{ key: 'big', w: 500, h: 10 }], 128, 2).oversized).toEqual(['big']);
  });
  it('batas berkas dan piksel', () => {
    expect(validatePsdFile({ name: 'a.png', size: 10 }).errors.length).toBe(1);
    expect(validatePsdFile({ name: 'a.psb', size: 10 }).errors.length).toBe(1);
    expect(validatePsdFile({ name: 'a.PSD', size: 10 }).errors).toEqual([]);
    expect(validatePsdFile({ name: 'a.psd', size: 0 }).errors.length).toBe(1);
    expect(validatePsdFile({ name: 'a.psd', size: PSD_LIMITS.maxFileBytes + 1 }).errors.length).toBe(1);
    expect(checkSelected([{ w: 6000, h: 6000 }, { w: 6000, h: 6000 }, { w: 6000, h: 6000 }]).errors.length).toBe(1);
    expect(checkSelected([{ w: 10, h: 10 }]).errors).toEqual([]);
  });
});

// ---- pipeline dengan parser/kanvas/sink palsu ----
function solid(w: number, h: number, inner?: { x: number; y: number; w: number; h: number }, alpha = 255) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const inside = !inner || (x >= inner.x && x < inner.x + inner.w && y >= inner.y && y < inner.y + inner.h);
    if (inside) { const i = (y * w + x) * 4; d[i] = 10; d[i + 1] = 20; d[i + 2] = 30; d[i + 3] = alpha; }
  }
  return { width: w, height: h, data: d };
}
function fakeSession(d: PsdDoc, pixels: Record<string, ReturnType<typeof solid> | null | Error>) {
  const log = { reads: 0, disposed: false };
  const s: PsdSession = {
    doc: d,
    readLayer(id) {
      log.reads++;
      const p = pixels[id];
      if (p instanceof Error) throw p;
      return p ?? null;
    },
    dispose() { log.disposed = true; },
  };
  return { s, log };
}
function fakeAtlas() {
  const st = { created: 0, disposed: 0, draws: [] as Array<{ dx: number; dy: number; w: number; h: number }>, failDraw: false };
  const f: AtlasFactory = {
    create() {
      st.created++;
      return {
        draw(_r, _w, _h, src, dx, dy) { if (st.failDraw) throw new Error('boom'); st.draws.push({ dx, dy, w: src.w, h: src.h }); },
        async encode() { return new ArrayBuffer(8); },
        dispose() { st.disposed++; },
      };
    },
  };
  return { f, st };
}
let idc = 0;
const base = { newId: () => `id${idc++}` };

async function rejection(p: Promise<unknown>): Promise<Error> {
  try {
    await p;
  } catch (e) {
    return e as Error;
  }
  throw new Error('diharapkan ditolak, tetapi berhasil');
}

describe('runPsdImport', () => {
  const back = node('Back', { bounds: { left: 5, top: 7, right: 25, bottom: 27 } });
  const front = node('Front', { bounds: { left: -4, top: 0, right: 6, bottom: 10 } });
  const hid = node('Hid', { hidden: true });
  const emp = node('Empty');
  const d = doc([group('Body', [back, front]), hid, emp]);
  const px = { [back.id]: solid(20, 20, { x: 3, y: 4, w: 5, h: 6 }, 128), [front.id]: solid(10, 10), [hid.id]: solid(10, 10), [emp.id]: solid(10, 10, undefined, 0) };
  const ch = (n: PsdNode, cat = 'custom') => ({ nodeId: n.id, name: n.name, category: cat });

  it('menyimpan urutan, posisi dokumen (offset negatif, trim), alpha, dan melewati layer kosong', async () => {
    const { s, log } = fakeSession(d, px);
    const { f, st } = fakeAtlas();
    const committed: ImportBatchItem[][] = [];
    // sengaja dibalik: urutan hasil harus mengikuti tumpukan, bukan urutan pilihan
    const res = await runPsdImport({ ...base, session: s, choices: [ch(front, 'head'), ch(back), ch(emp)], atlas: f, sink: { commit: async (i) => { committed.push(i); } } });
    expect(res.assets).toBe(1);
    expect(res.parts).toBe(2);
    expect(res.skipped.map((k) => k.name)).toEqual(['Empty']);
    const parts = committed[0][0].parts;
    expect(parts.map((p) => p.name)).toEqual(['Back', 'Front']);
    expect(parts[0].source).toMatchObject({ left: 8, top: 11, stack: 0, path: ['Body'], opacity: 1, kind: 'psd' });
    expect(parts[0].w).toBe(5);
    expect(parts[0].h).toBe(6);
    expect(parts[1].source).toMatchObject({ left: -4, top: 0, stack: 1 });
    expect(parts[1].category).toBe('head');
    expect(parts[0].source!.hidden).toBe(false);
    expect(committed[0][0].asset.origin).toMatchObject({ kind: 'psd', docW: 100, layerCount: 2 });
    expect(st.created).toBe(1);
    expect(st.disposed).toBe(1);
    expect(log.reads).toBeGreaterThan(0);
  });
  it('layer tersembunyi dapat diimpor bila dipilih pengguna', async () => {
    const { s } = fakeSession(d, px);
    const { f } = fakeAtlas();
    let committedHidden = false;
    const res = await runPsdImport({ ...base, session: s, choices: [ch(hid)], atlas: f, sink: { commit: async (i) => { committedHidden = i[0].parts[0].source!.hidden === true; } } });
    expect(res.parts).toBe(1);
    expect(committedHidden).toBe(true);
  });
  it('rollback: sink gagal -> galat sampai ke pemanggil dan kanvas dilepas', async () => {
    const { s } = fakeSession(d, px);
    const { f, st } = fakeAtlas();
    expect((await rejection(runPsdImport({ ...base, session: s, choices: [ch(back)], atlas: f, sink: { commit: async () => { throw new Error('QuotaExceeded'); } } }))).message).toBe('QuotaExceeded');
    expect(st.disposed).toBe(st.created);
  });
  it('gagal menggambar -> seluruh impor dibatalkan, sink tidak dipanggil', async () => {
    const { s } = fakeSession(d, px);
    const { f, st } = fakeAtlas();
    st.failDraw = true;
    let called = false;
    expect((await rejection(runPsdImport({ ...base, session: s, choices: [ch(back)], atlas: f, sink: { commit: async () => { called = true; } } }))).message.includes('Tidak ada yang disimpan')).toBe(true);
    expect(called).toBe(false);
    expect(st.disposed).toBe(st.created);
  });
  it('layer tak terbaca dilewati dengan alasan; semua gagal -> galat', async () => {
    const { s } = fakeSession(d, { ...px, [back.id]: new RangeError('Array buffer allocation failed') });
    const { f } = fakeAtlas();
    const res = await runPsdImport({ ...base, session: s, choices: [ch(back), ch(front)], atlas: f, sink: { commit: async () => {} } });
    expect(res.skipped[0].reason.includes('memori')).toBe(true);
    expect(res.parts).toBe(1);
    const only = fakeSession(d, { [back.id]: null });
    expect((await rejection(runPsdImport({ ...base, session: only.s, choices: [ch(back)], atlas: f, sink: { commit: async () => {} } }))).message.includes('Tidak ada layer')).toBe(true);
  });
  it('pembatalan sebelum simpan tidak menyimpan apa pun', async () => {
    const { s } = fakeSession(d, px);
    const { f, st } = fakeAtlas();
    const ac = new AbortController();
    let called = false;
    const p = runPsdImport({ ...base, session: s, choices: [ch(back), ch(front)], atlas: f, signal: ac.signal, onProgress: (pr) => { if (pr.phase === 'menyusun') ac.abort(); }, sink: { commit: async () => { called = true; } } });
    expect(await rejection(p)).toBeInstanceOf(ImportCancelled);
    expect(called).toBe(false);
    expect(st.disposed).toBe(st.created);
  });
  it('tidak ada pilihan / melebihi batas piksel -> galat jelas', async () => {
    const { s } = fakeSession(d, px);
    const { f } = fakeAtlas();
    expect((await rejection(runPsdImport({ ...base, session: s, choices: [], atlas: f, sink: { commit: async () => {} } }))).message.includes('Tidak ada layer terpilih')).toBe(true);
    const huge = node('Huge', { bounds: { left: 0, top: 0, right: 8192, bottom: 8192 } });
    const huge2 = node('Huge2', { bounds: { left: 0, top: 0, right: 8192, bottom: 8192 } });
    const d2 = doc([huge, huge2]);
    const s2 = fakeSession(d2, {});
    await rejection(runPsdImport({ ...base, session: s2.s, choices: [ch(huge), ch(huge2)], atlas: f, sink: { commit: async () => {} } }));
    expect(s2.log.reads).toBe(0);
  });
});
