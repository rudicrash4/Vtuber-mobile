import { describe, expect, it } from 'vitest';
import { CameraError, CameraManager } from './camera';
import { WebCameraSource, mapCameraError, type CameraEnv } from '../../platform/web/camera';
import type { Detector, DetectorLoader } from './detector';
import { DetectorManager, type ManagerTimers } from './detectorManager';
import { ModelLoadError } from './detector';
import { TrackingEngine, type EngineEnv } from './engine';
import { frame } from './fixtures';
import { TrackingPipeline } from './pipeline';
import { defaultSettings } from './settings';
import { assetUrl, fetchBytes, loadManifest } from '../../platform/web/assets';

// ---- kamera palsu ----
class FakeTrack {
  stopped = false;
  private l = new Map<string, Array<() => void>>();
  getSettings() { return { deviceId: 'cam-front' }; }
  addEventListener(n: string, f: () => void) { this.l.set(n, [...(this.l.get(n) ?? []), f]); }
  removeEventListener(n: string, f: () => void) { this.l.set(n, (this.l.get(n) ?? []).filter((x) => x !== f)); }
  stop() { this.stopped = true; }
  end() { for (const f of this.l.get('ended') ?? []) f(); }
}
class FakeStream {
  track = new FakeTrack();
  getTracks() { return [this.track]; }
  getVideoTracks() { return [this.track]; }
}
function camEnv(opts: { fail?: string; devices?: number; secure?: boolean; noMedia?: boolean; gate?: Promise<void>; neverEnumerate?: boolean } = {}) {
  const streams: FakeStream[] = [];
  const calls: unknown[] = [];
  const env: CameraEnv = {
    isSecureContext: opts.secure ?? true,
    mediaDevices: opts.noMedia ? undefined : {
      getUserMedia: async (c?: unknown) => {
        calls.push(c);
        if (opts.gate) await opts.gate;
        if (opts.fail) { const e = new Error('x'); e.name = opts.fail; throw e; }
        const s = new FakeStream();
        streams.push(s);
        return s as unknown as MediaStream;
      },
      enumerateDevices: () => opts.neverEnumerate ? new Promise<MediaDeviceInfo[]>(() => {}) : Promise.resolve(Array.from({ length: opts.devices ?? 2 }, (_, i) => ({ kind: 'videoinput', deviceId: i === 0 ? 'cam-front' : `cam-${i}`, label: `Kamera ${i}` }) as MediaDeviceInfo)),
    },
    permissions: { query: async () => ({ state: 'prompt', onchange: null }) },
  };
  return { env, streams, calls };
}
const REQ = { width: 640, height: 480, frameRate: 30 };

describe('CameraManager', () => {
  it('tidak menyalakan kamera sebelum start(); membaca izin tanpa dialog', async () => {
    const { env, streams } = camEnv();
    const cam = new CameraManager(new WebCameraSource(env));
    expect(await cam.refreshPermission()).toBe('prompt');
    expect(cam.status).toBe('mati');
    expect(streams).toHaveLength(0);
  });

  it('start: kamera depan diutamakan, status aktif, daftar kamera terisi', async () => {
    const { env, calls } = camEnv();
    const cam = new CameraManager(new WebCameraSource(env));
    await cam.start(REQ);
    await new Promise((r) => setTimeout(r, 0)); // enumerasi perangkat berjalan di latar belakang
    expect(cam.status).toBe('aktif');
    expect(cam.permission).toBe('granted');
    expect(JSON.stringify(calls[0])).toContain('"facingMode":"user"');
    expect(cam.devices).toHaveLength(2);
    expect(cam.nextDeviceId()).toBe('cam-1');
  });

  it('stop mematikan semua track dan aman dipanggil berulang', async () => {
    const { env, streams } = camEnv();
    const cam = new CameraManager(new WebCameraSource(env));
    await cam.start(REQ);
    cam.stop();
    cam.stop();
    expect(streams[0].track.stopped).toBe(true);
    expect(cam.status).toBe('mati');
    expect(cam.active).toBe(false);
  });

  it('start ulang menghentikan stream lama lebih dulu', async () => {
    const { env, streams } = camEnv();
    const cam = new CameraManager(new WebCameraSource(env));
    await cam.start(REQ);
    await cam.start({ ...REQ, deviceId: 'cam-1' });
    expect(streams[0].track.stopped).toBe(true);
    expect(streams[1].track.stopped).toBe(false);
  });

  it('izin ditolak: pesan jelas dan status denied', async () => {
    const { env } = camEnv({ fail: 'NotAllowedError' });
    const cam = new CameraManager(new WebCameraSource(env));
    await expect(cam.start(REQ)).rejects.toThrow('Izin kamera ditolak');
    expect(cam.permission).toBe('denied');
    expect(cam.status).toBe('galat');
    expect(cam.error?.code).toBe('denied');
  });

  it('kamera tidak ada / sibuk / tidak didukung / tidak aman', async () => {
    await expect(new CameraManager(new WebCameraSource(camEnv({ fail: 'NotFoundError' }).env)).start(REQ)).rejects.toThrow('Kamera tidak ditemukan');
    await expect(new CameraManager(new WebCameraSource(camEnv({ fail: 'NotReadableError' }).env)).start(REQ)).rejects.toThrow('sedang dipakai');
    await expect(new CameraManager(new WebCameraSource(camEnv({ noMedia: true }).env)).start(REQ)).rejects.toThrow('tidak mendukung');
    await expect(new CameraManager(new WebCameraSource(camEnv({ noMedia: true, secure: false }).env)).start(REQ)).rejects.toThrow('HTTPS');
    expect(new CameraManager(new WebCameraSource(camEnv({ noMedia: true }).env)).supported).toBe(false);
  });

  it('batasan terlalu ketat: dicoba ulang dengan batasan lebih longgar', async () => {
    const { env, calls } = camEnv();
    let n = 0;
    const orig = env.mediaDevices!.getUserMedia;
    env.mediaDevices!.getUserMedia = async (c) => {
      if (n++ === 0) { const e = new Error('o'); e.name = 'OverconstrainedError'; throw e; }
      return orig(c);
    };
    const cam = new CameraManager(new WebCameraSource(env));
    await cam.start(REQ);
    expect(cam.status).toBe('aktif');
    expect(calls).toHaveLength(1);
  });

  it('track berakhir sendiri (dicabut): status galat dengan pesan, stream dilepas', async () => {
    const { env, streams } = camEnv();
    const cam = new CameraManager(new WebCameraSource(env));
    await cam.start(REQ);
    streams[0].track.end();
    expect(cam.status).toBe('galat');
    expect(cam.error?.code).toBe('ended');
    expect(streams[0].track.stopped).toBe(true);
  });

  it('mapCameraError', () => {
    expect(mapCameraError({ name: 'SecurityError' }).code).toBe('denied');
    expect(mapCameraError(new CameraError('busy')).code).toBe('busy');
    expect(mapCameraError({}).code).toBe('unknown');
  });
});

// ---- engine dengan detektor & video palsu ----
class FakeVideo {
  readyState = 4;
  videoWidth = 640;
  videoHeight = 480;
  muted = false;
  playsInline = false;
  srcObject: unknown = null;
  paused = false;
  async play() { this.paused = false; }
  pause() { this.paused = true; }
}
interface Harness {
  engine: TrackingEngine;
  cam: CameraManager;
  pipeline: TrackingPipeline;
  streams: FakeStream[];
  video: FakeVideo;
  advance(ms: number, step?: number): void;
  det: FakeDetector;
  hide(): void;
  pending(): number;
  mgr: DetectorManager;
  fireIdle(): void;
}
class FakeDetector implements Detector {
  delegate = 'CPU';
  hasPose = false;
  closed = false;
  calls = 0;
  mode: 'face' | 'none' | 'throw' = 'face';
  poseCalls = 0;
  async ensurePose() { this.hasPose = true; }
  detect(_v: HTMLVideoElement, _t: number, want: { face: boolean; pose: boolean }) {
    this.calls++;
    if (this.mode === 'throw') throw new Error('boom');
    if (want.pose) this.poseCalls++;
    return frame({
      face: this.mode === 'face' ? { cx: 0.5, noseT: -0.4, blend: { jawOpen: 0.5 } } : null,
      pose: want.pose ? {} : undefined,
      faceRan: want.face,
      poseRan: want.pose,
    });
  }
  close() { this.closed = true; }
}
function harness(opts: { settings?: Partial<ReturnType<typeof defaultSettings>>; loader?: DetectorLoader; camFail?: string; idle?: boolean; camOpts?: Parameters<typeof camEnv>[0] } = {}): Harness {
  const { env, streams } = camEnv({ fail: opts.camFail, ...opts.camOpts });
  const cam = new CameraManager(new WebCameraSource(env));
  const settings = { ...defaultSettings(), mode: 'direct' as const, smoothing: 0, lostRecovery: 0.3, ...opts.settings };
  const pipeline = new TrackingPipeline(settings);
  const video = new FakeVideo();
  const det = new FakeDetector();
  let now = 1000;
  let cb: ((t: number) => void) | null = null;
  let hiddenCb: (() => void) | null = null;
  let hidden = false;
  const eenv: EngineEnv = {
    now: () => now,
    schedule: (f) => { cb = f; return 1; },
    cancel: () => { cb = null; },
    isHidden: () => hidden,
    onVisibility: (f) => { hiddenCb = f; return () => { hiddenCb = null; }; },
  };
  const loader: DetectorLoader = opts.loader ?? (async ({ pose }) => { if (pose) det.hasPose = true; return det; });
  let idleFn: (() => void) | null = null;
  const timers: ManagerTimers = { set: (f) => { idleFn = f; return 1; }, clear: () => { idleFn = null; }, now: () => now };
  const mgr = new DetectorManager(loader, opts.idle ? 60000 : 0, timers);
  const engine = new TrackingEngine(cam, pipeline, video as unknown as HTMLVideoElement, mgr, eenv);
  return {
    mgr, fireIdle() { const f = idleFn; idleFn = null; f?.(); },
    engine, cam, pipeline, streams, video, det,
    advance(ms, step = 33) {
      for (let t = 0; t < ms; t += step) { now += step; const f = cb; cb = null; f?.(now); }
    },
    hide() { hidden = true; hiddenCb?.(); },
    pending: () => (cb ? 1 : 0),
  };
}

describe('TrackingEngine', () => {
  it('tidak memuat model atau kamera sebelum start()', () => {
    const h = harness();
    expect(h.engine.state).toBe('berhenti');
    expect(h.streams).toHaveLength(0);
    expect(h.det.calls).toBe(0);
  });

  it('start: model dimuat, kamera aktif, loop berjalan dan menghasilkan data tracking', async () => {
    const h = harness();
    let last: unknown = null;
    h.engine.onFrame((s) => { last = s; });
    await h.engine.start();
    expect(h.engine.state).toBe('berjalan');
    expect(h.cam.active).toBe(true);
    h.advance(1000);
    expect(h.det.calls).toBeGreaterThan(10);
    expect(h.pipeline.state(h.engine.current ? 99999 : 0)).toBeTruthy();
    expect(last).toBeTruthy();
    expect(h.engine.current!.face).toBe('tracking');
    expect(h.engine.current!.n.yaw).toBeGreaterThan(0.3);
    expect(h.engine.stats.fps).toBeGreaterThan(10);
  });

  it('stop: kamera mati, loop dihentikan, avatar kembali ke netral lalu loop selesai', async () => {
    const h = harness();
    await h.engine.start();
    h.advance(600);
    expect(h.pipeline.isSettled()).toBe(false);
    h.engine.stop();
    expect(h.engine.state).toBe('berhenti');
    expect(h.streams[0].track.stopped).toBe(true);
    expect(h.video.srcObject).toBeNull();
    const calls = h.det.calls;
    h.advance(3000);
    expect(h.det.calls).toBe(calls); // tidak ada deteksi lagi
    expect(h.pipeline.isSettled()).toBe(true);
    expect(h.pending()).toBe(0); // loop berhenti sendiri setelah netral
  });

  it('kamera ditolak: status galat dengan pesan, model tidak bocor, tidak ada loop', async () => {
    const h = harness({ camFail: 'NotAllowedError' });
    await h.engine.start();
    expect(h.engine.state).toBe('galat');
    expect(h.engine.error?.kind).toBe('camera');
    expect(h.engine.error?.message).toContain('Izin kamera ditolak');
    expect(h.pending()).toBe(0);
  });

  it('model gagal dimuat: pesan jelas dan kamera yang sudah menyala dihentikan', async () => {
    const h = harness({ loader: async () => { throw new ModelLoadError('assets-missing'); } });
    await h.engine.start();
    expect(h.engine.state).toBe('galat');
    expect(h.engine.error?.kind).toBe('model');
    expect(h.engine.error?.message).toContain('File model tracking tidak ditemukan');
    // kamera dimulai paralel; setelah model gagal, stream harus dihentikan (tidak berjalan diam-diam)
    for (const st of h.streams) expect(st.track.stopped).toBe(true);
    expect(h.cam.active).toBe(false);
    expect(h.video.srcObject).toBeNull();
  });

  it('model berhasil dimuat sekali dan dipakai ulang pada start berikutnya', async () => {
    let loads = 0;
    const det = new FakeDetector();
    const h = harness({ idle: true, loader: async () => { loads++; return det; } });
    await h.engine.start();
    h.engine.stop();
    expect(det.closed).toBe(false); // hangat selama masa idle
    await h.engine.start();
    expect(loads).toBe(1);
    expect(h.engine.state).toBe('berjalan');
  });

  it('wajah hilang lalu kembali: status lost lalu tracking, tanpa melompat', async () => {
    const h = harness();
    await h.engine.start();
    h.advance(800);
    const peak = h.engine.current!.n.yaw;
    h.det.mode = 'none';
    h.advance(1200);
    expect(h.engine.current!.face).toBe('lost');
    expect(h.engine.current!.n.yaw).toBeLessThan(peak);
    h.det.mode = 'face';
    h.advance(800);
    expect(h.engine.current!.face).toBe('tracking');
    expect(h.engine.current!.n.yaw).toBeGreaterThan(0.3);
  });

  it('kegagalan deteksi berulang menghentikan dengan pesan galat dan mematikan kamera', async () => {
    const h = harness();
    await h.engine.start();
    h.det.mode = 'throw';
    h.advance(500);
    expect(h.engine.state).toBe('galat');
    expect(h.engine.error?.kind).toBe('runtime');
    expect(h.streams[0].track.stopped).toBe(true);
  });

  it('tab tidak aktif: tracking dihentikan, kamera dimatikan, butuh Mulai lagi', async () => {
    const h = harness();
    await h.engine.start();
    h.advance(300);
    h.hide();
    expect(h.engine.state).toBe('berhenti');
    expect(h.streams[0].track.stopped).toBe(true);
    expect(h.engine.notice).toContain('tidak aktif');
  });

  it('dispose (navigasi): kamera, model, dan loop dilepas; idempoten', async () => {
    const h = harness();
    await h.engine.start();
    h.advance(300);
    h.engine.dispose();
    h.engine.dispose();
    expect(h.streams[0].track.stopped).toBe(true);
    expect(h.det.closed).toBe(true);
    expect(h.pending()).toBe(0);
    await h.engine.start(); // tidak boleh hidup lagi setelah dispose
    expect(h.streams).toHaveLength(1);
  });

  it('dispose saat start masih menunggu model: semua stream dimatikan', async () => {
    let release: (d: Detector) => void = () => {};
    const h = harness({ loader: () => new Promise<Detector>((r) => { release = r; }) });
    const p = h.engine.start();
    h.engine.dispose();
    release(new FakeDetector());
    await p;
    for (const st of h.streams) expect(st.track.stopped).toBe(true); // kamera yang terlanjur menyala dimatikan
    expect(h.cam.active).toBe(false);
  });

  it('stop saat menunggu izin kamera: stream yang terlambat tetap dimatikan', async () => {
    const h = harness();
    const p = h.engine.start();
    h.engine.stop();
    await p;
    for (const s of h.streams) expect(s.track.stopped).toBe(true);
    expect(h.engine.state).toBe('berhenti');
  });

  it('model pose hanya dijalankan tiap N siklus sesuai profil', async () => {
    const h = harness({ settings: { profile: 'performance', body: true } });
    await h.engine.start();
    h.advance(100);
    await new Promise((r) => setTimeout(r, 0)); // model pose dimuat malas setelah wajah berjalan
    h.advance(1400);
    expect(h.det.poseCalls).toBeGreaterThan(3);
    expect(h.det.poseCalls).toBeLessThan(h.det.calls * 0.5);
  });

  it('body dimatikan: pose tidak dijalankan', async () => {
    const h = harness({ settings: { body: false } });
    await h.engine.start();
    h.advance(800);
    expect(h.det.poseCalls).toBe(0);
  });

  it('profil membatasi laju pemrosesan (30 FPS sasaran) walau frame datang lebih cepat', async () => {
    const h = harness({ settings: { profile: 'balanced' } });
    await h.engine.start();
    h.advance(1000, 8); // frame tiap 8 ms (~125 Hz)
    expect(h.det.calls).toBeLessThan(45);
    expect(h.det.calls).toBeGreaterThan(20);
  });

  it('tidak ada loop ganda: satu jadwal aktif pada satu waktu', async () => {
    const h = harness();
    await h.engine.start();
    await h.engine.start(); // diabaikan saat sudah berjalan
    expect(h.pending()).toBe(1);
  });
});

describe('Startup kamera dan detektor (Fase 5.1)', () => {
  const tick = () => new Promise((r) => setTimeout(r, 0));

  it('pratinjau kamera tampil SEBELUM model selesai dimuat; tracking mulai setelah keduanya siap', async () => {
    let release: (d: Detector) => void = () => {};
    const h = harness({ loader: () => new Promise<Detector>((r) => { release = r; }) });
    const p = h.engine.start();
    await tick();
    expect(h.engine.state).toBe('memulai');
    expect(h.engine.cameraReady).toBe(true);
    expect(h.engine.modelReady).toBe(false);
    expect(h.video.srcObject).toBeTruthy();
    expect(h.pending()).toBe(0); // belum ada loop deteksi
    expect(h.engine.timings.previewMs).toBeDefined();
    release(h.det);
    await p;
    expect(h.engine.state).toBe('berjalan');
    expect(h.engine.modelReady).toBe(true);
  });

  it('kamera dan model diminta bersamaan (tidak berurutan)', async () => {
    const order: string[] = [];
    let gate!: () => void;
    const g = new Promise<void>((r) => { gate = r; });
    const h = harness({ camOpts: { gate: g }, loader: async () => { order.push('loader'); return new FakeDetector(); } });
    const p = h.engine.start();
    await tick();
    expect(order).toEqual(['loader']); // model berjalan walau kamera belum menjawab
    gate();
    await p;
    expect(h.engine.state).toBe('berjalan');
  });

  it('pratinjau tidak menunggu enumerasi perangkat', async () => {
    const h = harness({ camOpts: { neverEnumerate: true } });
    await h.engine.start();
    expect(h.engine.state).toBe('berjalan');
  });

  it('model gagal setelah kamera aktif: kamera mati, galat jelas, tombol coba lagi berhasil', async () => {
    let fail = true;
    const h = harness({ loader: async () => { if (fail) throw new ModelLoadError('download'); return new FakeDetector(); } });
    await h.engine.start();
    expect(h.engine.state).toBe('galat');
    expect(h.engine.error?.kind).toBe('model');
    expect(h.cam.active).toBe(false);
    fail = false;
    await h.engine.start(); // coba lagi
    expect(h.engine.state).toBe('berjalan');
    expect(h.engine.error).toBeNull();
  });

  it('kamera ditolak segera ditampilkan tanpa menunggu model; model yang terlambat dilepas', async () => {
    let release: (d: Detector) => void = () => {};
    const h = harness({ camFail: 'NotAllowedError', idle: true, loader: () => new Promise<Detector>((r) => { release = r; }) });
    await h.engine.start();
    expect(h.engine.state).toBe('galat');
    expect(h.engine.error?.kind).toBe('camera');
    release(new FakeDetector());
    await tick();
    expect(h.mgr.leases).toBe(0);
  });

  it('model badan dimuat malas: tracking wajah berjalan sebelum model badan siap; kegagalan pose tidak fatal', async () => {
    let finish: () => void = () => {};
    let rejectPose: (e: Error) => void = () => {};
    const det = new FakeDetector();
    det.ensurePose = () => new Promise<void>((res, rej) => { finish = () => { det.hasPose = true; res(); }; rejectPose = rej; });
    const h = harness({ settings: { body: true }, loader: async () => det });
    await h.engine.start();
    h.advance(400);
    expect(h.engine.state).toBe('berjalan');
    expect(det.calls).toBeGreaterThan(3); // wajah sudah berjalan
    expect(det.poseCalls).toBe(0);
    expect(h.engine.poseLoading).toBe(true);
    rejectPose(new Error('pose gagal'));
    await tick();
    expect(h.engine.state).toBe('berjalan'); // tidak fatal
    expect(h.engine.notice).toContain('Tracking wajah tetap berjalan');
    void finish;
  });

  it('pose selesai dimuat: waktu dicatat dan pose mulai berjalan', async () => {
    const det = new FakeDetector();
    const h = harness({ settings: { body: true, profile: 'performance' }, loader: async () => det });
    await h.engine.start();
    h.advance(100);
    await tick();
    h.advance(1500);
    expect(det.hasPose).toBe(true);
    expect(h.engine.timings.poseLoadMs).toBeDefined();
    expect(det.poseCalls).toBeGreaterThan(0);
  });

  it('start/stop ditekan berulang cepat: tidak ada galat busy, semua stream mati, start akhir berhasil', async () => {
    const h = harness({ idle: true });
    const ps: Promise<void>[] = [];
    for (let i = 0; i < 8; i++) { ps.push(h.engine.start()); h.engine.stop(); }
    await Promise.all(ps);
    await tick();
    for (const st of h.streams) expect(st.track.stopped).toBe(true);
    expect(h.engine.state).toBe('berhenti');
    expect(h.mgr.leases).toBe(0);
    await h.engine.start();
    expect(h.engine.state).toBe('berjalan');
    expect(h.engine.error).toBeNull();
    expect(h.streams.filter((x) => !x.track.stopped)).toHaveLength(1);
  });

  it('waktu startup terukur: preview, getUserMedia, detektor siap, hasil pertama', async () => {
    const h = harness();
    await h.engine.start();
    expect(h.engine.timings.previewMs).toBeDefined();
    expect(h.engine.timings.getUserMediaMs).toBeDefined();
    expect(h.engine.timings.detectorReadyMs).toBeDefined();
    expect(h.engine.timings.firstResultMs).toBeUndefined();
    h.advance(100);
    expect(h.engine.timings.firstResultMs).toBeDefined();
  });

  it('dispose melepas lease tetapi detektor ditutup manager hanya bila tidak dipakai lagi', async () => {
    const h = harness({ idle: true });
    await h.engine.start();
    const lease2 = await h.mgr.acquire(); // pemakai lain (mis. halaman lain)
    h.engine.dispose();
    h.fireIdle();
    expect(h.det.closed).toBe(false);
    lease2.release();
    h.fireIdle();
    expect(h.det.closed).toBe(true);
  });
});

describe('DetectorManager', () => {
  const timers = () => { let fn: (() => void) | null = null; return { t: { set: (f: () => void) => { fn = f; return 1; }, clear: () => { fn = null; }, now: () => 0 } as ManagerTimers, fire: () => { const f = fn; fn = null; f?.(); } }; };

  it('acquire bersamaan berbagi satu pemuatan (tidak ada detektor ganda)', async () => {
    let loads = 0; const det = new FakeDetector();
    const m = new DetectorManager(async () => { loads++; await Promise.resolve(); return det; }, 0);
    const [a, b, c] = await Promise.all([m.acquire(), m.acquire(), m.acquire()]);
    expect(loads).toBe(1);
    expect(a.detector).toBe(det); expect(b.detector).toBe(det); expect(c.detector).toBe(det);
    expect(m.leases).toBe(3);
  });

  it('tidak ditutup selama masih ada lease; ditutup setelah lease terakhir dan masa idle', async () => {
    const { t, fire } = timers(); const det = new FakeDetector();
    const m = new DetectorManager(async () => det, 1000, t);
    const a = await m.acquire(); const b = await m.acquire();
    a.release(); a.release(); // idempoten
    fire();
    expect(det.closed).toBe(false);
    b.release();
    expect(det.closed).toBe(false); // masih hangat
    fire();
    expect(det.closed).toBe(true);
    expect(m.ready).toBe(false);
  });

  it('acquire saat masa idle membatalkan penutupan dan memakai ulang detektor', async () => {
    const { t, fire } = timers(); let loads = 0; const det = new FakeDetector();
    const m = new DetectorManager(async () => { loads++; return det; }, 1000, t);
    (await m.acquire()).release();
    const again = await m.acquire();
    fire();
    expect(det.closed).toBe(false);
    expect(again.cached).toBe(true);
    expect(loads).toBe(1);
  });

  it('gagal memuat: tidak ada lease tertinggal dan percobaan berikutnya memuat ulang', async () => {
    let n = 0;
    const m = new DetectorManager(async () => { n++; if (n === 1) throw new ModelLoadError('download'); return new FakeDetector(); }, 0);
    await expect(m.acquire()).rejects.toThrow();
    expect(m.leases).toBe(0);
    expect((await m.acquire()).detector).toBeTruthy();
    expect(n).toBe(2);
  });

  it('ensurePose berbagi satu pemuatan untuk panggilan bersamaan', async () => {
    const det = new FakeDetector(); let calls = 0;
    det.ensurePose = async () => { calls++; await Promise.resolve(); det.hasPose = true; };
    const m = new DetectorManager(async () => det, 0);
    const l = await m.acquire();
    await Promise.all([m.ensurePose(l), m.ensurePose(l), m.ensurePose(l)]);
    expect(calls).toBe(1);
  });

  it('loader selalu dipanggil dengan pose=false (pose malas)', async () => {
    let seen: boolean | null = null;
    const m = new DetectorManager(async ({ pose }) => { seen = pose; return new FakeDetector(); }, 0);
    await m.acquire();
    expect(seen).toBe(false);
  });
});

describe('CameraManager: pembatalan', () => {
  it('stop saat getUserMedia menunggu: stream terlambat dimatikan dan permintaan baru tidak ditolak busy', async () => {
    let open!: () => void;
    const gate = new Promise<void>((r) => { open = r; });
    const { env, streams } = camEnv({ gate });
    const cam = new CameraManager(new WebCameraSource(env));
    const p1 = cam.start(REQ).catch((e) => e);
    cam.stop();
    const p2 = cam.start(REQ);
    open();
    const r1 = await p1;
    await p2;
    expect(r1).toBeInstanceOf(CameraError);
    expect(streams).toHaveLength(2);
    expect(streams[0].track.stopped).toBe(true);
    expect(streams[1].track.stopped).toBe(false);
    expect(cam.active).toBe(true);
  });
});

// ---- aset ----
describe('aset model', () => {
  const resp = (status: number, body: Uint8Array | string, headers: Record<string, string> = {}) =>
    ({ ok: status >= 200 && status < 300, status, headers: { get: (k: string) => headers[k.toLowerCase()] ?? null }, body: null, arrayBuffer: async () => (typeof body === 'string' ? new TextEncoder().encode(body).buffer : body.buffer), json: async () => JSON.parse(body as string) }) as unknown as Response;
  const f = (r: Response | Error) => (async () => { if (r instanceof Error) throw r; return r; }) as unknown as typeof fetch;

  it('assetUrl memakai base path /Vtuber-mobile/', () => {
    expect(assetUrl('/Vtuber-mobile/', 'models/a.task')).toBe('/Vtuber-mobile/models/a.task');
    expect(assetUrl('/Vtuber-mobile', '/models/a.task')).toBe('/Vtuber-mobile/models/a.task');
  });

  it('404 = aset belum ter-deploy; jaringan putus = gagal unduh; HTML disamarkan ditolak', async () => {
    await expect(loadManifest('/', f(resp(404, '')))).rejects.toThrow('tidak ditemukan');
    await expect(loadManifest('/', f(new TypeError('net')))).rejects.toThrow('gagal diunduh');
    await expect(fetchBytes('/x', undefined, undefined, f(resp(200, '<!doctype html>' + ' '.repeat(2000))))).rejects.toThrow('bukan berkas model');
    await expect(fetchBytes('/x', undefined, undefined, f(resp(500, '')))).rejects.toThrow('HTTP 500');
  });

  it('berkas valid dengan ukuran sesuai diterima; ukuran janggal ditolak', async () => {
    const bytes = new Uint8Array(4096).fill(7);
    expect((await fetchBytes('/x', undefined, 4096, f(resp(200, bytes)))).length).toBe(4096);
    await expect(fetchBytes('/x', undefined, 9999, f(resp(200, bytes)))).rejects.toThrow('tidak sesuai');
  });

  it('manifest kosong/rusak ditolak', async () => {
    await expect(loadManifest('/', f(resp(200, '{"files":[]}')))).rejects.toThrow('tidak ditemukan');
    await expect(loadManifest('/', f(resp(200, 'bukan json')))).rejects.toThrow('tidak ditemukan');
  });
});
