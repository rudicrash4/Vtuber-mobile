import { describe, expect, it } from 'vitest';
import { StageTimeoutError, dbFailureHint, describeError, formatReport, withTimeout } from './boot';

describe('boot utilitas', () => {
  it('withTimeout: selesai sebelum batas', async () => {
    expect(await withTimeout(Promise.resolve(7), 200, 'x')).toBe(7);
  });
  it('withTimeout: promise yang tidak pernah selesai ditolak dengan nama tahap', async () => {
    let err: unknown;
    try {
      await withTimeout(new Promise<never>(() => {}), 30, 'Membuka database', 'petunjuk');
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(StageTimeoutError);
    expect((err as Error).message.includes('Membuka database')).toBe(true);
    expect((err as Error).message.includes('petunjuk')).toBe(true);
  });
  it('withTimeout: penolakan asli diteruskan apa adanya', async () => {
    const boom = new Error('boom');
    let err: unknown;
    try {
      await withTimeout(Promise.reject(boom), 200, 'x');
    } catch (e) {
      err = e;
    }
    expect(err).toBe(boom);
  });
  it('describeError tidak pernah melempar dan memuat pesan', () => {
    expect(describeError(new TypeError('salah')).includes('salah')).toBe(true);
    expect(describeError({ name: 'X', message: 'pesan' })).toBe('X: pesan');
    expect(describeError('teks')).toBe('teks');
    const cyc: Record<string, unknown> = {};
    cyc.self = cyc;
    expect(typeof describeError(cyc)).toBe('string');
  });
  it('formatReport memuat tahap, error, dan log', () => {
    const t = formatReport({ app: 'A 1', stage: 'Membuka database…', state: 'gagal', error: 'E', log: ['0.1s a'], env: ['UA: x'] });
    expect(t.includes('Tahap terakhir: Membuka database…')).toBe(true);
    expect(t.includes('Error: E')).toBe(true);
    expect(t.includes('0.1s a')).toBe(true);
  });
  it('petunjuk database membedakan timeout dan penolakan penyimpanan', () => {
    expect(dbFailureHint(new StageTimeoutError('db', 1000, '')).includes('tab')).toBe(true);
    const sec = new Error('x');
    sec.name = 'SecurityError';
    expect(dbFailureHint(sec).includes('diblokir')).toBe(true);
    expect(dbFailureHint(new Error('lain')).includes('tidak dihapus')).toBe(true);
  });
});
