// Adaptor parser PSD (Fase 6.1) memakai library `ag-psd` (MIT). Satu-satunya berkas yang mengimpor ag-psd.
// Library dimuat MALAS (dynamic import) hanya ketika PSD Importer dipakai, sehingga tidak membebani startup.
//
// Pembacaan dua tahap sesuai panduan keamanan ag-psd: (1) struktur saja dengan `useRawData` (tanpa mendekode bitmap),
// (2) piksel didekode per layer lewat `getLayerImageData` setelah ukuran diperiksa.

import type { Layer, Psd } from 'ag-psd';
import { PSD_LIMITS } from '../../core/psd/limits';
import type { PsdParser, PsdSession } from '../../core/psd/pipeline';
import type { Pixels } from '../../core/psd/trim';
import type { PsdFeature, PsdNode } from '../../core/psd/types';

export class PsdFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PsdFormatError';
  }
}

const NORMAL_BLEND = new Set(['normal', 'pass through']);
const COLOR_MODE_RGB = 3;

function featuresOf(l: Layer, nonRgb: boolean): PsdFeature[] {
  const f: PsdFeature[] = [];
  if (l.blendMode && !NORMAL_BLEND.has(l.blendMode)) f.push('blend-mode');
  if (l.clipping) f.push('clipping');
  if (l.adjustment) f.push('adjustment');
  if (l.placedLayer) f.push('smart-object');
  if (l.effects && Object.keys(l.effects).some((k) => k !== 'disabled' && k !== 'scale' && (l.effects as Record<string, unknown>)[k])) f.push('effects');
  if (l.text) f.push('text');
  if (l.vectorMask || l.vectorFill || l.vectorStroke || l.vectorOrigination) f.push('vector');
  if ((l.mask && !l.mask.disabled) || (l.realMask && !l.realMask.disabled)) f.push('mask');
  if (nonRgb) f.push('cmyk-or-gray');
  return f;
}

/** Dibuat tanpa canvas: ag-psd hanya butuh pembuat ImageData biasa saat mendekode piksel. */
function plainImageData(width: number, height: number): ImageData {
  return { width, height, data: new Uint8ClampedArray(width * height * 4), colorSpace: 'srgb' } as ImageData;
}
function noCanvas(): HTMLCanvasElement {
  throw new Error('Canvas tidak dipakai oleh PSD Importer.');
}

export const agPsdParser: PsdParser = {
  async open(buffer, file) {
    const ag = await import('ag-psd');
    // `createCanvas` bawaan (document) dipertahankan bila ada; ImageData tidak bergantung pada DOM.
    ag.initializeCanvas(typeof document !== 'undefined' ? (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h }) : noCanvas, plainImageData);

    let psd: Psd;
    try {
      psd = ag.readPsd(buffer, { useRawData: true, useRawThumbnail: true, skipThumbnail: true, throwForMissingFeatures: false });
    } catch (e) {
      throw new PsdFormatError('Berkas bukan PSD yang valid atau rusak. Pastikan berkas tidak terpotong dan disimpan sebagai PSD (bukan PSB).');
    }

    const bits = psd.bitsPerChannel ?? 8;
    const nonRgb = psd.colorMode !== undefined && psd.colorMode !== COLOR_MODE_RGB;
    const layers = new Map<string, Layer>();
    let counter = 0;
    const convert = (l: Layer): PsdNode => {
      const id = `n${counter++}`;
      const isGroup = Array.isArray(l.children);
      const node: PsdNode = {
        id,
        name: l.name ?? (isGroup ? 'Grup' : 'Layer'),
        kind: isGroup ? 'group' : 'layer',
        hidden: !!l.hidden,
        opacity: l.opacity ?? 1,
        blendMode: l.blendMode ?? 'normal',
        bounds: { left: l.left ?? 0, top: l.top ?? 0, right: l.right ?? 0, bottom: l.bottom ?? 0 },
        hasPixels: !isGroup && !l.adjustment,
        features: featuresOf(l, nonRgb),
        children: [],
      };
      layers.set(id, l);
      if (isGroup) node.children = (l.children ?? []).map(convert);
      return node;
    };
    const roots = (psd.children ?? []).map(convert);

    let disposed = false;
    const session: PsdSession = {
      doc: { fileName: file.name, fileBytes: file.size, width: psd.width, height: psd.height, bitsPerChannel: bits, roots },
      readLayer(nodeId: string): Pixels | null {
        if (disposed) throw new Error('Sesi PSD sudah ditutup.');
        const l = layers.get(nodeId);
        if (!l) return null;
        const w = Math.max(0, (l.right ?? 0) - (l.left ?? 0));
        const h = Math.max(0, (l.bottom ?? 0) - (l.top ?? 0));
        if (w * h > PSD_LIMITS.maxLayerPixels) throw new Error('layer terlalu besar');
        const px = ag.getLayerImageData(l);
        if (!px) return null;
        return { width: px.width, height: px.height, data: px.data as Pixels['data'] };
      },
      dispose() {
        disposed = true;
        layers.clear();
      },
    };
    return session;
  },
};
