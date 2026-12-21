// Mesin tracking: satu loop tunggal yang menghubungkan kamera -> detektor -> pipeline.
// - Kamera dan model hanya dijalankan setelah `start()` (tindakan pengguna).
// - Satu loop (requestVideoFrameCallback bila ada, selain itu rAF); tidak ada loop ganda.
// - `stop()` mematikan kamera; loop tetap berjalan singkat untuk mengembalikan avatar ke netral dengan halus.
// - `dispose()` melepas kamera, model, dan listener (dipanggil saat berpindah halaman).

import { CameraError, type CameraManager } from './camera';
import type { VideoSurface } from '../../platform/ports';
import { ModelLoadError, type Detector, type LoadPhase } from './detector';
import type { DetectorLease, DetectorProvider } from './detectorManager';
import type { TrackingPipeline, PipelineState } from './pipeline';
import { PROFILES } from './settings';

/** 'memulai' = kamera dan model disiapkan paralel; pratinjau tampil begitu kamera siap, tracking mulai setelah keduanya siap */
export type EngineState = 'berhenti' | 'memulai' | 'berjalan' | 'galat';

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

/** Waktu startup (ms sejak tombol mulai ditekan, kecuali dinyatakan lain). Hanya diisi bila tahap itu benar-benar terjadi. */
export interface StartupTimings {
  /** lama permissions.query (ms), bukan dialog izin */
  permissionQueryMs?: number;
  /** lama getUserMedia; bila izin belum diberikan, mencakup waktu pengguna menjawab dialog izin */
  getUserMediaMs?: number;
  /** izin berstatus 'prompt' saat mulai (jadi getUserMediaMs memuat dialog) */
  permissionPrompted?: boolean;
  /** pratinjau mulai diputar (stream terpasang) */
  previewMs?: number;
  /** frame video pertama tersedia */
  firstFrameMs?: number;
  /** durasi tahap pemuatan model (ms; tahap berjalan berbarengan sehingga tidak dijumlah) */
  load: Partial<Record<LoadPhase, number>>;
  /** detektor sudah hangat dari sesi sebelumnya (tidak dimuat ulang) */
  detectorCached?: boolean;
  /** detektor siap */
  detectorReadyMs?: number;
  /** hasil tracking pertama dihasilkan */
  firstResultMs?: number;
  /** durasi memuat model pose (malas, setelah tracking wajah berjalan) */
  poseLoadMs?: number;
}

export interface EngineEnv {
  now(): number;
  /** menjadwalkan callback frame berikutnya; mengembalikan id */
  schedule(cb: (t: number) => void, video: VideoSurface | null): number;
  cancel(id: number, video: VideoSurface | null): void;
  isHidden(): boolean;
  onVisibility(cb: () => void): () => void;
}

const MAX_CONSECUTIVE_FAILURES = 5;
/** pose boleh memakan paling banyak ~1/POSE_BUDGET_FRACTION waktu: jeda antar-pose = biaya tambahan × 4 */
const POSE_BUDGET = 4;

export class TrackingEngine {
  state: EngineState = 'berhenti';
  error: EngineError | null = null;
  progressText = '';
  progress: number | undefined;
  /** kamera sudah memberi stream (pratinjau dapat tampil) */
  cameraReady = false;
  /** detektor wajah siap */
  modelReady = false;
  /** model pose sedang dimuat (tracking wajah tetap berjalan) */
  poseLoading = false;
  timings: StartupTimings = { load: {} };
  stats: EngineStats = { fps: 0, inferMs: 0, delegate: null };
  /** pesan informatif (mis. dijeda karena tab tidak aktif) */
  notice = '';

  private detector: Detector | null = null;
  private lease: DetectorLease | null = null;
  private t0 = 0;
  private awaitingFirst = false;
  private poseTried = false;
  private loopId: number | null = null;
  private loopVideo: VideoSurface | null = null;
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
  /** rata-rata biaya deteksi (ms): siklus wajah saja vs siklus dengan pose; dipakai membatasi frekuensi pose */
  private faceMs = 0;
  private poseMs = 0;
  private lastPose = 0;
  private startToken = 0;
  private listeners = new Set<(s: PipelineState | null) => void>();
  private stateListeners = new Set<() => void>();
  private offVis: (() => void) | null = null;
  private lastState: PipelineState | null = null;

  constructor(
    private readonly camera: CameraManager,
    private readonly pipeline: TrackingPipeline,
    private readonly video: VideoSurface,
    private readonly detectors: DetectorProvider,
    private readonly env: EngineEnv,
  ) {
    this.offVis = env.onVisibility(() => {
      if (env.isHidden() && (this.state === 'berjalan' || this.state === 'memulai')) {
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

  /** Menutup pesan galat (kembali ke berhenti) tanpa memulai ulang. */
  dismissError(): void {
    if (this.state !== 'galat') return;
    this.error = null;
    this.state = 'berhenti';
    this.emitState();
  }

  get busy(): boolean {
    return this.state === 'memulai' || this.state === 'berjalan';
  }
  get current(): PipelineState | null {
    return this.lastState;
  }

  private fail(err: EngineError): void {
    this.error = err;
    this.state = 'galat';
    this.startToken++; // membatalkan tahap start lain yang masih menunggu
    this.running = false;
    this.camera.stop();
    this.clearVideo();
    this.releaseDetector();
    this.stopLoop();
    this.pipeline.setActive(false);
    this.beginSettle();
    this.emitState();
  }

  private clearVideo(): void {
    try {
      this.video.pause();
      this.video.srcObject = null;
    } catch {
      /* elemen sudah dilepas */
    }
  }
  private releaseDetector(): void {
    this.lease?.release();
    this.lease = null;
    this.detector = null;
  }

  /**
   * Kamera dan model dimulai BERSAMAAN. Pratinjau tampil begitu stream tersedia (tanpa menunggu model);
   * tracking baru mulai setelah kamera dan detektor wajah siap. Model badan dimuat malas setelahnya.
   * Promise selesai saat tracking berjalan, gagal, atau permintaan dibatalkan.
   */
  start(): Promise<void> {
    if (this.disposed || this.busy) return Promise.resolve();
    const token = ++this.startToken;
    const S = this.pipeline.settings;
    const profile = PROFILES[S.profile];
    this.error = null;
    this.notice = '';
    this.failures = 0;
    this.settling = false;
    this.state = 'memulai';
    this.cameraReady = false;
    this.modelReady = false;
    this.poseLoading = false;
    this.poseTried = false;
    this.awaitingFirst = false;
    this.timings = { load: {}, permissionPrompted: this.camera.permission === 'prompt' };
    if (this.camera.lastPermissionQueryMs) this.timings.permissionQueryMs = this.camera.lastPermissionQueryMs;
    this.progressText = 'Meminta kamera dan menyiapkan model...';
    this.progress = undefined;
    this.t0 = this.env.now();
    this.emitState();
    const since = () => Math.round(this.env.now() - this.t0);
    const stale = () => token !== this.startToken || this.disposed;

    return new Promise<void>((resolve) => {
      let cameraOk = false;
      let lease: DetectorLease | null = null;
      let finished = false;
      const done = () => {
        if (!finished) {
          finished = true;
          resolve();
        }
      };
      const begin = () => {
        if (finished || stale() || !cameraOk || !lease) return;
        this.lease = lease;
        this.detector = lease.detector;
        this.stats.delegate = lease.detector.delegate ?? null;
        this.pipeline.setActive(true);
        this.cycle = 0;
        this.faceMs = this.poseMs = this.lastPose = 0;
        this.lastProcess = -Infinity;
        this.fpsWindowStart = this.env.now();
        this.fpsCount = 0;
        this.inferAcc = 0;
        this.state = 'berjalan';
        this.progressText = '';
        this.progress = undefined;
        this.running = true;
        this.settling = false;
        this.awaitingFirst = true;
        this.emitState();
        this.scheduleNext();
        done();
      };

      // ---- kamera: mulai secepat mungkin ----
      this.camera
        .start({ deviceId: S.deviceId, width: profile.width, height: profile.height, frameRate: profile.targetFps })
        .then(async (stream) => {
          if (stale()) {
            this.camera.stop();
            return;
          }
          this.timings.getUserMediaMs = this.camera.lastOpenMs;
          this.video.muted = true;
          this.video.playsInline = true;
          this.video.srcObject = stream;
          try {
            await this.video.play();
          } catch (e) {
            if (stale()) return;
            this.fail({ kind: 'camera', code: 'busy', message: `Pratinjau kamera tidak dapat diputar (${(e as Error)?.message ?? 'tidak diketahui'}).` });
            done();
            return;
          }
          if (stale()) return;
          this.timings.previewMs = since();
          this.cameraReady = true;
          cameraOk = true;
          this.emitState();
          this.watchFirstFrame(token, since);
          begin();
        })
        .catch((e) => {
          if (stale()) {
            done();
            return;
          }
          const err = e instanceof CameraError ? e : new CameraError('unknown', (e as Error)?.message);
          this.fail({ kind: 'camera', code: err.code, message: err.message });
          done();
        });

      // ---- model: paralel dengan kamera ----
      this.detectors
        .acquire({
          onProgress: (text, frac) => {
            if (stale()) return;
            this.progressText = text;
            this.progress = frac;
            this.emitState();
          },
          onTiming: (phase, ms) => {
            if (!stale()) this.timings.load[phase] = ms;
          },
        })
        .then((l) => {
          if (stale()) {
            l.release();
            done();
            return;
          }
          lease = l;
          this.modelReady = true;
          this.timings.detectorCached = l.cached;
          this.timings.detectorReadyMs = since();
          this.emitState();
          begin();
        })
        .catch((e) => {
          if (stale()) {
            done();
            return;
          }
          const err = e instanceof ModelLoadError ? e : new ModelLoadError('init', (e as Error)?.message);
          // kamera mungkin sudah menyala: fail() menghentikan stream agar tidak berjalan diam-diam
          this.fail({ kind: 'model', code: err.code, message: err.message });
          done();
        });
    });
  }

  /** Mengukur frame video pertama (bila API tersedia); selain itu memakai saat pratinjau mulai diputar. */
  private watchFirstFrame(token: number, since: () => number): void {
    const v = this.video as VideoSurface & { requestVideoFrameCallback?: (cb: () => void) => number };
    if (typeof v.requestVideoFrameCallback === 'function') {
      v.requestVideoFrameCallback(() => {
        if (token === this.startToken && this.timings.firstFrameMs === undefined) this.timings.firstFrameMs = since();
      });
    } else this.timings.firstFrameMs = this.timings.previewMs;
  }

  /** Memuat model pose secara malas setelah tracking wajah berjalan; kegagalan tidak menghentikan tracking wajah. */
  private maybeLoadPose(): void {
    const S = this.pipeline.settings;
    const lease = this.lease;
    if (!lease || !S.body || lease.detector.hasPose || this.poseLoading || this.poseTried) return;
    this.poseTried = true;
    this.poseLoading = true;
    this.notice = 'Memuat model badan; tracking wajah sudah berjalan.';
    this.emitState();
    const token = this.startToken;
    const t = this.env.now();
    this.detectors.ensurePose(lease).then(
      () => {
        this.poseLoading = false;
        if (token !== this.startToken) return;
        this.timings.poseLoadMs = Math.round(this.env.now() - t);
        this.notice = '';
        this.emitState();
      },
      (e) => {
        this.poseLoading = false;
        if (token !== this.startToken) return;
        this.notice = `Model badan gagal dimuat (${(e as Error)?.message ?? 'tidak diketahui'}). Tracking wajah tetap berjalan.`;
        this.emitState();
      },
    );
  }

  /** Menghentikan tracking dan mematikan kamera. Avatar kembali ke netral perlahan. */
  stop(): void {
    this.startToken++; // membatalkan start() yang sedang menunggu
    const wasActive = this.state !== 'berhenti';
    this.running = false;
    this.stopLoop();
    this.camera.stop();
    this.clearVideo();
    this.releaseDetector();
    this.cameraReady = false;
    this.modelReady = false;
    this.poseLoading = false;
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
    this.maybeLoadPose();
    if (!det || this.video.readyState < 2 || this.video.videoWidth === 0) {
      this.emitFrame(this.pipeline.tick(now));
      return;
    }
    if (now - this.lastProcess < minInterval * 0.9) return; // batasi pemrosesan sesuai profil
    this.lastProcess = now;
    // Pose hanya dijalankan tiap N siklus DAN bila biaya tambahannya (diukur) tidak melebihi ~25% waktu:
    // di HP lambat, pose berat tidak boleh menurunkan FPS wajah ke 5-12.
    const poseGap = Math.max(0, this.poseMs - this.faceMs) * POSE_BUDGET;
    const wantPose = S.body && det.hasPose && this.cycle % profile.poseEvery === 0 && now - this.lastPose >= poseGap;
    this.cycle++;
    try {
      const t0 = this.env.now();
      const frame = det.detect(this.video, now, { face: S.face, pose: wantPose });
      const dt = this.env.now() - t0;
      if (wantPose) {
        this.lastPose = now;
        this.poseMs = this.poseMs === 0 ? dt : this.poseMs * 0.8 + dt * 0.2;
      } else this.faceMs = this.faceMs === 0 ? dt : this.faceMs * 0.8 + dt * 0.2;
      this.failures = 0;
      this.inferAcc += dt;
      this.fpsCount++;
      const state = this.pipeline.update(frame, now);
      if (this.awaitingFirst) {
        this.awaitingFirst = false;
        this.timings.firstResultMs = Math.round(this.env.now() - this.t0);
        this.emitState();
      }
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
    this.clearVideo();
    this.pipeline.setActive(false);
    this.releaseDetector(); // detektor milik manager aplikasi: hanya dilepas, ditutup manager bila tidak dipakai lagi
    this.offVis?.();
    this.offVis = null;
    this.listeners.clear();
    this.stateListeners.clear();
    this.disposed = true;
    this.state = 'berhenti';
  }
}
