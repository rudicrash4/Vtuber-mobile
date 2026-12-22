// Format paket model .vtmodel (Fase 6.3). Murni: membangun dan memvalidasi isi paket tanpa DOM/IndexedDB.
//
// Struktur (ZIP, lihat zip.ts). Bentuk data SAMA dengan penyimpanan aplikasi (Part, Layer, Bone, Binding,
// SpriteAsset), tanpa format kedua:
//   manifest.json   versi format, versi aplikasi, nama, jumlah, dan ukuran + CRC32 tiap berkas
//   model.json      nama model
//   assembly.json   layer (urutan = urutan z, indeks 0 paling belakang) dan grup
//   rig.json        template, bone (hirarki, posisi, rotasi, batas), dan ikatan layer->bone
//   parts.json      bagian (kotak pada sprite sheet) dari sprite sheet yang dipakai model
//   assets.json     metadata sprite sheet dan berkas teksturnya
//   textures/*      byte gambar asli (tidak di-flatten, tidak di-encode ulang)
//   config.json     (v2, opsional) rig wajah/kepala/mata/alis, pemetaan mulut, ekspresi, physics rambut, lip sync (config.ts)
// Tidak disimpan: riwayat editor, pengaturan workspace, data/kalibrasi tracking, kamera, dan profil performa.

import type { Assembly, Layer, LayerGroup, Part, PartSource } from '../model';
import { MAX_BONES, validateRig, type Binding, type Bone, type BoneRole, BONE_ROLES } from '../rig';
import { MAX_NAME_LENGTH, MAX_PARTS_PER_ASSET, type SpriteAsset } from '../project';
import { sanitizeModelConfig, type ModelConfig } from './config';
import { crc32, isSafePath, unzip, zipStore, type Inflate, type ZipFile } from './zip';

export const FORMAT_ID = 'vtmodel';
/** versi 2 (Fase 6.4) menambah config.json; paket versi 1 tetap dapat diimpor (tanpa konfigurasi). */
export const FORMAT_VERSION = 2;
export const FILE_EXTENSION = '.vtmodel';
export const MIME = 'application/octet-stream';

export const LIMITS = {
  /** ukuran berkas paket (byte) */
  maxPackageBytes: 160 * 1024 * 1024,
  maxTextureBytes: 48 * 1024 * 1024,
  maxJsonBytes: 8 * 1024 * 1024,
  maxAssets: 64,
  maxParts: 6000,
  maxLayers: 2000,
  maxTextureDim: 16384,
  maxEntries: 64 + 8,
} as const;

export class VtModelError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'VtModelError';
  }
}
const fail = (msg: string): never => {
  throw new VtModelError(msg);
};

// ---------- tipe ----------

export interface ModelSource {
  name: string;
  assets: Array<{ asset: Omit<SpriteAsset, 'projectId'> & { projectId?: string }; data: Uint8Array }>;
  parts: Part[];
  assembly: Pick<Assembly, 'layers' | 'groups'>;
  rig: { template: string | null; bones: Bone[]; bindings: Binding[] } | null;
  /** konfigurasi rig/mulut/rambut/lip sync (versi 2); opsional */
  config?: ModelConfig | null;
}

export interface Manifest {
  format: typeof FORMAT_ID;
  formatVersion: number;
  app: string;
  appVersion: string;
  createdAt: number;
  name: string;
  counts: { assets: number; parts: number; layers: number; bones: number; bindings: number };
  files: Record<string, { size: number; crc32: number }>;
}

export interface ParsedAsset {
  id: string;
  name: string;
  mime: string;
  width: number;
  height: number;
  origin?: SpriteAsset['origin'];
  data: Uint8Array;
}

export type ParsedPart = Omit<Part, 'projectId'>;

export interface ParsedModel {
  manifest: Manifest;
  name: string;
  assets: ParsedAsset[];
  parts: ParsedPart[];
  layers: Layer[];
  groups: LayerGroup[];
  rig: { template: string | null; bones: Bone[]; bindings: Binding[] };
  /** null bila paket versi 1 atau tanpa konfigurasi */
  config: ModelConfig | null;
}

export interface BuildResult {
  bytes: Uint8Array;
  fileName: string;
  warnings: string[];
}

// ---------- utilitas validasi ----------

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const str = (v: unknown, max: number, what: string, allowEmpty = false): string => {
  if (typeof v !== 'string' || (!allowEmpty && v.trim() === '') || v.length > max) fail(`Data rusak: ${what} tidak valid.`);
  return v as string;
};
const num = (v: unknown, what: string): number => {
  if (!fin(v)) fail(`Data rusak: ${what} bukan angka yang valid.`);
  return v as number;
};
const bool = (v: unknown, what: string): boolean => {
  if (typeof v !== 'boolean') fail(`Data rusak: ${what} harus benar/salah.`);
  return v as boolean;
};
const arr = (v: unknown, max: number, what: string): unknown[] => {
  if (!Array.isArray(v)) return fail(`Data rusak: ${what} bukan daftar.`);
  if (v.length > max) fail(`${what} terlalu banyak (${v.length}, batas ${max}).`);
  return v;
};

const TEXTURE_MIME: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };

function sniffMime(d: Uint8Array): string | null {
  if (d.length >= 24 && d[0] === 0x89 && d[1] === 0x50 && d[2] === 0x4e && d[3] === 0x47 && d[4] === 0x0d && d[5] === 0x0a && d[6] === 0x1a && d[7] === 0x0a) return 'image/png';
  if (d.length >= 3 && d[0] === 0xff && d[1] === 0xd8 && d[2] === 0xff) return 'image/jpeg';
  if (d.length >= 12 && d[0] === 0x52 && d[1] === 0x49 && d[2] === 0x46 && d[3] === 0x46 && d[8] === 0x57 && d[9] === 0x45 && d[10] === 0x42 && d[11] === 0x50) return 'image/webp';
  return null;
}
function pngSize(d: Uint8Array): { w: number; h: number } {
  const v = new DataView(d.buffer, d.byteOffset, d.byteLength);
  return { w: v.getUint32(16), h: v.getUint32(20) };
}

const enc = new TextEncoder();
const json = (v: unknown): Uint8Array => enc.encode(JSON.stringify(v));

// ---------- membangun paket ----------

/** Nama berkas aman dari nama model (huruf/angka/spasi/. _ -). */
export function packageFileName(name: string): string {
  const base = name.replace(/[^\p{L}\p{N} ._-]+/gu, '').trim().replace(/\s+/g, ' ').slice(0, 60) || 'Model';
  return `${base}${FILE_EXTENSION}`;
}

/** Memeriksa kelengkapan sumber ekspor. Mengembalikan galat (menghalangi) dan peringatan (tidak menghalangi). */
export function validateForExport(src: ModelSource): { errors: string[]; warnings: string[] } {
  const errors: string[] = [];
  const warnings: string[] = [];
  const assetIds = new Set(src.assets.map((a) => a.asset.id));
  const partById = new Map(src.parts.map((p) => [p.id, p]));
  if (src.assembly.layers.length === 0) errors.push('Model belum punya layer. Rakit karakter terlebih dahulu.');
  for (const l of src.assembly.layers) {
    const part = partById.get(l.partId);
    if (!part) errors.push(`Layer "${l.id}" merujuk bagian yang tidak ada.`);
    else if (!assetIds.has(part.assetId)) errors.push(`Bagian "${part.name}" merujuk sprite sheet yang tidak ada.`);
  }
  for (const a of src.assets) {
    if (!a.data || a.data.length === 0) errors.push(`Gambar sprite sheet "${a.asset.name}" kosong.`);
    else if (!TEXTURE_MIME[a.asset.mime]) errors.push(`Format gambar "${a.asset.mime}" pada "${a.asset.name}" tidak didukung untuk ekspor.`);
  }
  if (src.assets.length > LIMITS.maxAssets) errors.push(`Jumlah sprite sheet (${src.assets.length}) melebihi batas ${LIMITS.maxAssets}.`);
  const layerIds = new Set(src.assembly.layers.map((l) => l.id));
  if (layerIds.size !== src.assembly.layers.length) errors.push('Ada id layer ganda.');
  if (!src.rig || src.rig.bones.length === 0) warnings.push('Model belum punya Bone Rigging; hanya rakitan yang diekspor.');
  else {
    for (const i of validateRig(src.rig.bones, src.rig.bindings)) errors.push(`Rig tidak valid: ${i.message}`);
    for (const b of src.rig.bindings) if (!layerIds.has(b.layerId)) errors.push('Ada ikatan bone ke layer yang tidak ada.');
    if (src.rig.bindings.length === 0) warnings.push('Rig tidak mengikat layer mana pun ke bone.');
  }
  return { errors, warnings };
}

export function buildPackage(src: ModelSource, appVersion: string, now = Date.now()): BuildResult {
  const { errors, warnings } = validateForExport(src);
  if (errors.length) fail(`Ekspor dibatalkan karena data belum lengkap:\n- ${errors.slice(0, 6).join('\n- ')}`);

  const files: ZipFile[] = [];
  const assetsDoc = src.assets.map((a, i) => {
    const ext = TEXTURE_MIME[a.asset.mime];
    const file = `textures/t${String(i + 1).padStart(4, '0')}.${ext}`;
    files.push({ path: file, data: a.data });
    return {
      id: a.asset.id,
      name: a.asset.name,
      mime: a.asset.mime,
      width: a.asset.width,
      height: a.asset.height,
      file,
      ...(a.asset.origin ? { origin: a.asset.origin } : {}),
    };
  });
  const rig = src.rig ?? { template: null, bones: [], bindings: [] };
  const docs: ZipFile[] = [
    { path: 'model.json', data: json({ name: src.name }) },
    { path: 'assembly.json', data: json({ layers: src.assembly.layers, groups: src.assembly.groups }) },
    { path: 'rig.json', data: json({ template: rig.template, bones: rig.bones, bindings: rig.bindings }) },
    { path: 'parts.json', data: json({ parts: src.parts.map(({ projectId: _p, ...rest }) => (void _p, rest)) }) },
    { path: 'assets.json', data: json({ assets: assetsDoc }) },
    ...(src.config ? [{ path: 'config.json', data: json(src.config) }] : []),
  ];
  const all = [...docs, ...files];
  const manifest: Manifest = {
    format: FORMAT_ID,
    formatVersion: FORMAT_VERSION,
    app: 'vtuber-studio-mobile',
    appVersion,
    createdAt: now,
    name: src.name,
    counts: { assets: src.assets.length, parts: src.parts.length, layers: src.assembly.layers.length, bones: rig.bones.length, bindings: rig.bindings.length },
    files: Object.fromEntries(all.map((f) => [f.path, { size: f.data.length, crc32: crc32(f.data) }])),
  };
  const bytes = zipStore([{ path: 'manifest.json', data: json(manifest) }, ...all]);
  if (bytes.length > LIMITS.maxPackageBytes) fail(`Paket terlalu besar (${Math.round(bytes.length / 1048576)} MB, batas ${LIMITS.maxPackageBytes / 1048576} MB).`);
  return { bytes, fileName: packageFileName(src.name), warnings };
}

// ---------- membaca paket ----------

type Docs = Record<string, unknown>;
/** Migrasi dokumen dari versi v ke v+1. v1 -> v2: config.json baru dan opsional, jadi dokumen v1 sah apa adanya. */
export type Migration = (docs: Docs) => Docs;
export const MIGRATIONS: Record<number, Migration> = {
  1: (docs) => ({ ...docs, config: undefined }),
};

export function migrateDocs(docs: Docs, from: number, migrations: Record<number, Migration> = MIGRATIONS, target = FORMAT_VERSION): Docs {
  let cur = docs;
  for (let v = from; v < target; v++) {
    const m = migrations[v];
    if (!m) fail(`Tidak ada jalur migrasi dari format versi ${v}.`);
    cur = m(cur);
  }
  return cur;
}

function parseJson(files: Map<string, Uint8Array>, path: string): unknown {
  const d = files.get(path);
  if (!d) return fail(`Paket tidak lengkap: berkas ${path} tidak ditemukan.`);
  if (d.length > LIMITS.maxJsonBytes) fail(`Berkas ${path} terlalu besar.`);
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(d));
  } catch {
    return fail(`Berkas ${path} rusak (bukan JSON yang valid).`);
  }
}

function parseManifest(v: unknown): Manifest {
  if (!isObj(v) || v.format !== FORMAT_ID) return fail('Ini bukan berkas model VTuber Studio (.vtmodel yang valid).');
  const ver = v.formatVersion;
  if (typeof ver !== 'number' || !Number.isInteger(ver) || ver < 1) return fail('Versi format paket tidak valid.');
  if (ver > FORMAT_VERSION) fail(`Paket dibuat dengan format versi ${ver}, lebih baru dari yang didukung aplikasi ini (versi ${FORMAT_VERSION}). Perbarui aplikasi lalu coba lagi.`);
  if (!isObj(v.files)) return fail('Manifest rusak: daftar berkas tidak ada.');
  const files: Manifest['files'] = {};
  for (const [k, f] of Object.entries(v.files)) {
    if (!isSafePath(k) || !isObj(f) || !fin(f.size) || !fin(f.crc32)) return fail('Manifest rusak: daftar berkas tidak valid.');
    files[k] = { size: f.size as number, crc32: f.crc32 as number };
  }
  const c = isObj(v.counts) ? v.counts : {};
  const cnt = (k: string) => (fin(c[k]) ? (c[k] as number) : 0);
  return {
    format: FORMAT_ID,
    formatVersion: ver,
    app: typeof v.app === 'string' ? v.app.slice(0, 60) : '',
    appVersion: typeof v.appVersion === 'string' ? v.appVersion.slice(0, 30) : '',
    createdAt: fin(v.createdAt) ? (v.createdAt as number) : 0,
    name: typeof v.name === 'string' ? v.name.slice(0, MAX_NAME_LENGTH) : '',
    counts: { assets: cnt('assets'), parts: cnt('parts'), layers: cnt('layers'), bones: cnt('bones'), bindings: cnt('bindings') },
    files,
  };
}

function parseLayer(v: unknown, i: number): Layer {
  if (!isObj(v)) return fail(`Data rusak: layer #${i + 1} tidak valid.`);
  const w = `layer #${i + 1}`;
  const opacity = num(v.opacity, `${w}.opacity`);
  if (opacity < 0 || opacity > 1) fail(`Data rusak: opasitas ${w} di luar 0..1.`);
  const gid = v.groupId;
  if (gid !== null && typeof gid !== 'string') fail(`Data rusak: grup ${w} tidak valid.`);
  return {
    id: str(v.id, 80, `id ${w}`),
    partId: str(v.partId, 80, `bagian ${w}`),
    x: num(v.x, `${w}.x`),
    y: num(v.y, `${w}.y`),
    rotation: num(v.rotation, `${w}.rotation`),
    scaleX: num(v.scaleX, `${w}.scaleX`),
    scaleY: num(v.scaleY, `${w}.scaleY`),
    pivotX: num(v.pivotX, `${w}.pivotX`),
    pivotY: num(v.pivotY, `${w}.pivotY`),
    opacity,
    visible: bool(v.visible, `${w}.visible`),
    locked: bool(v.locked, `${w}.locked`),
    groupId: gid as string | null,
  };
}

function parseBone(v: unknown, i: number): Bone {
  if (!isObj(v)) return fail(`Data rusak: bone #${i + 1} tidak valid.`);
  const w = `bone #${i + 1}`;
  const role = v.role;
  if (typeof role !== 'string' || !(BONE_ROLES as readonly string[]).includes(role)) fail(`Data rusak: peran ${w} tidak dikenal.`);
  const pid = v.parentId;
  if (pid !== null && typeof pid !== 'string') fail(`Data rusak: induk ${w} tidak valid.`);
  return {
    id: str(v.id, 80, `id ${w}`),
    name: str(v.name, MAX_NAME_LENGTH, `nama ${w}`),
    parentId: pid as string | null,
    role: role as BoneRole,
    x: num(v.x, `${w}.x`),
    y: num(v.y, `${w}.y`),
    rotation: num(v.rotation, `${w}.rotation`),
    length: num(v.length, `${w}.length`),
    limitOn: bool(v.limitOn, `${w}.limitOn`),
    limitMin: num(v.limitMin, `${w}.limitMin`),
    limitMax: num(v.limitMax, `${w}.limitMax`),
  };
}

function parseSource(v: unknown): PartSource | undefined {
  if (v === undefined) return undefined;
  if (!isObj(v) || v.kind !== 'psd') return fail('Data rusak: asal bagian tidak valid.');
  const path = arr(v.path, 50, 'jalur grup PSD').map((s) => str(s, 200, 'nama grup PSD', true));
  return {
    kind: 'psd',
    file: str(v.file, 260, 'nama berkas PSD', true),
    docW: num(v.docW, 'source.docW'),
    docH: num(v.docH, 'source.docH'),
    left: num(v.left, 'source.left'),
    top: num(v.top, 'source.top'),
    stack: num(v.stack, 'source.stack'),
    path,
    layerName: str(v.layerName, 260, 'nama layer PSD', true),
    opacity: num(v.opacity, 'source.opacity'),
    blendMode: str(v.blendMode, 40, 'mode campuran PSD', true),
    ...(v.hidden === undefined ? {} : { hidden: bool(v.hidden, 'source.hidden') }),
  };
}

/** Membaca dan memvalidasi paket. Tidak menyentuh penyimpanan; galat berupa VtModelError dengan pesan Indonesia. */
export async function parsePackage(bytes: Uint8Array, inflate?: Inflate): Promise<ParsedModel> {
  if (bytes.length > LIMITS.maxPackageBytes) fail(`Berkas terlalu besar (batas ${LIMITS.maxPackageBytes / 1048576} MB).`);
  let entries: ZipFile[];
  try {
    entries = await unzip(bytes, { maxEntries: LIMITS.maxEntries, maxEntryBytes: LIMITS.maxTextureBytes, maxTotalBytes: LIMITS.maxPackageBytes }, inflate);
  } catch (e) {
    throw new VtModelError(e instanceof Error ? e.message : 'Arsip tidak dapat dibaca.');
  }
  const files = new Map(entries.map((e) => [e.path, e.data]));
  const allowed = /^(manifest|model|assembly|rig|parts|assets|config)\.json$|^textures\/[A-Za-z0-9_-]{1,40}\.(png|jpg|webp)$/;
  for (const p of files.keys()) if (!allowed.test(p)) fail(`Berkas tak dikenal dalam paket: ${p.slice(0, 60)}.`);

  const manifest = parseManifest(parseJson(files, 'manifest.json'));
  // keutuhan: setiap berkas tercantum dengan ukuran dan CRC yang sama
  for (const [p, d] of files) {
    if (p === 'manifest.json') continue;
    const m = manifest.files[p];
    if (!m) fail(`Berkas ${p} tidak tercantum di manifest.`);
    else if (m.size !== d.length || m.crc32 !== crc32(d)) fail(`Berkas ${p} tidak cocok dengan manifest (rusak atau diubah).`);
  }
  for (const p of Object.keys(manifest.files)) if (!files.has(p)) fail(`Paket tidak lengkap: ${p} tercantum tetapi tidak ada.`);

  let docs: Docs = {};
  for (const p of ['model', 'assembly', 'rig', 'parts', 'assets']) docs[p] = parseJson(files, `${p}.json`);
  if (manifest.formatVersion >= 2 && files.has('config.json')) docs.config = parseJson(files, 'config.json');
  docs = migrateDocs(docs, manifest.formatVersion);

  const model = docs.model;
  const name = isObj(model) ? str(model.name, MAX_NAME_LENGTH * 2, 'nama model') : fail('Data rusak: model.json tidak valid.');

  // ---- sprite sheet ----
  const assetsDoc = isObj(docs.assets) ? arr(docs.assets.assets, LIMITS.maxAssets, 'Daftar sprite sheet') : fail('Data rusak: assets.json tidak valid.');
  const assets: ParsedAsset[] = [];
  const assetIds = new Set<string>();
  assetsDoc.forEach((a, i) => {
    if (!isObj(a)) return fail(`Data rusak: sprite sheet #${i + 1} tidak valid.`);
    const id = str(a.id, 80, `id sprite sheet #${i + 1}`);
    if (assetIds.has(id)) fail('Data rusak: id sprite sheet ganda.');
    assetIds.add(id);
    const file = str(a.file, 80, `berkas tekstur #${i + 1}`);
    const data = files.get(file);
    if (!data || !file.startsWith('textures/')) return fail(`Tekstur ${file.slice(0, 60)} tidak ada dalam paket.`);
    const width = num(a.width, `lebar sprite sheet #${i + 1}`);
    const height = num(a.height, `tinggi sprite sheet #${i + 1}`);
    if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width > LIMITS.maxTextureDim || height > LIMITS.maxTextureDim) {
      fail(`Ukuran sprite sheet #${i + 1} tidak valid (maks ${LIMITS.maxTextureDim}px).`);
    }
    const mime = sniffMime(data);
    if (!mime) return fail(`Tekstur ${file.slice(0, 60)} bukan gambar PNG/JPEG/WebP yang valid.`);
    if (a.mime !== mime) fail(`Tipe gambar ${file.slice(0, 60)} tidak sesuai metadata.`);
    if (mime === 'image/png') {
      const s = pngSize(data);
      if (s.w !== width || s.h !== height) fail(`Ukuran gambar ${file.slice(0, 60)} (${s.w}x${s.h}) tidak sesuai metadata (${width}x${height}).`);
    }
    let origin: SpriteAsset['origin'];
    if (a.origin !== undefined) {
      const o = a.origin;
      if (!isObj(o) || o.kind !== 'psd') return fail('Data rusak: asal sprite sheet tidak valid.');
      origin = { kind: 'psd', fileName: str(o.fileName, 260, 'nama berkas PSD', true), docW: num(o.docW, 'origin.docW'), docH: num(o.docH, 'origin.docH'), layerCount: num(o.layerCount, 'origin.layerCount') };
    }
    assets.push({ id, name: str(a.name, MAX_NAME_LENGTH * 2, `nama sprite sheet #${i + 1}`), mime, width, height, ...(origin ? { origin } : {}), data });
  });
  const assetById = new Map(assets.map((a) => [a.id, a]));

  // ---- bagian ----
  const partsDoc = isObj(docs.parts) ? arr(docs.parts.parts, LIMITS.maxParts, 'Daftar bagian') : fail('Data rusak: parts.json tidak valid.');
  const perAsset = new Map<string, number>();
  const partIds = new Set<string>();
  const parts: ParsedPart[] = partsDoc.map((p, i) => {
    if (!isObj(p)) return fail(`Data rusak: bagian #${i + 1} tidak valid.`);
    const id = str(p.id, 80, `id bagian #${i + 1}`);
    if (partIds.has(id)) fail('Data rusak: id bagian ganda.');
    partIds.add(id);
    const assetId = str(p.assetId, 80, `sprite sheet bagian #${i + 1}`);
    const asset = assetById.get(assetId);
    if (!asset) return fail(`Bagian "${String(p.name).slice(0, 40)}" merujuk sprite sheet yang tidak ada.`);
    const c = (perAsset.get(assetId) ?? 0) + 1;
    perAsset.set(assetId, c);
    if (c > MAX_PARTS_PER_ASSET) fail(`Jumlah bagian pada satu sprite sheet melebihi batas ${MAX_PARTS_PER_ASSET}.`);
    const x = num(p.x, `bagian #${i + 1}.x`);
    const y = num(p.y, `bagian #${i + 1}.y`);
    const w = num(p.w, `bagian #${i + 1}.w`);
    const h = num(p.h, `bagian #${i + 1}.h`);
    if (w < 1 || h < 1 || x < 0 || y < 0 || x + w > asset.width || y + h > asset.height) fail(`Bagian "${String(p.name).slice(0, 40)}" berada di luar sprite sheet.`);
    const source = parseSource(p.source);
    return {
      id,
      assetId,
      name: str(p.name, MAX_NAME_LENGTH * 2, `nama bagian #${i + 1}`),
      category: str(p.category, 40, `kategori bagian #${i + 1}`),
      x,
      y,
      w,
      h,
      order: num(p.order, `urutan bagian #${i + 1}`),
      createdAt: fin(p.createdAt) ? (p.createdAt as number) : 0,
      ...(source ? { source } : {}),
    };
  });

  // ---- rakitan ----
  const asmDoc = isObj(docs.assembly) ? docs.assembly : fail('Data rusak: assembly.json tidak valid.');
  const layers = arr((asmDoc as Docs).layers, LIMITS.maxLayers, 'Daftar layer').map(parseLayer);
  if (layers.length === 0) fail('Model tidak memiliki layer.');
  const layerIds = new Set<string>();
  for (const l of layers) {
    if (layerIds.has(l.id)) fail('Data rusak: id layer ganda.');
    layerIds.add(l.id);
    if (!partIds.has(l.partId)) fail(`Layer "${l.id}" merujuk bagian yang tidak ada dalam paket.`);
  }
  const groups: LayerGroup[] = arr((asmDoc as Docs).groups, 500, 'Daftar grup').map((g, i) => {
    if (!isObj(g)) return fail(`Data rusak: grup #${i + 1} tidak valid.`);
    return { id: str(g.id, 80, `id grup #${i + 1}`), name: str(g.name, MAX_NAME_LENGTH * 2, `nama grup #${i + 1}`, true) };
  });
  const groupIds = new Set(groups.map((g) => g.id));
  for (const l of layers) if (l.groupId !== null && !groupIds.has(l.groupId)) fail(`Layer "${l.id}" merujuk grup yang tidak ada.`);

  // ---- rig ----
  const rigDoc = isObj(docs.rig) ? docs.rig : fail('Data rusak: rig.json tidak valid.');
  const bones = arr((rigDoc as Docs).bones, MAX_BONES, 'Daftar bone').map(parseBone);
  const bindings: Binding[] = arr((rigDoc as Docs).bindings, LIMITS.maxLayers, 'Daftar ikatan').map((b, i) => {
    if (!isObj(b)) return fail(`Data rusak: ikatan #${i + 1} tidak valid.`);
    return { layerId: str(b.layerId, 80, `layer ikatan #${i + 1}`), boneId: str(b.boneId, 80, `bone ikatan #${i + 1}`) };
  });
  for (const i of validateRig(bones, bindings)) fail(`Rig tidak valid: ${i.message}`);
  for (const b of bindings) if (!layerIds.has(b.layerId)) fail('Ada ikatan bone ke layer yang tidak ada dalam paket.');
  const tpl = (rigDoc as Docs).template;
  if (tpl !== null && tpl !== undefined && typeof tpl !== 'string') fail('Data rusak: template rig tidak valid.');

  const config = docs.config === undefined ? null : sanitizeModelConfig(docs.config, layerIds, new Set(bones.map((b) => b.id)));
  return { manifest, name, assets, parts, layers, groups, rig: { template: typeof tpl === 'string' ? tpl.slice(0, 80) : null, bones, bindings }, config };
}

