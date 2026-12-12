// Mesin tracking: satu loop tunggal yang menghubungkan kamera -> detektor -> pipeline.
// - Kamera dan model hanya dijalankan setelah `start()` (tindakan pengguna).
// - Satu loop (requestVideoFrameCallback bila ada, selain itu rAF); tidak ada loop ganda.
// - `stop()` mematikan kamera; loop tetap berjalan singkat untuk mengembalikan avatar ke netral dengan halus.
// - `dispose()` melepas kamera, model, dan listener (dipanggil saat berpindah halaman).

import { CameraError, type CameraManager } from './camera';
import { ModelLoadError, type Detector, type DetectorLoader } from './detector';
import type { TrackingPipeline, PipelineState } from './pipeline';
import { PROFILES } from './settings';

export type EngineState = 'berhenti' | 'memuat-model' | 'meminta-kamera' | 'berjalan' | 'galat';

export interface EngineError {
  kind: 'model' | 'camera' | 'runtime';
  code: string;
  message: string;
}

export interface EngineStats {
  /** FPS pemrosesan terukur (bukan jaminan) */
  fps: number;
  /** rata-rata waktu inferensi per siklus (ms) */
  inferMs: number;
  delegate: string | null;
}

export interface EngineEnv {
  now(): number;
  /** menjadwalkan callback frame berikutnya; mengembalikan id */
  schedule(cb: (t: number) => void, video: HTMLVideoElement | null): number;
  cancel(id: number, video: HTMLVideoElement | null): void;
  isHidden(): boolean;
  onVisibility(cb: () => void): () => void;
}

export function browserEnv(): EngineEnv {
  return {
    now: () => performance.now(),
    schedule(cb, video) {
      // video === null: tanpa kamera (mis. fase kembali ke netral), sehingga requestVideoFrameCallback tidak akan terpanggil
      const v = video as (HTMLVideoElement & { requestVideoFrameCallback?: (cb: (now: number) => void) => number }) | null;
      if (v && typeof v.requestVideoFrameCallback === 'function') return v.requestVideoFrameCallback(() => cb(performance.now()));
      return requestAnimationFrame((t) => cb(t));
    },
    cancel(id, video) {
      const v = video as (HTMLVideoElement & { cancelVideoFrameCallback?: (id: number) => void; requestVideoFrameCallback?: unknown }) | null;
      if (v && typeof v.requestVideoFrameCallback === 'function') v.cancelVideoFrameCallback?.(id);
      else cancelAnimationFrame(id);
    },
    isHidden: () => document.visibilityState === 'hidden',
    onVisibility(cb) {
      document.addEventListener('visibilitychange', cb);
      return () => document.removeEventListener('visibilitychange', cb);
    },
  };
}

const MAX_CONSECUTIVE_FAILURES = 5;

export class TrackingEngine {
  state: EngineState = 'berhenti';
  error: EngineError | null = null;
  progressText = '';
  progress: number | undefined;
  stats: EngineStats = { fps: 0, inferMs: 0, delegate: null };
  /** pesan informatif (mis. dijeda karena tab tidak aktif) */
  notice = '';

  private detector: Detector | null = null;
  private loopId: number | null = null;
  private loopVideo: HTMLVideoElement | null = null;
  private running = false; // loop deteksi aktif
  private settling = false; // loop hanya memajukan pipeline ke netral
  /** true bila scheduler luar (Fase 5) yang memajukan pipeline ke netral; engine tidak membuat loop sendiri */
  externalSettle = false;
  private cycle = 0;
  private lastProcess = -Infinity;
  private fpsWindowStart = 0;
  private fpsCount = 0;
  private inferAcc = 0;
  private failures = 0;
  private disposed = false;
  private startToken = 0;
  private listeners = new Set<(s: PipelineState | null) => void>();
  private stateListeners = new Set<() => void>();
  private offVis: (() => void) | null = null;
  private lastState: PipelineState | null = null;

  constructor(
    private readonly camera: CameraManager,
    private readonly pipeline: TrackingPipeline,
    private readonly video: HTMLVideoElement,
    private readonly loadDetector: DetectorLoader,
    private readonly env: EngineEnv = browserEnv(),
  ) {
    this.offVis = env.onVisibility(() => {
      if (env.isHidden() && (this.state === 'berjalan' || this.state === 'memuat-model' || this.state === 'meminta-kamera')) {
        this.stop();
        this.notice = 'Tracking dihentikan dan kamera dimatikan karena halaman tidak aktif. Tekan Mulai untuk melanjutkan.';
        this.emitState();
      }
    });
  }

  /** Dipanggil tiap siklus pemrosesan atau tick penetral (state null = tidak ada deteksi). */
  onFrame(fn: (s: PipelineState | null) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  onState(fn: () => void): () => void {
    this.stateListeners.add(fn);
    return () => this.stateListeners.delete(fn);
  }
  private emitState(): void {
    for (const l of [...this.stateListeners]) l();
  }
  private emitFrame(s: PipelineState | null): void {
    this.lastState = s;
    for (const l of [...this.listeners]) l(s);
  }

  get busy(): boolean {
    return this.state === 'memuat-model' || this.state === 'meminta-kamera' || this.state === 'berjalan';
  }
  get current(): PipelineState | null {
    return this.lastState;
  }

  private fail(err: EngineError): void {
    this.error = err;
    this.state = 'galat';
    this.camera.stop();
    this.stopLoop();
    this.pipeline.setActive(false);
    this.beginSettle();
    this.emitState();
  }

  async start(): Promise<void> {
    if (this.disposed || this.busy) return;
    const token = ++this.startToken;
    const S = this.pipeline.settings;
    const profile = PROFILES[S.profile];
    this.error = null;
    this.notice = '';
    this.failures = 0;
    this.settling = false;
    this.state = 'memuat-model';
    this.progressText = 'Menyiapkan tracking...';
    this.progress = undefined;
    this.emitState();

    // 1) model dulu: bila gagal, kamera tidak pernah dinyalakan
    try {
      if (!this.detector) {
        this.detector = await this.loadDetector({
          pose: S.body,
          onProgress: (text, frac) => {
            if (token !== this.startToken) return;
            this.progressText = text;
            this.progress = frac;
            this.emitState();
          },
        });
      } else if (S.body && !this.detector.hasPose) {
        this.progressText = 'Memuat model badan...';
        this.emitState();
        await this.detector.ensurePose();
      }
    } catch (e) {
      if (token !== this.startToken || this.disposed) return;
      const err = e instanceof ModelLoadError ? e : new ModelLoadError('init', (e as Error)?.message);
      this.fail({ kind: 'model', code: err.code, message: err.message });
      return;
    }
    if (token !== this.startToken || this.disposed) return;
    this.stats.delegate = this.detector?.delegate ?? null;

    // 2) kamera (memunculkan dialog izin hanya sekarang)
    this.state = 'meminta-kamera';
    this.progressText = 'Meminta izin kamera...';
    this.emitState();
    let stream: MediaStream;
    try {
      stream = await this.camera.start({ deviceId: S.deviceId, width: profile.width, height: profile.height, frameRate: profile.targetFps });
    } catch (e) {
      if (token !== this.startToken || this.disposed) {
        this.camera.stop();
        return;
      }
      const err = e instanceof CameraError ? e : new CameraError('unknown', (e as Error)?.message);
      this.fail({ kind: 'camera', code: err.code, message: err.message });
      return;
    }
    if (token !== this.startToken || this.disposed) {
      this.camera.stop();
      return;
    }
    this.video.muted = true;
    this.video.playsInline = true;
    this.video.srcObject = stream;
    try {
      await this.video.play();
    } catch (e) {
      this.fail({ kind: 'camera', code: 'busy', message: `Pratinjau kamera tidak dapat diputar (${(e as Error)?.message ?? 'tidak diketahui'}).` });
      return;
    }
    if (token !== this.startToken || this.disposed) return;

    this.pipeline.setActive(true);
    this.cycle = 0;
    this.lastProcess = -Infinity;
    this.fpsWindowStart = this.env.now();
    this.fpsCount = 0;
    this.inferAcc = 0;
    this.state = 'berjalan';
    this.progressText = '';
    this.running = true;
    this.settling = false;
    this.emitState();
    this.scheduleNext();
  }

  /** Menghentikan tracking dan mematikan kamera. Avatar kembali ke netral perlahan. */
  stop(): void {
    this.startToken++; // membatalkan start() yang sedang menunggu
    const wasActive = this.state !== 'berhenti';
    this.running = false;
    this.stopLoop();
    this.camera.stop();
    this.video.pause();
    this.video.srcObject = null;
    this.pipeline.setActive(false);
    if (this.state !== 'galat') this.state = 'berhenti';
    this.stats = { ...this.stats, fps: 0, inferMs: 0 };
    if (wasActive) this.beginSettle();
    this.emitState();
  }

  private beginSettle(): void {
    if (this.disposed || this.externalSettle || this.pipeline.isSettled()) {
      this.settling = false;
      return;
    }
    this.settling = true;
    this.scheduleNext();
  }

  private stopLoop(): void {
    if (this.loopId !== null) {
      this.env.cancel(this.loopId, this.loopVideo);
      this.loopId = null;
    }
  }

  private scheduleNext(): void {
    if (this.loopId !== null || this.disposed) return;
    this.loopVideo = this.running ? this.video : null;
    this.loopId = this.env.schedule((t) => {
      this.loopId = null;
      this.step(t);
    }, this.loopVideo);
  }

  private step(t: number): void {
    if (this.disposed) return;
    if (this.running) {
      this.processFrame(this.env.now());
      if (this.running) this.scheduleNext();
      return;
    }
    if (this.settling) {
      const s = this.pipeline.tick(this.env.now());
      this.emitFrame(s);
      if (this.pipeline.isSettled()) {
        this.settling = false;
        this.emitFrame(null);
      } else this.scheduleNext();
    }
    void t;
  }

  private processFrame(now: number): void {
    const S = this.pipeline.settings;
    const profile = PROFILES[S.profile];
    const minInterval = 1000 / profile.targetFps;
    const det = this.detector;
    if (!det || this.video.readyState < 2 || this.video.videoWidth === 0) {
      this.emitFrame(this.pipeline.tick(now));
      return;
    }
    if (now - this.lastProcess < minInterval * 0.9) return; // batasi pemrosesan sesuai profil
    this.lastProcess = now;
    const wantPose = S.body && det.hasPose && this.cycle % profile.poseEvery === 0;
    this.cycle++;
    try {
      const t0 = this.env.now();
      const frame = det.detect(this.video, now, { face: S.face, pose: wantPose });
      const dt = this.env.now() - t0;
      this.failures = 0;
      this.inferAcc += dt;
      this.fpsCount++;
      const state = this.pipeline.update(frame, now);
      const span = now - this.fpsWindowStart;
      if (span >= 1000) {
        this.stats = { ...this.stats, fps: Math.round((this.fpsCount * 1000) / span), inferMs: Math.round((this.inferAcc / this.fpsCount) * 10) / 10 };
        this.fpsWindowStart = now;
        this.fpsCount = 0;
        this.inferAcc = 0;
        this.emitState();
      }
      this.emitFrame(state);
    } catch (e) {
      this.failures++;
      if (this.failures >= MAX_CONSECUTIVE_FAILURES) {
        this.running = false;
        this.fail({ kind: 'runtime', code: 'detect', message: `Deteksi gagal berulang kali (${(e as Error)?.message ?? 'kesalahan tidak diketahui'}). Coba profil Performa atau mulai ulang.` });
      }
    }
  }

  /** Mengganti kamera tanpa memuat ulang model. */
  async switchCamera(): Promise<void> {
    if (this.state !== 'berjalan') return;
    const next = this.camera.nextDeviceId();
    if (!next) return;
    this.pipeline.settings.deviceId = next;
    this.stop();
    await this.start();
  }

  /** Melepas semuanya. Idempoten. */
  dispose(): void {
    if (this.disposed) return;
    this.running = false;
    this.settling = false;
    this.startToken++;
    this.stopLoop();
    this.camera.stop();
    try {
      this.video.pause();
      this.video.srcObject = null;
    } catch {
      /* elemen sudah dilepas */
    }
    this.pipeline.setActive(false);
    this.detector?.close();
    this.detector = null;
    this.offVis?.();
    this.offVis = null;
    this.listeners.clear();
    this.stateListeners.clear();
    this.disposed = true;
    this.state = 'berhenti';
  }
}
