// Alur impor PSD (Fase 6.1): layer terpilih -> PNG atlas transparan + bagian (Part) dengan posisi dokumen.
// Murni: parser, kanvas, dan penyimpanan masuk lewat antarmuka sehingga seluruh alur teruji tanpa browser.
//
// Memori: layer didekode SATU per satu (dua kali: ukur batas piksel, lalu gambar ke atlas) dan buffernya
// dilepas segera; hanya satu atlas yang hidup pada satu waktu.

import type { Part, PartSource } from '../model';
import type { SpriteAsset } from '../project';
import { packAtlases } from './atlas';
import { checkSelected, PSD_LIMITS } from './limits';
import { boundsSize, selectedInOrder } from './tree';
import { opaqueBounds, to8bit, type Pixels, type Rect } from './trim';
import type { PsdDoc } from './types';

// ---- antarmuka (diimplementasikan di src/platform/web) ----
export interface PsdSession {
  readonly doc: PsdDoc;
  /** Mendekode piksel SATU layer. null bila parser tidak dapat mengekstraknya. Melempar bila gagal. */
  readLayer(nodeId: string): Pixels | null;
  dispose(): void;
}
export interface PsdParser {
  open(buffer: ArrayBuffer, file: { name: string; size: number }): Promise<PsdSession>;
}
export interface AtlasCanvas {
  /** menyalin kotak `src` dari piksel RGBA 8-bit (lebar srcW) ke (dx,dy) tanpa pencampuran */
  draw(rgba: Uint8ClampedArray, srcW: number, srcH: number, src: Rect, dx: number, dy: number): void;
  encode(): Promise<ArrayBuffer>;
  dispose(): void;
}
export interface AtlasFactory {
  create(width: number, height: number): AtlasCanvas;
}

export type NewAsset = Omit<SpriteAsset, 'id' | 'projectId' | 'createdAt'>;
export type NewPart = Omit<Part, 'projectId' | 'assetId' | 'createdAt' | 'order'>;
export interface ImportBatchItem {
  asset: NewAsset;
  parts: NewPart[];
}
/** Menyimpan semua item dalam SATU transaksi: seluruhnya berhasil atau tidak ada yang tersimpan. */
export interface ImportSink {
  commit(items: ImportBatchItem[]): Promise<void>;
}

export interface EntryChoice {
  nodeId: string;
  name: string;
  category: string;
}

export type ImportPhase = 'mengukur' | 'menyusun' | 'menyimpan';
export interface Progress {
  phase: ImportPhase;
  done: number;
  total: number;
}

export interface ImportOptions {
  session: PsdSession;
  choices: readonly EntryChoice[];
  atlas: AtlasFactory;
  sink: ImportSink;
  newId: () => string;
  signal?: AbortSignal;
  onProgress?: (p: Progress) => void;
  /** memberi kesempatan UI menggambar ulang; bawaan: tidak melakukan apa-apa */
  yieldToUi?: () => Promise<void>;
}

export interface SkippedLayer {
  name: string;
  reason: string;
}
export interface ImportResult {
  assets: number;
  parts: number;
  skipped: SkippedLayer[];
}

export class ImportCancelled extends Error {
  constructor() {
    super('Impor dibatalkan. Tidak ada yang disimpan.');
    this.name = 'ImportCancelled';
  }
}

function errText(e: unknown): string {
  if (e instanceof RangeError || (e instanceof Error && /memory|allocation/i.test(e.message))) {
    return 'memori perangkat tidak cukup';
  }
  return e instanceof Error ? e.message : 'galat tidak dikenal';
}

export async function runPsdImport(o: ImportOptions): Promise<ImportResult> {
  const { session, signal } = o;
  const doc = session.doc;
  const tick = o.yieldToUi ?? (async () => {});
  const check = () => {
    if (signal?.aborted) throw new ImportCancelled();
  };

  const byId = new Map(selectedInOrder(doc.roots, new Set(o.choices.map((c) => c.nodeId))).map((e) => [e.node.id, e]));
  const ordered = o.choices.filter((c) => byId.has(c.nodeId)).sort((a, b) => byId.get(a.nodeId)!.stack - byId.get(b.nodeId)!.stack);
  if (ordered.length === 0) throw new Error('Tidak ada layer terpilih untuk diimpor.');

  const sizes = ordered.map((c) => boundsSize(byId.get(c.nodeId)!.node.bounds));
  const limit = checkSelected(sizes);
  if (limit.errors.length) throw new Error(limit.errors.join(' '));

  const skipped: SkippedLayer[] = [];
  // 1) ukur: kotak piksel tidak transparan per layer (decode satu per satu, langsung dilepas)
  const trims = new Map<string, Rect>();
  for (let i = 0; i < ordered.length; i++) {
    check();
    const c = ordered[i];
    o.onProgress?.({ phase: 'mengukur', done: i, total: ordered.length });
    await tick();
    try {
      let px: Pixels | null = session.readLayer(c.nodeId);
      if (!px) {
        skipped.push({ name: c.name, reason: 'parser tidak dapat mengekstrak piksel layer ini' });
        continue;
      }
      const r = opaqueBounds(px);
      px = null;
      if (!r) skipped.push({ name: c.name, reason: 'layer kosong (semua piksel transparan)' });
      else trims.set(c.nodeId, r);
    } catch (e) {
      skipped.push({ name: c.name, reason: `gagal membaca piksel: ${errText(e)}` });
    }
  }

  // 2) susun atlas (urutan belakang -> depan dipertahankan)
  const items = ordered.filter((c) => trims.has(c.nodeId)).map((c) => ({ key: c.nodeId, w: trims.get(c.nodeId)!.w, h: trims.get(c.nodeId)!.h }));
  if (items.length === 0) throw new Error('Tidak ada layer yang dapat diimpor. ' + skipped.map((s) => `${s.name}: ${s.reason}`).join('; '));
  const packed = packAtlases(items, PSD_LIMITS.atlasMaxSide, PSD_LIMITS.atlasPadding);
  for (const key of packed.oversized) {
    skipped.push({ name: ordered.find((c) => c.nodeId === key)!.name, reason: `lebih besar dari ${PSD_LIMITS.atlasMaxSide} piksel` });
  }

  // 3) gambar + enkode satu atlas pada satu waktu
  const base = doc.fileName.replace(/\.psd$/i, '') || 'psd';
  const batch: ImportBatchItem[] = [];
  const totalItems = packed.atlases.reduce((n, a) => n + a.items.length, 0);
  let done = 0;
  for (let ai = 0; ai < packed.atlases.length; ai++) {
    const a = packed.atlases[ai];
    check();
    const canvas = o.atlas.create(a.width, a.height);
    const parts: NewPart[] = [];
    try {
      for (const p of a.items) {
        check();
        o.onProgress?.({ phase: 'menyusun', done, total: totalItems });
        await tick();
        const c = ordered.find((x) => x.nodeId === p.key)!;
        const entry = byId.get(p.key)!;
        const r = trims.get(p.key)!;
        let px: Pixels | null = null;
        try {
          px = session.readLayer(p.key);
          if (!px) throw new Error('piksel tidak tersedia');
          canvas.draw(to8bit(px), px.width, px.height, r, p.x, p.y);
        } catch (e) {
          // layer yang tadinya terbaca lalu gagal: jangan menyimpan atlas dengan lubang diam-diam
          throw new Error(`Layer "${c.name}" gagal diekspor (${errText(e)}). Tidak ada yang disimpan.`);
        } finally {
          px = null;
        }
        const b = entry.node.bounds;
        const source: PartSource = {
          kind: 'psd',
          file: doc.fileName,
          docW: doc.width,
          docH: doc.height,
          left: b.left + r.x,
          top: b.top + r.y,
          stack: entry.stack,
          path: entry.path,
          layerName: entry.node.name,
          opacity: entry.node.opacity,
          blendMode: entry.node.blendMode,
          hidden: entry.effectiveHidden,
        };
        parts.push({ id: o.newId(), name: c.name, category: c.category, x: p.x, y: p.y, w: p.w, h: p.h, source });
        done++;
      }
      const data = await canvas.encode();
      batch.push({
        asset: {
          name: packed.atlases.length > 1 ? `${base} (${ai + 1})` : base,
          mime: 'image/png',
          size: data.byteLength,
          width: a.width,
          height: a.height,
          data,
          origin: { kind: 'psd', fileName: doc.fileName, docW: doc.width, docH: doc.height, layerCount: a.items.length },
        },
        parts,
      });
    } finally {
      canvas.dispose();
    }
  }

  // 4) simpan atomik; batal terakhir mungkin sebelum transaksi dimulai
  check();
  o.onProgress?.({ phase: 'menyimpan', done: totalItems, total: totalItems });
  await o.sink.commit(batch);
  return { assets: batch.length, parts: totalItems, skipped };
}
