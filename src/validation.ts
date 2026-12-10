// Validasi sprite sheet PNG berdasarkan header file (tanpa mendekode seluruh gambar).
// Fungsi murni agar dapat diuji di CI tanpa browser.

export const LIMITS = {
  maxFileBytes: 20 * 1024 * 1024, // 20 MB
  maxDimension: 8192, // piksel per sisi
  maxPixels: 36_000_000, // total piksel
  warnPixels: 16_000_000,
  warnMemoryBytes: 64 * 1024 * 1024,
} as const;

export interface PngInfo {
  width: number;
  height: number;
  bitDepth: number;
  colorType: number;
  hasAlpha: boolean;
}

export interface ValidationResult {
  ok: boolean;
  errors: string[];
  warnings: string[];
  info?: PngInfo;
  /** Estimasi memori setelah didekode ke RGBA 8-bit (byte). */
  estimatedMemoryBytes?: number;
}

const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];

/** Membaca IHDR dari byte awal file. Mengembalikan null bila bukan PNG yang valid. */
export function readPngHeader(bytes: Uint8Array): PngInfo | null {
  if (bytes.length < 26) return null;
  for (let i = 0; i < PNG_SIGNATURE.length; i++) {
    if (bytes[i] !== PNG_SIGNATURE[i]) return null;
  }
  // Chunk pertama wajib IHDR: panjang(4) + 'IHDR'(4) mulai di offset 8.
  const type = String.fromCharCode(bytes[12], bytes[13], bytes[14], bytes[15]);
  if (type !== 'IHDR') return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = view.getUint32(16);
  const height = view.getUint32(20);
  const bitDepth = bytes[24];
  const colorType = bytes[25];
  return {
    width,
    height,
    bitDepth,
    colorType,
    hasAlpha: colorType === 4 || colorType === 6,
  };
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function validateSpriteSheet(
  file: { name: string; size: number },
  header: Uint8Array,
): ValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (file.size === 0) {
    return { ok: false, errors: ['File kosong.'], warnings };
  }
  if (file.size > LIMITS.maxFileBytes) {
    errors.push(
      `Ukuran file ${formatBytes(file.size)} melebihi batas ${formatBytes(LIMITS.maxFileBytes)}.`,
    );
  }

  const info = readPngHeader(header);
  if (!info) {
    errors.push('Bukan file PNG yang valid. Hanya PNG (disarankan RGBA transparan) yang didukung.');
    return { ok: false, errors, warnings };
  }

  if (info.width === 0 || info.height === 0) {
    errors.push('Dimensi gambar tidak valid (0 piksel).');
    return { ok: false, errors, warnings, info };
  }

  if (info.width > LIMITS.maxDimension || info.height > LIMITS.maxDimension) {
    errors.push(
      `Dimensi ${info.width}×${info.height} melebihi batas ${LIMITS.maxDimension}×${LIMITS.maxDimension} piksel per sisi.`,
    );
  }

  const pixels = info.width * info.height;
  if (pixels > LIMITS.maxPixels) {
    errors.push(
      `Total ${pixels.toLocaleString('id-ID')} piksel melebihi batas ${LIMITS.maxPixels.toLocaleString('id-ID')} piksel.`,
    );
  }

  const estimatedMemoryBytes = pixels * 4;
  if (errors.length === 0) {
    if (!info.hasAlpha) {
      warnings.push(
        'Header PNG tidak memiliki kanal alpha. Sprite mungkin tidak transparan, sehingga auto-slicing (Fase 2) kurang akurat.',
      );
    }
    if (pixels > LIMITS.warnPixels || estimatedMemoryBytes > LIMITS.warnMemoryBytes) {
      warnings.push(
        `Gambar besar: estimasi memori terdekode ${formatBytes(estimatedMemoryBytes)}. Perangkat dengan RAM terbatas bisa lambat.`,
      );
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    info,
    estimatedMemoryBytes,
  };
}
