import { describe, expect, it } from 'vitest';
import { CameraError, CameraManager, mapCameraError, type CameraEnv } from './camera';
import type { Detector, DetectorLoader } from './detector';
import { ModelLoadError } from './detector';
import { TrackingEngine, type EngineEnv } from './engine';
import { frame } from './fixtures';
import { TrackingPipeline } from './pipeline';
import { defaultSettings } from './settings';
import { assetUrl, fetchBytes, loadManifest } from './assets';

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
function camEnv(opts: { fail?: string; devices?: number; secure?: boolean; noMedia?: boolean } = {}) {
  const streams: FakeStream[] = [];
  const calls: unknown[] = [];
  const env: CameraEnv = {
    isSecureContext: opts.secure ?? true,
    mediaDevices: opts.noMedia ? undefined : {
      getUserMedia: async (c?: unknown) => {
        calls.push(c);
        if (opts.fail) { const e = new Error('x'); e.name = opts.fail; throw e; }
        const s = new FakeStream();
        streams.push(s);
        return s as unknown as MediaStream;
      },
      enumerateDevices: async () => Array.from({ length: opts.devices ?? 2 }, (_, i) => ({ kind: 'videoinput', deviceId: i === 0 ? 'cam-front' : `cam-${i}`, label: `Kamera ${i}` }) as MediaDeviceInfo),
    },
    permissions: { query: async () => ({ state: 'prompt', onchange: null }) },
  };
  return { env, streams, calls };
}
const REQ = { width: 640, height: 480, frameRate: 30 };

describe('CameraManager', () => {
  it('tidak menyalakan kamera sebelum start(); membaca izin tanpa dialog', async () => {
    const { env, streams } = camEnv();
    const cam = new CameraManager(env);
    expect(await cam.refreshPermission()).toBe('prompt');
    expect(cam.status).toBe('mati');
    expect(streams).toHaveLength(0);
  });

  it('start: kamera depan diutamakan, status aktif, daftar kamera terisi', async () => {
    const { env, calls } = camEnv();
    const cam = new CameraManager(env);
    await cam.start(REQ);
    expect(cam.status).toBe('aktif');
    expect(cam.permission).toBe('granted');
    expect(JSON.stringify(calls[0])).toContain('"facingMode":"user"');
    expect(cam.devices).toHaveLength(2);
    expect(cam.nextDeviceId()).toBe('cam-1');
  });

  it('stop mematikan semua track dan aman dipanggil berulang', async () => {
    const { env, streams } = camEnv();
    const cam = new CameraManager(env);
    await cam.start(REQ);
    cam.stop();
    cam.stop();
    expect(streams[0].track.stopped).toBe(true);
    expect(cam.status).toBe('mati');
    expect(cam.active).toBe(false);
  });

  it('start ulang menghentikan stream lama lebih dulu', async () => {
    const { env, streams } = camEnv();
    const cam = new CameraManager(env);
    await cam.start(REQ);
    await cam.start({ ...REQ, deviceId: 'cam-1' });
    expect(streams[0].track.stopped).toBe(true);
    expect(streams[1].track.stopped).toBe(false);
  });

  it('izin ditolak: pesan jelas dan status denied', async () => {
    const { env } = camEnv({ fail: 'NotAllowedError' });
    const cam = new CameraManager(env);
    await expect(cam.start(REQ)).rejects.toThrow('Izin kamera ditolak');
    expect(cam.permission).toBe('denied');
    expect(cam.status).toBe('galat');
    expect(cam.error?.code).toBe('denied');
  });

  it('kamera tidak ada / sibuk / tidak didukung / tidak aman', async () => {
    await expect(new CameraManager(camEnv({ fail: 'NotFoundError' }).env).start(REQ)).rejects.toThrow('Kamera tidak ditemukan');
    await expect(new CameraManager(camEnv({ fail: 'NotReadableError' }).env).start(REQ)).rejects.toThrow('sedang dipakai');
    await expect(new CameraManager(camEnv({ noMedia: true }).env).start(REQ)).rejects.toThrow('tidak mendukung');
    await expect(new CameraManager(camEnv({ noMedia: true, secure: false }).env).start(REQ)).rejects.toThrow('HTTPS');
    expect(new CameraManager(camEnv({ noMedia: true }).env).supported).toBe(false);
  });

  it('batasan terlalu ketat: dicoba ulang dengan batasan lebih longgar', async () => {
    const { env, calls } = camEnv();
    let n = 0;
    const orig = env.mediaDevices!.getUserMedia;
    env.mediaDevices!.getUserMedia = async (c) => {
      if (n++ === 0) { const e = new Error('o'); e.name = 'OverconstrainedError'; throw e; }
      return orig(c);
    };
    const cam = new CameraManager(env);
    await cam.start(REQ);
    expect(cam.status).toBe('aktif');
    expect(calls).toHaveLength(1);
  });

  it('track berakhir sendiri (dicabut): status galat dengan pesan, stream dilepas', async () => {
    const { env, streams } = camEnv();
    const cam = new CameraManager(env);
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
function harness(opts: { settings?: Partial<ReturnType<typeof defaultSettings>>; loader?: DetectorLoader; camFail?: string } = {}): Harness {
  const { env, streams } = camEnv({ fail: opts.camFail });
  const cam = new CameraManager(env);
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
  const engine = new TrackingEngine(cam, pipeline, video as unknown as HTMLVideoElement, loader, eenv);
  return {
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

  it('model gagal dimuat: pesan jelas dan kamera TIDAK dinyalakan', async () => {
    const h = harness({ loader: async () => { throw new ModelLoadError('assets-missing'); } });
    await h.engine.start();
    expect(h.engine.state).toBe('galat');
    expect(h.engine.error?.kind).toBe('model');
    expect(h.engine.error?.message).toContain('File model tracking tidak ditemukan');
    expect(h.streams).toHaveLength(0);
  });

  it('model berhasil dimuat sekali dan dipakai ulang pada start berikutnya', async () => {
    let loads = 0;
    const det = new FakeDetector();
    const h = harness({ loader: async () => { loads++; return det; } });
    await h.engine.start();
    h.engine.stop();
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

  it('dispose saat start masih menunggu model: kamera tidak pernah dinyalakan', async () => {
    let release: (d: Detector) => void = () => {};
    const h = harness({ loader: () => new Promise<Detector>((r) => { release = r; }) });
    const p = h.engine.start();
    h.engine.dispose();
    release(new FakeDetector());
    await p;
    expect(h.streams).toHaveLength(0);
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
    h.advance(1500);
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
