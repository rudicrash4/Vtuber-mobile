// Kontainer ZIP minimal untuk berkas .vtmodel (Fase 6.3). Murni (tanpa DOM), tanpa dependensi.
//
// Penulis memakai metode "stored" (tanpa kompresi): tekstur PNG sudah terkompresi, jadi ukuran praktis sama dan
// pembacaan sederhana serta dapat diprediksi. Pembaca juga menerima "deflate" bila pemanggil menyediakan
// fungsi `inflate` (di web lewat DecompressionStream), dan menolak semua hal lain.
//
// Keamanan pembaca: ukuran yang dideklarasikan diperiksa terhadap batas SEBELUM data dibaca/diinflate
// (menahan zip-bomb), jalur berkas divalidasi (tanpa path traversal), CRC32 diverifikasi, nama ganda ditolak,
// semua offset diperiksa terhadap panjang berkas, dan arsip terenkripsi/ZIP64/multi-disk ditolak.

export class ZipError extends Error {}

export interface ZipFile {
  path: string;
  data: Uint8Array;
}

export interface UnzipLimits {
  maxEntries: number;
  maxEntryBytes: number;
  maxTotalBytes: number;
}

export type Inflate = (data: Uint8Array, expectedSize: number) => Promise<Uint8Array>;

let TABLE: Uint32Array | null = null;
export function crc32(data: Uint8Array): number {
  if (!TABLE) {
    TABLE = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      TABLE[n] = c >>> 0;
    }
  }
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const SIG_LOCAL = 0x04034b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_EOCD = 0x06054b50;
/** 1980-01-01 00:00: deterministik (berkas identik menghasilkan arsip identik). */
const DOS_TIME = 0;
const DOS_DATE = (0 << 9) | (1 << 5) | 1;

/** Jalur aman: relatif, memakai '/', tanpa '..', '.', karakter kontrol, huruf drive, atau panjang berlebihan. */
export function isSafePath(p: string): boolean {
  if (!p || p.length > 160) return false;
  if (p.startsWith('/') || p.includes('\\') || p.includes('\0') || /^[a-zA-Z]:/.test(p)) return false;
  if (/[\x00-\x1f\x7f]/.test(p)) return false;
  return p.split('/').every((seg) => seg !== '' && seg !== '.' && seg !== '..');
}

export function zipStore(files: readonly ZipFile[]): Uint8Array {
  const enc = new TextEncoder();
  const names = files.map((f) => enc.encode(f.path));
  for (const f of files) if (!isSafePath(f.path)) throw new ZipError(`Jalur berkas tidak aman: ${f.path}`);
  let size = 22;
  files.forEach((f, i) => (size += 30 + names[i].length + f.data.length + 46 + names[i].length));
  if (size > 0xffffffff || files.length > 0xfffe) throw new ZipError('Arsip terlalu besar.');
  const out = new Uint8Array(size);
  const v = new DataView(out.buffer);
  let o = 0;
  const offsets: number[] = [];
  const crcs: number[] = [];
  files.forEach((f, i) => {
    offsets.push(o);
    const crc = crc32(f.data);
    crcs.push(crc);
    v.setUint32(o, SIG_LOCAL, true);
    v.setUint16(o + 4, 20, true);
    v.setUint16(o + 6, 0x0800, true); // nama UTF-8
    v.setUint16(o + 8, 0, true); // stored
    v.setUint16(o + 10, DOS_TIME, true);
    v.setUint16(o + 12, DOS_DATE, true);
    v.setUint32(o + 14, crc, true);
    v.setUint32(o + 18, f.data.length, true);
    v.setUint32(o + 22, f.data.length, true);
    v.setUint16(o + 26, names[i].length, true);
    v.setUint16(o + 28, 0, true);
    out.set(names[i], o + 30);
    out.set(f.data, o + 30 + names[i].length);
    o += 30 + names[i].length + f.data.length;
  });
  const cdStart = o;
  files.forEach((f, i) => {
    v.setUint32(o, SIG_CENTRAL, true);
    v.setUint16(o + 4, 20, true);
    v.setUint16(o + 6, 20, true);
    v.setUint16(o + 8, 0x0800, true);
    v.setUint16(o + 10, 0, true);
    v.setUint16(o + 12, DOS_TIME, true);
    v.setUint16(o + 14, DOS_DATE, true);
    v.setUint32(o + 16, crcs[i], true);
    v.setUint32(o + 20, f.data.length, true);
    v.setUint32(o + 24, f.data.length, true);
    v.setUint16(o + 28, names[i].length, true);
    v.setUint32(o + 42, offsets[i], true);
    out.set(names[i], o + 46);
    o += 46 + names[i].length;
  });
  v.setUint32(o, SIG_EOCD, true);
  v.setUint16(o + 8, files.length, true);
  v.setUint16(o + 10, files.length, true);
  v.setUint32(o + 12, o - cdStart, true);
  v.setUint32(o + 16, cdStart, true);
  return out;
}

export async function unzip(data: Uint8Array, limits: UnzipLimits, inflate?: Inflate): Promise<ZipFile[]> {
  if (data.length < 22) throw new ZipError('Berkas terlalu kecil untuk menjadi arsip .vtmodel.');
  const v = new DataView(data.buffer, data.byteOffset, data.byteLength);
  // EOCD: cari dari belakang (komentar arsip maksimum 65535 byte)
  let eocd = -1;
  for (let i = data.length - 22; i >= Math.max(0, data.length - 22 - 65535); i--) {
    if (v.getUint32(i, true) === SIG_EOCD) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new ZipError('Bukan arsip ZIP yang valid (akhir arsip tidak ditemukan).');
  const disk = v.getUint16(eocd + 4, true);
  const total = v.getUint16(eocd + 10, true);
  const cdSize = v.getUint32(eocd + 12, true);
  const cdOff = v.getUint32(eocd + 16, true);
  if (disk !== 0 || v.getUint16(eocd + 6, true) !== 0) throw new ZipError('Arsip multi-bagian tidak didukung.');
  if (total === 0xffff || cdSize === 0xffffffff || cdOff === 0xffffffff) throw new ZipError('Arsip ZIP64 tidak didukung.');
  if (total > limits.maxEntries) throw new ZipError(`Jumlah berkas dalam arsip (${total}) melebihi batas ${limits.maxEntries}.`);
  if (cdOff + cdSize > eocd) throw new ZipError('Direktori arsip rusak.');

  const dec = new TextDecoder('utf-8', { fatal: true });
  const out: ZipFile[] = [];
  const seen = new Set<string>();
  let totalBytes = 0;
  let p = cdOff;
  for (let i = 0; i < total; i++) {
    if (p + 46 > cdOff + cdSize || v.getUint32(p, true) !== SIG_CENTRAL) throw new ZipError('Direktori arsip rusak.');
    const flags = v.getUint16(p + 8, true);
    const method = v.getUint16(p + 10, true);
    const crc = v.getUint32(p + 16, true);
    const csize = v.getUint32(p + 20, true);
    const usize = v.getUint32(p + 24, true);
    const nameLen = v.getUint16(p + 28, true);
    const extraLen = v.getUint16(p + 30, true);
    const commentLen = v.getUint16(p + 32, true);
    const localOff = v.getUint32(p + 42, true);
    if (p + 46 + nameLen + extraLen + commentLen > cdOff + cdSize) throw new ZipError('Direktori arsip rusak.');
    let name: string;
    try {
      name = dec.decode(data.subarray(p + 46, p + 46 + nameLen));
    } catch {
      throw new ZipError('Nama berkas dalam arsip tidak valid.');
    }
    p += 46 + nameLen + extraLen + commentLen;
    if (name.endsWith('/')) continue; // entri direktori diabaikan
    if (!isSafePath(name)) throw new ZipError(`Jalur berkas tidak aman dalam arsip: ${JSON.stringify(name.slice(0, 60))}.`);
    if (seen.has(name)) throw new ZipError(`Berkas ganda dalam arsip: ${name}.`);
    seen.add(name);
    if (flags & 1) throw new ZipError('Arsip terenkripsi tidak didukung.');
    if (usize > limits.maxEntryBytes) throw new ZipError(`Berkas "${name}" terlalu besar (${usize} byte, batas ${limits.maxEntryBytes}).`);
    totalBytes += usize;
    if (totalBytes > limits.maxTotalBytes) throw new ZipError(`Total ukuran isi arsip melebihi batas ${limits.maxTotalBytes} byte.`);
    if (localOff + 30 > data.length || v.getUint32(localOff, true) !== SIG_LOCAL) throw new ZipError(`Header berkas "${name}" rusak.`);
    const start = localOff + 30 + v.getUint16(localOff + 26, true) + v.getUint16(localOff + 28, true);
    if (start + csize > data.length) throw new ZipError(`Data berkas "${name}" terpotong (berkas rusak atau tidak lengkap).`);
    const raw = data.subarray(start, start + csize);
    let content: Uint8Array;
    if (method === 0) {
      if (csize !== usize) throw new ZipError(`Ukuran berkas "${name}" tidak konsisten.`);
      content = raw.slice();
    } else if (method === 8) {
      if (!inflate) throw new ZipError(`Berkas "${name}" memakai kompresi yang tidak didukung di perangkat ini.`);
      try {
        content = await inflate(raw, usize);
      } catch {
        throw new ZipError(`Gagal mengekstrak berkas "${name}" (data terkompresi rusak).`);
      }
      if (content.length !== usize) throw new ZipError(`Ukuran berkas "${name}" setelah ekstraksi tidak sesuai.`);
    } else throw new ZipError(`Metode kompresi ${method} pada "${name}" tidak didukung.`);
    if (crc32(content) !== crc) throw new ZipError(`Checksum berkas "${name}" tidak cocok (berkas rusak).`);
    out.push({ path: name, data: content });
  }
  return out;
}
