// Aset tracking (WASM MediaPipe + model .task): dilayani dari situs sendiri (GitHub Pages), tanpa CDN.
// Berkas diletakkan di dist saat build oleh scripts/fetch-tracking-assets.mjs, dan di-cache Service
// Worker (CacheFirst) setelah diunduh pertama kali sehingga dapat dipakai offline.

import { ModelLoadError } from '../../core/tracking/detector';

export interface AssetEntry {
  /** path relatif terhadap base situs, mis. models/face_landmarker.task */
  path: string;
  bytes: number;
  sha256: string;
  kind: 'model' | 'wasm';
  /** id model: face | pose */
  id?: string;
  license?: string;
  source?: string;
}

export interface AssetManifest {
  version: number;
  mediapipeVersion: string;
  files: AssetEntry[];
}

export function assetUrl(base: string, path: string): string {
  return `${base.endsWith('/') ? base : base + '/'}${path.replace(/^\//, '')}`;
}

export async function loadManifest(base: string, fetchFn: typeof fetch = fetch): Promise<AssetManifest> {
  let res: Response;
  try {
    res = await fetchFn(assetUrl(base, 'models/manifest.json'), { cache: 'no-cache' });
  } catch {
    // offline sebelum pernah diunduh, atau jaringan putus; SW dapat tetap menjawab dari cache
    throw new ModelLoadError('download', 'manifest');
  }
  if (res.status === 404) throw new ModelLoadError('assets-missing');
  if (!res.ok) throw new ModelLoadError('download', `HTTP ${res.status}`);
  let json: unknown;
  try {
    json = await res.json();
  } catch {
    throw new ModelLoadError('assets-missing', 'manifest tidak valid');
  }
  const m = json as Partial<AssetManifest>;
  if (!m || !Array.isArray(m.files) || m.files.length === 0) throw new ModelLoadError('assets-missing', 'manifest kosong');
  return m as AssetManifest;
}

export type ProgressFn = (loaded: number, total: number) => void;

/** Mengunduh berkas dengan progres. HTTP 404 = aset belum ter-deploy; selain itu kegagalan unduh. */
export async function fetchBytes(url: string, onProgress?: ProgressFn, expectedBytes?: number, fetchFn: typeof fetch = fetch): Promise<Uint8Array> {
  let res: Response;
  try {
    res = await fetchFn(url);
  } catch (e) {
    throw new ModelLoadError('download', (e as Error)?.message);
  }
  if (res.status === 404) throw new ModelLoadError('assets-missing', url.split('/').pop());
  if (!res.ok) throw new ModelLoadError('download', `HTTP ${res.status}`);
  const total = Number(res.headers.get('content-length')) || expectedBytes || 0;
  if (!res.body) {
    const buf = new Uint8Array(await res.arrayBuffer());
    onProgress?.(buf.length, buf.length);
    return validate(buf, expectedBytes);
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let loaded = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      loaded += value.length;
      onProgress?.(loaded, total || loaded);
    }
  } catch (e) {
    throw new ModelLoadError('download', (e as Error)?.message);
  }
  const out = new Uint8Array(loaded);
  let o = 0;
  for (const c of chunks) {
    out.set(c, o);
    o += c.length;
  }
  return validate(out, expectedBytes);
}

function validate(buf: Uint8Array, expected?: number): Uint8Array {
  if (buf.length < 1024) throw new ModelLoadError('assets-missing', 'berkas terlalu kecil');
  // SPA fallback / halaman galat sering mengembalikan HTML: tolak.
  if (buf[0] === 0x3c) throw new ModelLoadError('assets-missing', 'respons bukan berkas model');
  if (expected && Math.abs(buf.length - expected) > expected * 0.02) throw new ModelLoadError('download', `ukuran ${buf.length} tidak sesuai ${expected}`);
  return buf;
}

export type CacheState = 'tersimpan' | 'belum' | 'tidak-tersedia';

/** Apakah berkas sudah ada di cache browser (Cache API, mis. dari Service Worker). */
export async function isCached(url: string): Promise<CacheState> {
  if (typeof caches === 'undefined') return 'tidak-tersedia';
  try {
    return (await caches.match(url)) ? 'tersimpan' : 'belum';
  } catch {
    return 'tidak-tersedia';
  }
}

export interface AssetStatus {
  manifest: AssetManifest | null;
  error: ModelLoadError | null;
  cached: Record<string, CacheState>;
  totalBytes: number;
}

export async function assetStatus(base: string, fetchFn: typeof fetch = fetch): Promise<AssetStatus> {
  try {
    const manifest = await loadManifest(base, fetchFn);
    const cached: Record<string, CacheState> = {};
    for (const f of manifest.files) cached[f.path] = await isCached(assetUrl(base, f.path));
    return { manifest, error: null, cached, totalBytes: manifest.files.reduce((s, f) => s + f.bytes, 0) };
  } catch (e) {
    return { manifest: null, error: e instanceof ModelLoadError ? e : new ModelLoadError('download'), cached: {}, totalBytes: 0 };
  }
}

/** Mengunduh semua aset agar tersimpan untuk penggunaan offline (diminta pengguna). */
export async function prefetchAll(base: string, onProgress: (done: number, total: number, name: string) => void, fetchFn: typeof fetch = fetch): Promise<void> {
  const manifest = await loadManifest(base, fetchFn);
  const total = manifest.files.reduce((s, f) => s + f.bytes, 0);
  let done = 0;
  for (const f of manifest.files) {
    const before = done;
    await fetchBytes(
      assetUrl(base, f.path),
      (l) => onProgress(before + l, total, f.path),
      f.bytes,
      fetchFn,
    );
    done += f.bytes;
    onProgress(done, total, f.path);
  }
}
