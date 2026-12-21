import { describe, expect, it } from 'vitest';
import { STEPS, CalibrationSession, defaultCalibration, isCalibrated } from '../core/tracking/calibration';
import { defaultSettings } from '../core/tracking/settings';
import { loadCalibration, loadSettings, resetCalibration, saveCalibration, saveSettings, type MetaStore } from './trackingStore';
import type { FaceFeatures } from '../core/tracking/types';

function memStore(): MetaStore & { data: Map<string, unknown> } {
  const data = new Map<string, unknown>();
  return {
    data,
    async getMeta<T>(k: string) { return data.get(k) as T | undefined; },
    async setMeta(k: string, v: unknown) { data.set(k, structuredClone(v)); },
    async deleteMeta(k: string) { data.delete(k); },
  };
}
const f: FaceFeatures = { headX: 0.1, headY: 0, yaw: 0, pitch: 0.55, roll: 0, eyeOpenL: 0.9, eyeOpenR: 0.9, gazeX: 0, gazeY: 0, mouthOpen: 0, smile: 0, mouthWidth: 0.5, browUp: 0, browDown: 0, squint: 0 };

describe('penyimpanan tracking', () => {
  it('belum ada data: bawaan', async () => {
    const st = memStore();
    expect((await loadSettings(st)).profile).toBe('balanced');
    expect(isCalibrated(await loadCalibration(st))).toBe(false);
  });

  it('pengaturan tersimpan dan terbaca kembali', async () => {
    const st = memStore();
    const s = defaultSettings();
    s.mode = 'direct';
    s.sensitivity.head = 1.5;
    s.parts.waist = false;
    await saveSettings(st, s);
    const back = await loadSettings(st);
    expect(back.mode).toBe('direct');
    expect(back.sensitivity.head).toBe(1.5);
    expect(back.parts.waist).toBe(false);
  });

  it('kalibrasi: simpan, muat, reset', async () => {
    const st = memStore();
    const sess = new CalibrationSession(STEPS[0], defaultCalibration());
    for (let i = 0; i < 60; i++) sess.push({ face: f, body: null }, i * 33);
    const r = sess.finish();
    expect(r.ok).toBe(true);
    await saveCalibration(st, r.calibration);
    const loaded = await loadCalibration(st);
    expect(isCalibrated(loaded)).toBe(true);
    expect(loaded.neutral.headX).toBeCloseTo(0.1, 3);
    const fresh = await resetCalibration(st);
    expect(isCalibrated(fresh)).toBe(false);
    expect(st.data.has('tracking.calibration')).toBe(false);
    expect(isCalibrated(await loadCalibration(st))).toBe(false);
  });

  it('data rusak di penyimpanan tidak merusak aplikasi', async () => {
    const st = memStore();
    st.data.set('tracking.settings', { version: 1, smoothing: 'x', mode: 5 });
    st.data.set('tracking.calibration', 'rusak');
    const s = await loadSettings(st);
    expect(s.smoothing).toBeGreaterThan(-1);
    expect(isCalibrated(await loadCalibration(st))).toBe(false);
  });

  it('galat penyimpanan saat baca: kembali ke bawaan', async () => {
    const st = { ...memStore(), getMeta: async () => { throw new Error('idb'); } } as unknown as MetaStore;
    expect((await loadSettings(st)).profile).toBe('balanced');
  });

  it('tidak ada data kamera/biometrik mentah pada rekaman yang disimpan', async () => {
    const st = memStore();
    await saveSettings(st, defaultSettings());
    const sess = new CalibrationSession(STEPS[0], defaultCalibration());
    for (let i = 0; i < 60; i++) sess.push({ face: f, body: null }, i * 33);
    await saveCalibration(st, sess.finish().calibration);
    const dump = JSON.stringify([...st.data.values()]);
    expect(dump).not.toContain('landmarks');
    expect(dump).not.toContain('blendshapes');
    expect(dump).not.toContain('data:image');
  });
});
