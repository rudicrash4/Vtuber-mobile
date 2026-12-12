// Penyimpanan pengaturan dan kalibrasi tracking di IndexedDB (store `meta`). Tidak menyimpan video,
// foto, atau landmark mentah: hanya angka pengaturan dan hasil kalibrasi.

import { CALIBRATION_KEY, defaultCalibration, sanitizeCalibration, type Calibration } from '../core/tracking/calibration';
import { SETTINGS_KEY, defaultSettings, sanitizeSettings, type TrackingSettings } from '../core/tracking/settings';

export interface MetaStore {
  getMeta<T>(key: string): Promise<T | undefined>;
  setMeta(key: string, value: unknown): Promise<void>;
  deleteMeta(key: string): Promise<void>;
}

export async function loadSettings(store: MetaStore): Promise<TrackingSettings> {
  try {
    return sanitizeSettings(await store.getMeta(SETTINGS_KEY));
  } catch {
    return defaultSettings();
  }
}

export async function saveSettings(store: MetaStore, s: TrackingSettings): Promise<void> {
  await store.setMeta(SETTINGS_KEY, JSON.parse(JSON.stringify(s)));
}

export async function loadCalibration(store: MetaStore): Promise<Calibration> {
  try {
    return sanitizeCalibration(await store.getMeta(CALIBRATION_KEY));
  } catch {
    return defaultCalibration();
  }
}

export async function saveCalibration(store: MetaStore, c: Calibration): Promise<void> {
  await store.setMeta(CALIBRATION_KEY, JSON.parse(JSON.stringify(c)));
}

export async function resetCalibration(store: MetaStore): Promise<Calibration> {
  await store.deleteMeta(CALIBRATION_KEY);
  return defaultCalibration();
}
