// Detektor MediaPipe Tasks (Face Landmarker + Pose Landmarker), berjalan lokal di browser (WASM, GPU bila ada).
// Pustaka dimuat dinamis (chunk terpisah) hanya saat pengguna menekan Mulai; WASM dan model dilayani
// dari situs sendiri (lihat assets.ts). Tidak ada CDN dan tidak ada data yang dikirim ke luar.

import type { VideoSurface } from '../ports';
import { assetUrl, fetchBytes, loadManifest } from './assets';
import { ModelLoadError, type Detector, type DetectorLoader, type Want } from '../../core/tracking/detector';
import type { DetectionFrame, Landmark } from '../../core/tracking/types';

interface MpLandmark {
  x: number;
  y: number;
  z: number;
  visibility?: number;
}
interface MpFaceResult {
  faceLandmarks?: MpLandmark[][];
  faceBlendshapes?: Array<{ categories: Array<{ categoryName: string; score: number }> }>;
}
interface MpPoseResult {
  landmarks?: MpLandmark[][];
}
interface MpLandmarker<R> {
  detectForVideo(video: HTMLVideoElement, tMs: number): R;
  close(): void;
}
interface MpModule {
  FilesetResolver: { forVisionTasks(basePath: string): Promise<unknown> };
  FaceLandmarker: { createFromOptions(fileset: unknown, options: Record<string, unknown>): Promise<MpLandmarker<MpFaceResult>> };
  PoseLandmarker: { createFromOptions(fileset: unknown, options: Record<string, unknown>): Promise<MpLandmarker<MpPoseResult>> };
}

type Delegate = 'GPU' | 'CPU';

function toLandmarks(src: MpLandmark[] | undefined): Landmark[] {
  return (src ?? []).map((p) => ({ x: p.x, y: p.y, z: p.z, visibility: p.visibility }));
}

class MediapipeDetector implements Detector {
  private lastTs = 0;
  private pose: MpLandmarker<MpPoseResult> | null = null;

  constructor(
    private readonly mp: MpModule,
    private readonly fileset: unknown,
    private face: MpLandmarker<MpFaceResult>,
    readonly delegate: Delegate,
    private readonly poseBuf: () => Promise<Uint8Array>,
  ) {}

  get hasPose(): boolean {
    return this.pose !== null;
  }

  async ensurePose(): Promise<void> {
    if (this.pose) return;
    const buf = await this.poseBuf();
    try {
      this.pose = await this.mp.PoseLandmarker.createFromOptions(this.fileset, {
        baseOptions: { modelAssetBuffer: buf, delegate: this.delegate },
        runningMode: 'VIDEO',
        numPoses: 1,
      });
    } catch (e) {
      throw new ModelLoadError('init', (e as Error)?.message);
    }
  }

  detect(surface: VideoSurface, tMs: number, want: Want): DetectionFrame {
    const video = surface as unknown as HTMLVideoElement; // implementasi web: VideoSurface adalah HTMLVideoElement
    // MediaPipe mensyaratkan stempel waktu naik; paksa naik walau jam berhenti/duplikat.
    const ts = Math.max(Math.round(tMs), this.lastTs + 1);
    this.lastTs = ts;
    const aspect = video.videoWidth > 0 && video.videoHeight > 0 ? video.videoWidth / video.videoHeight : 4 / 3;
    let face: DetectionFrame['face'] = null;
    let pose: DetectionFrame['pose'] = null;
    if (want.face) {
      const r = this.face.detectForVideo(video, ts);
      const lm = r.faceLandmarks?.[0];
      if (lm && lm.length > 0) {
        const blend: Record<string, number> = {};
        for (const c of r.faceBlendshapes?.[0]?.categories ?? []) blend[c.categoryName] = c.score;
        face = { landmarks: toLandmarks(lm), blendshapes: blend };
      }
    }
    let poseRan = false;
    if (want.pose && this.pose) {
      poseRan = true;
      const r = this.pose.detectForVideo(video, ts);
      const lm = r.landmarks?.[0];
      if (lm && lm.length > 0) pose = { landmarks: toLandmarks(lm) };
    }
    return { face, pose, faceRan: want.face, poseRan, aspect };
  }

  close(): void {
    try {
      this.face.close();
    } catch {
      /* sudah ditutup */
    }
    try {
      this.pose?.close();
    } catch {
      /* sudah ditutup */
    }
    this.pose = null;
  }
}

export const mediapipeLoader: DetectorLoader = async ({ pose, onProgress, onTiming }) => {
  const clock = () => performance.now();
  let t = clock();
  const lap = (phase: 'manifest' | 'library' | 'download' | 'init') => {
    const n = clock();
    onTiming?.(phase, Math.round(n - t));
    t = n;
  };
  if (typeof WebAssembly === 'undefined') throw new ModelLoadError('unsupported');
  const base = import.meta.env.BASE_URL;

  onProgress?.('Memeriksa aset tracking...');
  const manifest = await loadManifest(base);
  const faceEntry = manifest.files.find((f) => f.id === 'face');
  const poseEntry = manifest.files.find((f) => f.id === 'pose');
  if (!faceEntry || !poseEntry) throw new ModelLoadError('assets-missing', 'model tidak tercantum di manifest');
  lap('manifest');

  // Pustaka JS dan model wajah diunduh BERSAMAAN (keduanya independen); waktu masing-masing diukur terpisah.
  const fetchModel = (entry: typeof faceEntry, label: string) => () =>
    fetchBytes(assetUrl(base, entry.path), (l, t) => onProgress?.(`Mengunduh ${label}...`, t > 0 ? Math.min(l / t, 1) : undefined), entry.bytes);

  onProgress?.('Memuat pustaka dan model wajah...');
  const timed = async <T>(phase: 'library' | 'download', work: () => Promise<T>): Promise<T> => {
    const s0 = clock();
    const r = await work();
    onTiming?.(phase, Math.round(clock() - s0));
    return r;
  };
  const libP = timed('library', async () => {
    try {
      return (await import('@mediapipe/tasks-vision')) as unknown as MpModule;
    } catch (e) {
      throw new ModelLoadError('lib', (e as Error)?.message);
    }
  });
  const faceP = timed('download', fetchModel(faceEntry, 'model wajah'));
  faceP.catch(() => undefined); // galat dilaporkan lewat Promise.all di bawah
  libP.catch(() => undefined);
  const [mp, faceBuf] = await Promise.all([libP, faceP]);
  t = clock();

  onProgress?.('Menyiapkan mesin tracking...');
  let fileset: unknown;
  try {
    fileset = await mp.FilesetResolver.forVisionTasks(assetUrl(base, 'mediapipe/wasm'));
  } catch (e) {
    throw new ModelLoadError('assets-missing', (e as Error)?.message);
  }

  const make = async (delegate: Delegate) =>
    mp.FaceLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetBuffer: faceBuf, delegate },
      runningMode: 'VIDEO',
      numFaces: 1,
      outputFaceBlendshapes: true,
      outputFacialTransformationMatrixes: false,
    });

  let delegate: Delegate = 'GPU';
  let face: MpLandmarker<MpFaceResult>;
  try {
    face = await make('GPU');
  } catch {
    // WebGL/GPU tidak tersedia atau gagal: coba CPU (lebih lambat)
    delegate = 'CPU';
    onProgress?.('GPU tidak tersedia, memakai CPU (lebih lambat)...');
    try {
      face = await make('CPU');
    } catch (e) {
      throw new ModelLoadError('init', (e as Error)?.message);
    }
  }

  lap('init');
  const det = new MediapipeDetector(mp, fileset, face, delegate, fetchModel(poseEntry, 'model badan'));
  if (pose) {
    try {
      await det.ensurePose();
    } catch (e) {
      det.close();
      throw e;
    }
  }
  return det;
};
