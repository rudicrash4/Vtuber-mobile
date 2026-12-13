// Multi-model (Fase 6). Satu proyek dapat memiliki beberapa model karakter. Sprite sheet dan bagian
// (Part) tetap menjadi pustaka bersama proyek; tiap model hanya menyimpan rakitan (layer) dan rig
// miliknya, yang merujuk bagian lewat partId. Id layer dan bone hanya perlu unik di dalam satu model,
// sehingga menggandakan model tidak perlu memetakan ulang id dan tidak pernah menyalin berkas gambar.

import type { Assembly, Part } from './model';
import type { Rig } from './rig';
import { MAX_NAME_LENGTH } from './project';

export interface Model {
  id: string;
  projectId: string;
  name: string;
  createdAt: number;
  updatedAt: number;
}

export const MAX_MODELS_PER_PROJECT = 12;

export function cleanModelName(raw: string): string {
  const name = raw.trim().replace(/\s+/g, ' ');
  if (!name) throw new Error('Nama model tidak boleh kosong.');
  return name.slice(0, MAX_NAME_LENGTH);
}

/** Nama otomatis berikutnya: "Model 1", "Model 2", ... yang belum dipakai. */
export function nextModelName(existing: readonly string[]): string {
  const used = new Set(existing.map((n) => n.toLowerCase()));
  for (let i = 1; i <= MAX_MODELS_PER_PROJECT + 1; i++) {
    const candidate = `Model ${i}`;
    if (!used.has(candidate.toLowerCase())) return candidate;
  }
  return `Model ${existing.length + 1}`;
}

/** Nama salinan yang tidak bentrok: "X (salinan)", "X (salinan 2)", ... */
export function copyName(base: string, existing: readonly string[]): string {
  const used = new Set(existing.map((n) => n.toLowerCase()));
  let candidate = `${base} (salinan)`;
  for (let i = 2; used.has(candidate.toLowerCase()); i++) candidate = `${base} (salinan ${i})`;
  return candidate.slice(0, MAX_NAME_LENGTH);
}

/** Model yang menjadi aktif setelah `removedId` dihapus; null bila tidak ada pengganti. */
export function activeAfterDelete(models: readonly Model[], removedId: string, currentActive: string | null): string | null {
  const rest = models.filter((m) => m.id !== removedId);
  if (rest.length === 0) return null;
  if (currentActive && currentActive !== removedId && rest.some((m) => m.id === currentActive)) return currentActive;
  return rest[0].id;
}

export function canDeleteModel(models: readonly Model[]): boolean {
  return models.length > 1;
}

export function canCreateModel(models: readonly Model[]): boolean {
  return models.length < MAX_MODELS_PER_PROJECT;
}

/** Salinan dalam (deep) rakitan; bagian tetap dirujuk lewat partId yang sama (tanpa menyalin aset). */
export function cloneAssembly(asm: Assembly, validPartIds?: ReadonlySet<string>): Assembly {
  const layers = asm.layers
    .filter((l) => !validPartIds || validPartIds.has(l.partId))
    .map((l) => ({ ...l }));
  const usedGroups = new Set(layers.map((l) => l.groupId).filter((g): g is string => !!g));
  return {
    ...asm,
    layers,
    groups: asm.groups.filter((g) => usedGroups.has(g.id)).map((g) => ({ ...g })),
  };
}

export function cloneRig(rig: Rig): Rig {
  return { ...rig, bones: rig.bones.map((b) => ({ ...b })), bindings: rig.bindings.map((b) => ({ ...b })) };
}

/** Id bagian yang dipakai sebuah rakitan (untuk indikator "dipakai di model aktif"). */
export function usedPartIds(asm: Pick<Assembly, 'layers'> | undefined): Set<string> {
  return new Set((asm?.layers ?? []).map((l) => l.partId));
}

/** Jumlah layer per bagian dalam sebuah rakitan. */
export function partUsageCount(asm: Pick<Assembly, 'layers'> | undefined): Map<string, number> {
  const m = new Map<string, number>();
  for (const l of asm?.layers ?? []) m.set(l.partId, (m.get(l.partId) ?? 0) + 1);
  return m;
}

export interface SheetGroup<P extends Pick<Part, 'assetId'>> {
  assetId: string;
  parts: P[];
}

/** Mengelompokkan bagian per sprite sheet dengan urutan sheet mengikuti `assetOrder`. */
export function groupPartsBySheet<P extends Pick<Part, 'assetId' | 'name' | 'category'>>(
  parts: readonly P[],
  assetOrder: readonly string[],
  filter: { query?: string; assetId?: string | null; category?: string | null } = {},
): SheetGroup<P>[] {
  const q = (filter.query ?? '').trim().toLowerCase();
  const by = new Map<string, P[]>();
  for (const p of parts) {
    if (filter.assetId && p.assetId !== filter.assetId) continue;
    if (filter.category && p.category !== filter.category) continue;
    if (q && !p.name.toLowerCase().includes(q)) continue;
    const list = by.get(p.assetId) ?? [];
    list.push(p);
    by.set(p.assetId, list);
  }
  const out: SheetGroup<P>[] = [];
  for (const id of assetOrder) {
    const list = by.get(id);
    if (list) out.push({ assetId: id, parts: list });
    by.delete(id);
  }
  for (const [id, list] of by) out.push({ assetId: id, parts: list });
  return out;
}
