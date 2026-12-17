// Pratinjau komposit dokumen PSD untuk kartu Pustaka: layer digambar pada posisi dokumen aslinya
// (urutan tumpukan, opacity, dan visibilitas PSD). Hanya untuk tampilan; data layer tidak diratakan.
import type { Part } from './core/model';
import type { SpriteAsset } from './core/project';

const MAX_SIDE = 320;

export async function composePsdPreview(asset: SpriteAsset, parts: Part[]): Promise<Blob | null> {
  const psd = parts.filter((p) => p.source?.kind === 'psd');
  if (psd.length === 0 || !asset.origin) return null;
  const { docW, docH } = asset.origin;
  const scale = Math.min(1, MAX_SIDE / Math.max(docW, docH));
  const w = Math.max(1, Math.round(docW * scale));
  const h = Math.max(1, Math.round(docH * scale));
  const bmp = await createImageBitmap(new Blob([asset.data], { type: asset.mime }));
  try {
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const g = canvas.getContext('2d');
    if (!g) return null;
    g.imageSmoothingQuality = 'high';
    for (const p of [...psd].sort((a, b) => a.source!.stack - b.source!.stack)) {
      const s = p.source!;
      if (s.hidden) continue;
      g.globalAlpha = Math.max(0, Math.min(1, s.opacity));
      g.drawImage(bmp, p.x, p.y, p.w, p.h, s.left * scale, s.top * scale, p.w * scale, p.h * scale);
    }
    const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/png'));
    canvas.width = 0;
    canvas.height = 0;
    return blob;
  } finally {
    bmp.close();
  }
}
