import type { MetaStore } from '../platform/ports';
// Pengaturan lip sync mikrofon (hanya angka). Status "mikrofon aktif" TIDAK disimpan: mikrofon selalu mati saat aplikasi dibuka.
import { LIPSYNC_KEY, defaultLipSync, sanitizeLipSync, type LipSyncSettings } from '../core/audio/lipSync';

export async function loadLipSync(store: MetaStore): Promise<LipSyncSettings> {
  try {
    return sanitizeLipSync(await store.getMeta(LIPSYNC_KEY));
  } catch {
    return defaultLipSync();
  }
}

export async function saveLipSync(store: MetaStore, s: LipSyncSettings): Promise<void> {
  await store.setMeta(LIPSYNC_KEY, JSON.parse(JSON.stringify(s)));
}
