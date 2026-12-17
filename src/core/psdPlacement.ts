// Penempatan bagian hasil impor PSD ke rakitan (Fase 6.2). Murni: tanpa DOM/penyimpanan.
// Pusat kanvas dokumen PSD menjadi (0,0); setiap layer tetap bagian independen (tidak diratakan).
import { newLayerFromPart, type Layer, type LayerGroup, type Part } from './model';

export interface PsdPlacement {
  layers: Layer[];
  groups: LayerGroup[];
  /** layer yang baru dibuat, dari belakang ke depan */
  added: Layer[];
  /** bagian PSD yang sudah ada di rakitan dan dilewati (tidak ditimpa/digandakan) */
  alreadyPresent: number;
}

export const isPsdPart = (p: Part): boolean => p.source?.kind === 'psd';

/**
 * Menambahkan bagian PSD ke rakitan pada koordinat dokumen asli. Tidak mengubah layer/grup yang sudah ada;
 * layer baru ditumpuk di depan sesuai urutan tumpukan PSD. Visibilitas, opacity, dan grup (path induk) mengikuti PSD.
 */
export function placePsdParts(
  parts: Part[],
  layers: Layer[],
  groups: LayerGroup[],
  newId: () => string,
): PsdPlacement {
  const present = new Set(layers.map((l) => l.partId));
  const psd = parts.filter(isPsdPart);
  const todo = psd.filter((p) => !present.has(p.id)).sort((a, b) => a.source!.stack - b.source!.stack);
  const outGroups = [...groups];
  const byName = new Map(outGroups.map((g) => [g.name, g.id]));
  const added: Layer[] = [];
  for (const part of todo) {
    const src = part.source!;
    const layer = newLayerFromPart(newId(), part, src.left + part.w / 2 - src.docW / 2, src.top + part.h / 2 - src.docH / 2);
    layer.opacity = Math.max(0, Math.min(1, Number.isFinite(src.opacity) ? src.opacity : 1));
    layer.visible = !src.hidden;
    if (src.path.length) {
      const name = src.path.join(' / ');
      let id = byName.get(name);
      if (!id) {
        id = newId();
        outGroups.push({ id, name });
        byName.set(name, id);
      }
      layer.groupId = id;
    }
    added.push(layer);
  }
  return { layers: [...layers, ...added], groups: outGroups, added, alreadyPresent: psd.length - todo.length };
}
