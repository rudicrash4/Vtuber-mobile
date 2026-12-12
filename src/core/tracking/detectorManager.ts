// Detector manager tingkat aplikasi: satu detektor dipakai bersama oleh semua halaman (Lacak, Animasi).
// - Aman dari pemanggilan bersamaan: banyak `acquire()` berbarengan berbagi satu pemuatan.
// - Lease berbasis hitung acuan: detektor tidak ditutup selama masih dipakai.
// - Setelah lease terakhir dilepas, detektor tetap hangat selama `idleMs` agar navigasi ulang tidak memuat ulang model,
//   lalu ditutup untuk membebaskan memori/GPU.
// - Model pose dimuat malas (`ensurePose`), tidak menghambat tracking wajah.

import type { Detector, DetectorLoader, LoadPhase } from './detector';

export interface DetectorLease {
  readonly detector: Detector;
  /** true bila detektor sudah ada (tidak dimuat ulang untuk lease ini) */
  readonly cached: boolean;
  release(): void;
}

export interface AcquireOptions {
  onProgress?: (text: string, fraction?: number) => void;
  onTiming?: (phase: LoadPhase, ms: number) => void;
}

export interface DetectorProvider {
  acquire(opts?: AcquireOptions): Promise<DetectorLease>;
  ensurePose(lease: DetectorLease): Promise<void>;
}

export interface ManagerTimers {
  set(fn: () => void, ms: number): unknown;
  clear(id: unknown): void;
  now(): number;
}

const realTimers: ManagerTimers = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
  now: () => (typeof performance !== 'undefined' ? performance.now() : Date.now()),
};

export const DEFAULT_IDLE_MS = 60_000;

export class DetectorManager implements DetectorProvider {
  private detector: Detector | null = null;
  private loading: Promise<Detector> | null = null;
  private poseLoading: Promise<void> | null = null;
  private refs = 0;
  private idleTimer: unknown = null;
  private progressSubs = new Set<NonNullable<AcquireOptions['onProgress']>>();
  private timingSubs = new Set<NonNullable<AcquireOptions['onTiming']>>();
  /** berapa kali loader dipanggil (untuk tes/diagnostik) */
  loads = 0;
  closed = 0;

  constructor(
    private readonly loader: DetectorLoader,
    private readonly idleMs: number = DEFAULT_IDLE_MS,
    private readonly timers: ManagerTimers = realTimers,
  ) {}

  get ready(): boolean {
    return this.detector !== null;
  }
  get leases(): number {
    return this.refs;
  }
  get loadingNow(): boolean {
    return this.loading !== null;
  }

  async acquire(opts: AcquireOptions = {}): Promise<DetectorLease> {
    this.cancelIdle();
    this.refs++; // dihitung sejak diminta, sehingga pemuatan yang tertunda tidak ditutup oleh pelepasan lain
    let released = false;
    const wasCached = this.detector !== null;
    const unsub = this.subscribe(opts);
    try {
      const detector = this.detector ?? (await this.load());
      return {
        detector,
        cached: wasCached,
        release: () => {
          if (released) return;
          released = true;
          this.refs--;
          this.maybeIdle();
        },
      };
    } catch (e) {
      this.refs--;
      this.maybeIdle();
      throw e;
    } finally {
      unsub();
    }
  }

  private subscribe(opts: AcquireOptions): () => void {
    if (opts.onProgress) this.progressSubs.add(opts.onProgress);
    if (opts.onTiming) this.timingSubs.add(opts.onTiming);
    return () => {
      if (opts.onProgress) this.progressSubs.delete(opts.onProgress);
      if (opts.onTiming) this.timingSubs.delete(opts.onTiming);
    };
  }

  private load(): Promise<Detector> {
    if (this.loading) return this.loading;
    this.loads++;
    // Pose TIDAK dimuat di sini (malas): tracking wajah tidak menunggu model badan.
    const p = this.loader({
      pose: false,
      onProgress: (t, f) => {
        for (const s of [...this.progressSubs]) s(t, f);
      },
      onTiming: (phase, ms) => {
        for (const s of [...this.timingSubs]) s(phase, ms);
      },
    }).then(
      (d) => {
        this.detector = d;
        this.loading = null;
        return d;
      },
      (e) => {
        this.loading = null; // pemuatan berikutnya boleh mencoba lagi
        throw e;
      },
    );
    this.loading = p;
    return p;
  }

  /** Memuat model pose bila belum; panggilan bersamaan berbagi satu pemuatan. Kegagalan dilempar ke pemanggil. */
  ensurePose(lease: DetectorLease): Promise<void> {
    const d = lease.detector;
    if (d.hasPose) return Promise.resolve();
    if (this.poseLoading && this.detector === d) return this.poseLoading;
    const p = d.ensurePose().finally(() => {
      if (this.poseLoading === p) this.poseLoading = null;
    });
    this.poseLoading = p;
    return p;
  }

  private maybeIdle(): void {
    if (this.refs > 0 || !this.detector) return;
    this.cancelIdle();
    if (this.idleMs <= 0) this.closeNow();
    else this.idleTimer = this.timers.set(() => this.closeNow(), this.idleMs);
  }
  private cancelIdle(): void {
    if (this.idleTimer !== null) this.timers.clear(this.idleTimer);
    this.idleTimer = null;
  }
  private closeNow(): void {
    this.idleTimer = null;
    if (this.refs > 0 || !this.detector) return;
    const d = this.detector;
    this.detector = null;
    this.poseLoading = null;
    this.closed++;
    try {
      d.close();
    } catch {
      /* sudah ditutup */
    }
  }

  /** Menutup detektor segera bila tidak dipakai (mis. saat halaman ditutup). */
  purge(): void {
    this.cancelIdle();
    this.closeNow();
  }
}
