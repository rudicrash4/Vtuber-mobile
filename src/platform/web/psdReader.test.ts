import { describe, expect, it } from 'vitest';
import { writePsd, type Layer } from 'ag-psd';
import { agPsdParser, PsdFormatError } from './psdReader';
import { flatten } from '../../core/psd/tree';
import { runPsdImport, type AtlasFactory } from '../../core/psd/pipeline';

function img(w: number, h: number, rgba: [number, number, number, number]) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) data.set(rgba, i * 4);
  return { width: w, height: h, data } as unknown as ImageData;
}
function build(children: Layer[], w = 64, h = 64): ArrayBuffer {
  return writePsd({ width: w, height: h, children }, { generateThumbnail: false });
}
const open = (b: ArrayBuffer) => agPsdParser.open(b, { name: 't.psd', size: b.byteLength });
const layer = (name: string, l: number, t: number, w: number, h: number, extra: Partial<Layer> = {}): Layer => ({
  name, left: l, top: t, right: l + w, bottom: t + h, imageData: img(w, h, [200, 100, 50, 255]), ...extra,
});

describe('psdReader (ag-psd asli)', () => {
  it('membaca struktur: grup bersarang, urutan, offset, hidden, opacity', async () => {
    const buf = build([
      layer('Bottom', 2, 3, 10, 8),
      { name: 'Grup', opened: true, children: [layer('In', -5, 4, 6, 6, { hidden: true, opacity: 0.5 })] },
      layer('Top', 20, 20, 4, 4),
    ]);
    const s = await open(buf);
    expect(s.doc.width).toBe(64);
    const f = flatten(s.doc.roots);
    expect(f.map((e) => e.node.name)).toEqual(['Bottom', 'Grup', 'In', 'Top']);
    expect(f[0].node.bounds).toEqual({ left: 2, top: 3, right: 12, bottom: 11 });
    expect(f[1].node.kind).toBe('group');
    expect(f[2].path).toEqual(['Grup']);
    expect(f[2].node.hidden).toBe(true);
    expect(f[2].node.bounds.left).toBe(-5);
    expect(Math.abs(f[2].node.opacity - 0.5)).toBeLessThan(0.01);
    s.dispose();
  });

  it('membaca piksel layer dengan alpha dan menandai fitur yang tidak didukung', async () => {
    const buf = build([
      { ...layer('Soft', 0, 0, 4, 4), imageData: img(4, 4, [10, 20, 30, 128]), blendMode: 'multiply' },
      layer('Clip', 0, 0, 4, 4, { clipping: true }),
    ]);
    const s = await open(buf);
    const [soft, clip] = flatten(s.doc.roots).map((e) => e.node);
    const px = s.readLayer(soft.id)!;
    expect(px.width).toBe(4);
    expect(px.data[3]).toBe(128);
    expect(px.data[0]).toBe(10);
    expect(soft.features).toContain('blend-mode');
    expect(clip.features).toContain('clipping');
    expect(soft.blendMode).toBe('multiply');
  });

  it('berkas rusak / bukan PSD -> PsdFormatError', async () => {
    let err: unknown;
    try { await open(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]).buffer); } catch (e) { err = e; }
    expect(err).toBeInstanceOf(PsdFormatError);
    let err2: unknown;
    const good = build([layer('A', 0, 0, 4, 4)]);
    try { await open(good.slice(0, 40)); } catch (e) { err2 = e; }
    expect(err2).toBeInstanceOf(PsdFormatError);
  });

  it('impor end-to-end (kanvas palsu): atlas, posisi, urutan, tanpa mengubah buffer PSD', async () => {
    const buf = build([layer('Back', 5, 6, 10, 10), layer('Front', 30, 2, 8, 8)]);
    const before = new Uint8Array(buf.slice(0));
    const s = await open(buf);
    const nodes = flatten(s.doc.roots).map((e) => e.node);
    const atlas: AtlasFactory = { create: () => ({ draw() {}, async encode() { return new ArrayBuffer(4); }, dispose() {} }) };
    let saved: unknown[] = [];
    const res = await runPsdImport({
      session: s, choices: nodes.map((n) => ({ nodeId: n.id, name: n.name, category: 'custom' })), atlas,
      sink: { commit: async (i) => { saved = i; } }, newId: (() => { let k = 0; return () => `p${k++}`; })(),
    });
    expect(res.parts).toBe(2);
    expect(saved.length).toBe(1);
    expect(new Uint8Array(buf)).toEqual(before);
  });
});
