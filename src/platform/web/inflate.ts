// Inflate "deflate-raw" lewat DecompressionStream bawaan browser (dipakai pembaca .vtmodel bila arsip
// terkompresi). Pembacaan dihentikan segera bila keluaran melebihi ukuran yang dideklarasikan (anti zip-bomb).
import type { Inflate } from '../../core/vtmodel/zip';

export const inflateRaw: Inflate = async (data, expectedSize) => {
  if (typeof DecompressionStream === 'undefined') throw new Error('DecompressionStream tidak tersedia');
  const ds = new DecompressionStream('deflate-raw');
  const writer = ds.writable.getWriter();
  void writer.write(data as unknown as BufferSource).then(() => writer.close()).catch(() => undefined);
  const reader = ds.readable.getReader();
  const out = new Uint8Array(expectedSize);
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (n + value.length > expectedSize) {
      await reader.cancel();
      throw new Error('keluaran melebihi ukuran yang dideklarasikan');
    }
    out.set(value, n);
    n += value.length;
  }
  return out.subarray(0, n);
};
