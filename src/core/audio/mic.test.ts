import { describe, expect, it } from 'vitest';
import type { AudioInputSource, AudioLevelStream } from '../../platform/ports';
import { MicError, MicManager } from './mic';

class FakeStream implements AudioLevelStream {
  closed = 0;
  value = 0.2;
  private ended: Array<() => void> = [];
  level() { return this.value; }
  onEnded(fn: () => void) { this.ended.push(fn); }
  close() { this.closed++; }
  end() { this.ended.forEach((f) => f()); }
}
class FakeSource implements AudioInputSource {
  supported = true;
  secure = true;
  opened = 0;
  streams: FakeStream[] = [];
  failWith: unknown = null;
  gate: Promise<void> | null = null;
  async queryPermission() { return 'prompt' as const; }
  async open() {
    this.opened++;
    if (this.gate) await this.gate;
    if (this.failWith) throw this.failWith;
    const s = new FakeStream();
    this.streams.push(s);
    return s;
  }
}

describe('MicManager', () => {
  it('tidak membuka mikrofon sebelum start(); start() mengaktifkan dan read() memberi level', async () => {
    const src = new FakeSource();
    const m = new MicManager(src);
    expect(src.opened).toBe(0);
    expect(m.read()).toBe(0);
    expect(await m.start()).toBe(true);
    expect(m.status).toBe('aktif');
    expect(m.read()).toBeCloseTo(0.2);
  });
  it('izin ditolak: status galat dengan pesan jelas, tidak ada sumber tersisa', async () => {
    const src = new FakeSource();
    src.failWith = new MicError('denied');
    const m = new MicManager(src);
    expect(await m.start()).toBe(false);
    expect(m.status).toBe('galat');
    expect(m.error?.code).toBe('denied');
    expect(m.error?.message).toMatch(/Izin mikrofon ditolak/);
    expect(m.permission).toBe('denied');
    expect(m.read()).toBe(0);
  });
  it('galat mentah dipetakan menjadi unknown; tanpa dukungan/HTTPS ditolak sebelum open', async () => {
    const a = new FakeSource();
    a.failWith = new Error('boom');
    const ma = new MicManager(a);
    await ma.start();
    expect(ma.error?.code).toBe('unknown');
    const b = new FakeSource();
    b.supported = false;
    const mb = new MicManager(b);
    await mb.start();
    expect(mb.error?.code).toBe('unsupported');
    expect(b.opened).toBe(0);
    const c = new FakeSource();
    c.secure = false;
    const mc = new MicManager(c);
    await mc.start();
    expect(mc.error?.code).toBe('insecure');
  });
  it('stop() melepas sumber (track ditutup) dan idempoten; level kembali 0', async () => {
    const src = new FakeSource();
    const m = new MicManager(src);
    await m.start();
    m.stop();
    m.stop();
    expect(src.streams[0].closed).toBe(1);
    expect(m.status).toBe('mati');
    expect(m.read()).toBe(0);
  });
  it('stop() saat menunggu izin membatalkan: aliran yang datang terlambat langsung ditutup', async () => {
    const src = new FakeSource();
    let release!: () => void;
    src.gate = new Promise<void>((r) => (release = r));
    const m = new MicManager(src);
    const p = m.start();
    expect(m.status).toBe('meminta');
    m.stop();
    release();
    expect(await p).toBe(false);
    expect(src.streams[0].closed).toBe(1);
    expect(m.status).toBe('mati');
  });
  it('mikrofon dicabut dari luar: dilepas dan status galat "ended"', async () => {
    const src = new FakeSource();
    const m = new MicManager(src);
    await m.start();
    src.streams[0].end();
    expect(m.status).toBe('galat');
    expect(m.error?.code).toBe('ended');
    expect(src.streams[0].closed).toBe(1);
  });
  it('dispose() melepas semuanya dan menghapus pendengar; start ganda tidak membuka dua kali', async () => {
    const src = new FakeSource();
    const m = new MicManager(src);
    let n = 0;
    m.onChange(() => n++);
    await Promise.all([m.start(), m.start()]);
    expect(src.opened).toBe(1);
    m.dispose();
    expect(src.streams[0].closed).toBe(1);
    const seen = n;
    m.stop();
    expect(n).toBe(seen);
  });
  it('level tidak valid dari sumber dipangkas ke 0..1', async () => {
    const src = new FakeSource();
    const m = new MicManager(src);
    await m.start();
    src.streams[0].value = NaN;
    expect(m.read()).toBe(0);
    src.streams[0].value = 7;
    expect(m.read()).toBe(1);
  });
});
