import { h } from './dom';

export interface Stage {
  wrap: HTMLElement;
  canvas: HTMLCanvasElement;
  size(): { w: number; h: number };
  /** Menjadwalkan penggambaran ulang pada frame berikutnya. */
  invalidate(): void;
  dispose(): void;
}

/**
 * Kanvas responsif dengan penanganan devicePixelRatio. `draw` menerima konteks yang sudah
 * diskalakan ke piksel CSS. `onFirstSize` dipanggil sekali saat ukuran pertama diketahui.
 */
export function createStage(
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void,
  onFirstSize?: (w: number, h: number) => void,
  /** Dipanggil setiap ukuran berubah setelah yang pertama (mis. panel dibuka); menerima ukuran lama. */
  onResize?: (w: number, h: number, prevW: number, prevH: number) => void,
  /** Bila diberikan, keadaan pan/zoom ditulis ke atribut data-view agar uji otomatis dapat memetakan koordinat. */
  view?: { scale: number; tx: number; ty: number },
): Stage {
  const canvas = h('canvas', { class: 'stage-canvas', role: 'img', 'aria-label': 'Kanvas editor' });
  const wrap = h('div', { class: 'stage' }, canvas);
  const ctx = canvas.getContext('2d');
  let w = 0;
  let h2 = 0;
  let raf = 0;
  let first = true;
  let disposed = false;

  const paint = () => {
    raf = 0;
    if (disposed || !ctx || w === 0 || h2 === 0) return;
    const dpr = window.devicePixelRatio || 1;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    draw(ctx, w, h2);
    if (view) canvas.dataset.view = `${view.scale},${view.tx},${view.ty}`;
  };

  const invalidate = () => {
    if (!raf && !disposed) raf = requestAnimationFrame(paint);
  };

  const ro = new ResizeObserver(() => {
    const rect = wrap.getBoundingClientRect();
    const nw = Math.floor(rect.width);
    const nh = Math.floor(rect.height);
    if (nw === 0 || nh === 0 || (nw === w && nh === h2)) return;
    const pw = w;
    const ph = h2;
    w = nw;
    h2 = nh;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h2 * dpr);
    if (first) {
      first = false;
      onFirstSize?.(w, h2);
    } else {
      onResize?.(w, h2, pw, ph);
    }
    invalidate();
  });
  ro.observe(wrap);

  return {
    wrap,
    canvas,
    size: () => ({ w, h: h2 }),
    invalidate,
    dispose() {
      disposed = true;
      ro.disconnect();
      if (raf) cancelAnimationFrame(raf);
    },
  };
}
