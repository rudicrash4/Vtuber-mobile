import { describe, expect, it } from 'vitest';
import { LIMITS, formatBytes, readPngHeader, validateSpriteSheet } from './validation';

/** Membuat header PNG minimal (signature + IHDR) untuk pengujian. */
function pngHeader(width: number, height: number, colorType = 6, bitDepth = 8): Uint8Array {
  const bytes = new Uint8Array(33);
  bytes.set([137, 80, 78, 71, 13, 10, 26, 10], 0);
  const view = new DataView(bytes.buffer);
  view.setUint32(8, 13); // panjang chunk IHDR
  bytes.set([73, 72, 68, 82], 12); // 'IHDR'
  view.setUint32(16, width);
  view.setUint32(20, height);
  bytes[24] = bitDepth;
  bytes[25] = colorType;
  return bytes;
}

describe('readPngHeader', () => {
  it('membaca dimensi dan tipe warna RGBA', () => {
    const info = readPngHeader(pngHeader(1024, 768));
    expect(info).toEqual({ width: 1024, height: 768, bitDepth: 8, colorType: 6, hasAlpha: true });
  });

  it('menolak data yang bukan PNG', () => {
    expect(readPngHeader(new Uint8Array(64))).toBeNull();
    expect(readPngHeader(new Uint8Array([1, 2, 3]))).toBeNull();
  });

  it('menolak PNG yang chunk pertamanya bukan IHDR', () => {
    const bytes = pngHeader(10, 10);
    bytes.set([73, 68, 65, 84], 12); // 'IDAT'
    expect(readPngHeader(bytes)).toBeNull();
  });

  it('mendeteksi PNG tanpa alpha', () => {
    expect(readPngHeader(pngHeader(10, 10, 2))?.hasAlpha).toBe(false);
  });
});

describe('validateSpriteSheet', () => {
  const file = (size = 100_000) => ({ name: 'sheet.png', size });

  it('menerima PNG RGBA normal tanpa peringatan', () => {
    const res = validateSpriteSheet(file(), pngHeader(2048, 2048));
    expect(res.ok).toBe(true);
    expect(res.errors).toEqual([]);
    expect(res.warnings).toEqual([]);
    expect(res.estimatedMemoryBytes).toBe(2048 * 2048 * 4);
  });

  it('menolak file kosong', () => {
    const res = validateSpriteSheet(file(0), new Uint8Array(0));
    expect(res.ok).toBe(false);
  });

  it('menolak file yang bukan PNG', () => {
    const res = validateSpriteSheet(file(), new Uint8Array(64));
    expect(res.ok).toBe(false);
    expect(res.errors[0]).toContain('PNG');
  });

  it('menolak ukuran file melebihi batas', () => {
    const res = validateSpriteSheet(file(LIMITS.maxFileBytes + 1), pngHeader(100, 100));
    expect(res.ok).toBe(false);
  });

  it('menolak dimensi melebihi batas per sisi', () => {
    const res = validateSpriteSheet(file(), pngHeader(LIMITS.maxDimension + 1, 100));
    expect(res.ok).toBe(false);
  });

  it('menolak total piksel melebihi batas', () => {
    const res = validateSpriteSheet(file(), pngHeader(8000, 8000));
    expect(res.ok).toBe(false);
  });

  it('menolak dimensi 0', () => {
    const res = validateSpriteSheet(file(), pngHeader(0, 100));
    expect(res.ok).toBe(false);
  });

  it('memberi peringatan untuk PNG tanpa alpha', () => {
    const res = validateSpriteSheet(file(), pngHeader(512, 512, 2));
    expect(res.ok).toBe(true);
    expect(res.warnings.length).toBe(1);
  });

  it('memberi peringatan untuk gambar besar', () => {
    const res = validateSpriteSheet(file(), pngHeader(5000, 4000));
    expect(res.ok).toBe(true);
    expect(res.warnings.some((w) => w.includes('besar'))).toBe(true);
  });
});

describe('formatBytes', () => {
  it('memformat satuan', () => {
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(2048)).toBe('2.0 KB');
    expect(formatBytes(5 * 1024 * 1024)).toBe('5.0 MB');
  });
});
