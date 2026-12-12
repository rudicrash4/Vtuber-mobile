// Scheduler render tunggal (satu requestAnimationFrame loop) untuk animasi, physics, dan penggambaran.
// Terpisah dari inferensi tracking: tracking menghasilkan data terbaru, scheduler ini yang menggerakkan avatar.
//
// - Delta time dari stempel waktu rAF, dibatasi MAX_DT (tab kembali aktif tidak melonjak).
// - Berhenti sendiri (tidur) saat tidak ada yang bergerak; dibangunkan lewat wake().
// - Dijeda saat tab tersembunyi; dilanjutkan saat terlihat (dt di-reset).
// - Dibatasi sesuai target FPS profil (hemat baterai pada profil Performa).

import { MAX_DT } from './engine';
import { clamp } from './types';

export interface SchedEnv {
  now(): number;
  raf(cb: (t: number) => void): number;
  caf(id: number): void;
  hidden(): boolean;
  onVisibility(cb: () => void): () => void;
}

export function browserSchedEnv(): SchedEnv {
  return {
    now: () => performance.now(),
    raf: (cb) => requestAnimationFrame(cb),
    caf: (id) => cancelAnimationFrame(id),
    hidden: () => document.hidden || document.visibilityState === 'hidden',
    onVisibility: (cb) => {
      document.addEventListener('visibilitychange', cb);
      return () => document.removeEventListener('visibilitychange', cb);
    },
  };
}

export interface SchedMetrics {
  /** frame yang benar-benar dijalankan per detik (render) */
  renderFps: number;
  /** rata-rata durasi tick (ms) */
  frameMs: number;
  running: boolean;
}

export class FrameScheduler {
  private id: number | null = null;
  private lastT: number | null = null;
  private lastRun = -Infinity;
  private disposed = false;
  /** true selama tick berjalan (callback onFrame boleh membaca metrics dari dalam tick) */
  private inFrame = false;
  private fpsStart = 0;
  private fpsCount = 0;
  private m: SchedMetrics = { renderFps: 0, frameMs: 0, running: false };
  private offVis: () => void;
  /** jumlah tick yang dijalankan sejak dibuat */
  ticks = 0;

  constructor(
    private readonly env: SchedEnv,
    private readonly tick: (dt: number, nowMs: number) => boolean,
    private targetFps = 30,
    private readonly onResume?: () => void,
  ) {
    this.offVis = env.onVisibility(() => {
      if (this.disposed) return;
      if (env.hidden()) this.pause();
      else {
        this.onResume?.();
        this.wake();
      }
    });
  }

  setTarget(fps: number): void {
    this.targetFps = clamp(fps, 5, 120);
  }

  get running(): boolean {
    return this.id !== null || this.inFrame;
  }

  metrics(): SchedMetrics {
    return { ...this.m, running: this.running };
  }

  /** Membangunkan loop (idempoten). Tidak berjalan saat tab tersembunyi. */
  wake(): void {
    if (this.disposed || this.id !== null || this.env.hidden()) return;
    this.lastT = null;
    this.fpsStart = this.env.now();
    this.fpsCount = 0;
    this.id = this.env.raf((t) => this.frame(t));
  }

  private pause(): void {
    if (this.id !== null) this.env.caf(this.id);
    this.id = null;
    this.lastT = null;
    this.m = { ...this.m, renderFps: 0 };
  }

  stop(): void {
    this.pause();
  }

  private frame(t: number): void {
    this.id = null;
    if (this.disposed) return;
    if (this.env.hidden()) {
      this.lastT = null;
      return;
    }
    const interval = 1000 / this.targetFps;
    if (this.lastT !== null && t - this.lastRun < interval * 0.9) {
      this.id = this.env.raf((n) => this.frame(n)); // lewati frame (throttle), tanpa tick
      return;
    }
    const dt = this.lastT === null ? 0 : clamp((t - this.lastT) / 1000, 0, MAX_DT);
    this.lastT = t;
    this.lastRun = t;
    const t0 = this.env.now();
    let keep = false;
    this.inFrame = true;
    try {
      keep = this.tick(dt, t);
    } catch (e) {
      // satu tick gagal tidak boleh mematikan aplikasi; hentikan loop dan teruskan galat ke konsol
      console.error('Scheduler animasi berhenti karena galat:', e);
      keep = false;
    }
    this.inFrame = false;
    this.ticks++;
    const cost = this.env.now() - t0;
    this.m.frameMs = this.m.frameMs === 0 ? cost : this.m.frameMs + (cost - this.m.frameMs) * 0.1;
    this.fpsCount++;
    const span = t - this.fpsStart;
    if (span >= 1000) {
      this.m.renderFps = Math.round((this.fpsCount * 1000) / span);
      this.fpsStart = t;
      this.fpsCount = 0;
    }
    if (keep && !this.disposed) this.id = this.env.raf((n) => this.frame(n));
    else {
      this.lastT = null; // tidur: bangun berikutnya mulai dengan dt = 0
      this.m.renderFps = 0;
    }
  }

  dispose(): void {
    this.disposed = true;
    this.pause();
    this.offVis();
  }
}

/** Lingkungan palsu untuk tes: waktu dan rAF dikendalikan manual. */
export class FakeSchedEnv implements SchedEnv {
  t = 0;
  hiddenFlag = false;
  private cbs = new Map<number, (t: number) => void>();
  private nextId = 1;
  private vis = new Set<() => void>();
  now = () => this.t;
  raf = (cb: (t: number) => void) => {
    const id = this.nextId++;
    this.cbs.set(id, cb);
    return id;
  };
  caf = (id: number) => {
    this.cbs.delete(id);
  };
  hidden = () => this.hiddenFlag;
  onVisibility = (cb: () => void) => {
    this.vis.add(cb);
    return () => this.vis.delete(cb);
  };
  get pending(): number {
    return this.cbs.size;
  }
  get listeners(): number {
    return this.vis.size;
  }
  /** Maju `ms` lalu jalankan callback rAF yang menunggu (satu "frame" tampilan). */
  frame(ms = 1000 / 60): void {
    this.t += ms;
    const run = [...this.cbs.values()];
    this.cbs.clear();
    for (const cb of run) cb(this.t);
  }
  setHidden(h: boolean): void {
    this.hiddenFlag = h;
    for (const v of [...this.vis]) v();
  }
}
