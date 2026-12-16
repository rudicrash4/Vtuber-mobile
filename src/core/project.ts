// Model data proyek (tipe dan aturan murni). Tidak bergantung pada IndexedDB maupun DOM.
// Implementasi penyimpanan ada di src/storage/db.ts.

import type { Assembly } from './model';

export interface Project {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
}

export interface SpriteAsset {
  id: string;
  projectId: string;
  name: string;
  mime: string;
  size: number;
  width: number;
  height: number;
  createdAt: number;
  /** Byte PNG asli; tidak pernah dimodifikasi (sumber asli dipertahankan). */
  data: ArrayBuffer;
  /** hanya ada pada sprite sheet hasil impor PSD (atlas layer) */
  origin?: { kind: 'psd'; fileName: string; docW: number; docH: number; layerCount: number };
}

export const MAX_NAME_LENGTH = 80;
export const MAX_PARTS_PER_ASSET = 2000;

/**
 * Membuang layer yang merujuk bagian yang sudah tidak ada.
 * Mengembalikan assembly baru bila ada perubahan, atau null bila tidak ada yang berubah.
 */
export function pruneAssembly(asm: Assembly, validPartIds: Set<string>): Assembly | null {
  const layers = asm.layers.filter((l) => validPartIds.has(l.partId));
  if (layers.length === asm.layers.length) return null;
  const usedGroups = new Set(layers.map((l) => l.groupId).filter((g): g is string => !!g));
  return {
    ...asm,
    layers,
    groups: asm.groups.filter((g) => usedGroups.has(g.id)),
    updatedAt: Date.now(),
  };
}
