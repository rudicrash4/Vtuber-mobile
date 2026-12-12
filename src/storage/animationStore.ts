import type { MetaStore } from '../platform/ports';
import { sanitizeClips } from '../core/animation/clips';
import { PRESETS_KEY, sanitizeSettings, settingsKey, type AnimSettings } from '../core/animation/settings';
import type { Clip } from '../core/animation/types';

export type { MetaStore };

export async function loadAnimSettings(store: MetaStore, projectId: string): Promise<AnimSettings> {
  return sanitizeSettings(await store.getMeta<unknown>(settingsKey(projectId)));
}
export async function saveAnimSettings(store: MetaStore, projectId: string, s: AnimSettings): Promise<void> {
  await store.setMeta(settingsKey(projectId), sanitizeSettings(s));
}
export async function loadPresets(store: MetaStore): Promise<Clip[]> {
  return sanitizeClips(await store.getMeta<unknown>(PRESETS_KEY));
}
export async function savePresets(store: MetaStore, clips: readonly Clip[]): Promise<void> {
  await store.setMeta(PRESETS_KEY, sanitizeClips(clips));
}
