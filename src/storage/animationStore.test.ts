import { describe, expect, it } from 'vitest';
import { MAX_CUSTOM, newCustomClip, sanitizeClip, sanitizeClips } from '../core/animation/clips';
import { defaultSettings, sanitizeSettings, settingsKey } from '../core/animation/settings';
import { loadAnimSettings, loadPresets, saveAnimSettings, savePresets, type MetaStore } from './animationStore';

function memStore(): MetaStore & { data: Map<string, unknown>; writes: number } {
  const data = new Map<string, unknown>();
  const st = {
    data, writes: 0,
    async getMeta<T>(k: string) { return data.get(k) as T | undefined; },
    async setMeta(k: string, v: unknown) { st.writes++; data.set(k, structuredClone(v)); },
    async deleteMeta(k: string) { data.delete(k); },
  };
  return st;
}

describe('pengaturan animasi', () => {
  it('bawaan masuk akal saat belum ada data', async () => {
    const s = await loadAnimSettings(memStore(), 'p1');
    expect(s).toEqual(defaultSettings());
    expect(s.profile).toBe('balanced'); expect(s.physics.enabled).toBe(true);
  });
  it('simpan dan baca kembali per proyek (terpisah antar proyek)', async () => {
    const st = memStore();
    const s = defaultSettings(); s.idle.intensity = 0.2; s.physics.stiffness = 0.9; s.physics.bones = { b1: false }; s.expression.manual = 'sedih'; s.mouth.manual = 'lebar'; s.clips = { senang: { intensity: 0.4, duration: 5, loop: true } };
    await saveAnimSettings(st, 'p1', s);
    expect(await loadAnimSettings(st, 'p1')).toEqual(s);
    expect((await loadAnimSettings(st, 'p2')).idle.intensity).toBe(defaultSettings().idle.intensity);
    expect(st.data.has(settingsKey('p1'))).toBe(true);
  });
  it('data rusak/berbahaya disaring dan dibatasi', () => {
    const s = sanitizeSettings({ profile: 'x', master: 99, idle: { enabled: 'ya', intensity: -4 }, blink: { intervalMin: 8, intervalMax: 2, duration: 99 }, expression: { manual: 'hacker', transition: 0 }, mouth: { manual: 7 }, physics: { stiffness: 'tinggi', bones: { a: true, b: 'x', ['k'.repeat(200)]: true } }, clips: { z: { intensity: 50, duration: -1 } } });
    expect(s.profile).toBe('balanced'); expect(s.master).toBe(1.5); expect(s.idle.enabled).toBe(true); expect(s.idle.intensity).toBe(0);
    expect(s.blink.intervalMax).toBeGreaterThan(s.blink.intervalMin); expect(s.blink.duration).toBe(0.5);
    expect(s.expression.manual).toBe('auto'); expect(s.expression.transition).toBe(0.05); expect(s.mouth.manual).toBe('auto');
    expect(s.physics.stiffness).toBe(0.5); expect(s.physics.bones).toEqual({ a: true });
    expect(s.clips.z).toEqual({ intensity: 1.5, duration: 0.3, loop: false });
    expect(sanitizeSettings(null)).toEqual(defaultSettings());
    expect(sanitizeSettings('abc')).toEqual(defaultSettings());
  });
  it('hanya menyimpan nilai pengaturan: tidak ada data runtime/video', async () => {
    const st = memStore(); await saveAnimSettings(st, 'p', defaultSettings());
    const raw = JSON.stringify([...st.data.values()]);
    expect(/landmark|blendshape|data:image|theta|omega/i.test(raw)).toBe(false);
  });
});

describe('preset kustom', () => {
  it('simpan/baca; id bawaan tidak dapat ditimpa; duplikat dibuang; batas jumlah', async () => {
    const st = memStore();
    const a = newCustomClip('c1', 'Goyang'); a.waves.push({ channel: 'lean', shape: 'noise', amp: 0.3, period: 3, phase: 0.2, mode: 'fill' }); a.expression = 'senang'; a.mouth = 'senyum';
    await savePresets(st, [a, newCustomClip('idle'), newCustomClip('c1')]);
    const back = await loadPresets(st);
    expect(back.map((c) => c.id)).toEqual(['c1']);
    expect(back[0]).toEqual(a);
    const many = Array.from({ length: 80 }, (_, i) => newCustomClip(`x${i}`));
    expect(sanitizeClips(many).length).toBe(MAX_CUSTOM);
  });
  it('menyaring kanal/bentuk tak dikenal dan membatasi angka', () => {
    const c = sanitizeClip({ id: 'q', name: '  ' + 'n'.repeat(100), duration: 9999, intensity: 9, waves: [{ channel: 'bukan', amp: 1 }, { channel: 'roll', shape: 'zig', amp: 99, period: 0 }], expression: 'x', mouth: 'y' })!;
    expect(c.name.length).toBeLessThanOrEqual(40); expect(c.duration).toBe(120); expect(c.intensity).toBe(1.5);
    expect(c.waves).toHaveLength(1); expect(c.waves[0]).toMatchObject({ channel: 'roll', shape: 'sine', amp: 1.5, period: 0.2 });
    expect(c.expression).toBeUndefined(); expect(c.mouth).toBeUndefined();
    expect(sanitizeClip(null)).toBeNull(); expect(sanitizeClip({ name: 'tanpa id' })).toBeNull();
  });
});

describe('kompatibilitas kunci penyimpanan (data pengguna lama)', () => {
  it('kunci meta tidak berubah antarversi; mengganti kunci = kehilangan data pengguna', async () => {
    const { PRESETS_KEY } = await import('../core/animation/settings');
    const { SETTINGS_KEY } = await import('../core/tracking/settings');
    const { CALIBRATION_KEY } = await import('../core/tracking/calibration');
    expect(settingsKey('abc')).toBe('animation.settings.abc');
    expect(PRESETS_KEY).toBe('animation.presets');
    expect(SETTINGS_KEY).toBe('tracking.settings');
    expect(CALIBRATION_KEY).toBe('tracking.calibration');
  });
});
