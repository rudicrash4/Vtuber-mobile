// Kanvas atlas berbasis browser untuk PSD Importer: menyalin piksel layer ke atlas lalu menyandikan PNG.
import type { AtlasCanvas, AtlasFactory } from '../../core/psd/pipeline';
import type { Rect } from '../../core/psd/trim';

type Surface = HTMLCanvasElement | OffscreenCanvas;

function makeSurface(w: number, h: number): Surface {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

export const browserAtlasFactory: AtlasFactory = {
  create(width: number, height: number): AtlasCanvas {
    let surface: Surface | null = makeSurface(width, height);
    const ctx = surface.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
    if (!ctx) throw new Error('Browser tidak dapat membuat kanvas untuk atlas (memori tidak cukup?).');
    return {
      draw(rgba: Uint8ClampedArray, srcW: number, srcH: number, src: Rect, dx: number, dy: number) {
        // putImageData menyalin piksel apa adanya (tanpa pencampuran alpha) dan memotong ke kotak `src`.
        const img = new ImageData(rgba as Uint8ClampedArray<ArrayBuffer>, srcW, srcH);
        ctx.putImageData(img, dx - src.x, dy - src.y, src.x, src.y, src.w, src.h);
      },
      async encode(): Promise<ArrayBuffer> {
        if (!surface) throw new Error('Kanvas sudah dilepas.');
        const blob: Blob =
          'convertToBlob' in surface
            ? await surface.convertToBlob({ type: 'image/png' })
            : await new Promise<Blob>((res, rej) => (surface as HTMLCanvasElement).toBlob((b) => (b ? res(b) : rej(new Error('Gagal menyandikan PNG.'))), 'image/png'));
        return blob.arrayBuffer();
      },
      dispose() {
        if (surface) {
          surface.width = 0;
          surface.height = 0;
          surface = null;
        }
      },
    };
  },
};
