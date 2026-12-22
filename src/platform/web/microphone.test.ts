import { describe, expect, it } from 'vitest';
import { MicManager } from '../../core/audio/mic';
import { WebMicSource, mapMicError, type MicEnv } from './microphone';

function fakeEnv(over: Partial<MicEnv> & { reject?: unknown } = {}) {
  const log = { stopped: 0, ctxClosed: 0, connected: [] as string[], getCalls: 0 };
  const track = { stop: () => log.stopped++, addEventListener() {}, removeEventListener() {} };
  const media = { getTracks: () => [track], getAudioTracks: () => [track] } as unknown as MediaStream;
  const ctx = {
    destination: { tag: 'destination' },
    resume: async () => {},
    close: async () => { log.ctxClosed++; },
    createAnalyser: () => ({ fftSize: 0, getFloatTimeDomainData: (b: Float32Array) => b.fill(0.1), connect: (n: { tag?: string }) => log.connected.push(n.tag ?? 'x') }),
    createMediaStreamSource: () => ({ connect: (n: unknown) => log.connected.push(n === ctx.destination ? 'destination' : 'analyser'), disconnect() {} }),
  } as unknown as AudioContext;
  const env: MicEnv = {
    mediaDevices: { getUserMedia: async () => { log.getCalls++; if (over.reject) throw over.reject; return media; } } as unknown as MicEnv['mediaDevices'],
    isSecureContext: true,
    createContext: () => ctx,
    ...over,
  };
  return { env, log };
}

describe('WebMicSource', () => {
  it('memetakan galat browser ke kode MicError', () => {
    expect(mapMicError({ name: 'NotAllowedError' }).code).toBe('denied');
    expect(mapMicError({ name: 'NotFoundError' }).code).toBe('not-found');
    expect(mapMicError({ name: 'NotReadableError' }).code).toBe('busy');
    expect(mapMicError(new Error('x')).code).toBe('unknown');
  });
  it('level dihitung sebagai RMS; analyser TIDAK disambung ke keluaran audio', async () => {
    const { env, log } = fakeEnv();
    const s = await new WebMicSource(env).open();
    expect(s.level()).toBeCloseTo(0.1, 5);
    expect(log.connected).not.toContain('destination');
    s.close();
  });
  it('close() menghentikan track dan menutup konteks audio; idempoten; level 0 sesudahnya', async () => {
    const { env, log } = fakeEnv();
    const s = await new WebMicSource(env).open();
    s.close();
    s.close();
    expect(log.stopped).toBe(1);
    expect(log.ctxClosed).toBe(1);
    expect(s.level()).toBe(0);
  });
  it('tanpa mediaDevices: tidak didukung; tanpa izin query: unknown; izin ditolak lewat MicManager', async () => {
    const { env } = fakeEnv({ mediaDevices: undefined });
    const src = new WebMicSource(env);
    expect(src.supported).toBe(false);
    expect(await src.queryPermission()).toBe('unsupported');
    const mgr = new MicManager(src);
    await mgr.start();
    expect(mgr.error?.code).toBe('unsupported');
    const denied = fakeEnv({ reject: { name: 'NotAllowedError' } });
    const m2 = new MicManager(new WebMicSource(denied.env));
    expect(await m2.start()).toBe(false);
    expect(m2.error?.code).toBe('denied');
    expect(denied.log.getCalls).toBe(1);
  });
  it('tanpa AudioContext: track dilepas dan galat unsupported (tidak bocor)', async () => {
    const { env, log } = fakeEnv({ createContext: () => null });
    await expect(new WebMicSource(env).open()).rejects.toThrow(/tidak mendukung/);
    expect(log.stopped).toBe(1);
  });
  it('izin tidak bisa dibaca (permissions.query melempar): unknown, tidak error', async () => {
    const { env } = fakeEnv({ permissions: { query: async () => { throw new TypeError('x'); } } });
    expect(await new WebMicSource(env).queryPermission()).toBe('unknown');
  });
});
