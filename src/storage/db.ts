import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { Assembly, Part } from '../core/model';
import { assertValidRig, pruneBindings, type Rig } from '../core/rig';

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
}

interface MetaRecord {
  key: string;
  value: unknown;
}

interface StudioSchema extends DBSchema {
  projects: { key: string; value: Project };
  assets: {
    key: string;
    value: SpriteAsset;
    indexes: { 'by-project': string };
  };
  meta: { key: string; value: MetaRecord };
  // v2 (Fase 2)
  parts: {
    key: string;
    value: Part;
    indexes: { 'by-asset': string; 'by-project': string };
  };
  assemblies: { key: string; value: Assembly };
  // v3 (Fase 3)
  rigs: { key: string; value: Rig };
}

export const DB_NAME = 'vtuber-studio';
export const DB_VERSION = 3;
export const MAX_NAME_LENGTH = 80;
export const MAX_PARTS_PER_ASSET = 2000;

function cleanName(raw: string, label: string): string {
  const name = raw.trim().replace(/\s+/g, ' ');
  if (!name) throw new Error(`${label} tidak boleh kosong.`);
  return name.slice(0, MAX_NAME_LENGTH);
}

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

export class Store {
  private constructor(private readonly db: IDBPDatabase<StudioSchema>) {}

  static async open(name: string = DB_NAME): Promise<Store> {
    const db = await openDB<StudioSchema>(name, DB_VERSION, {
      upgrade(database, oldVersion) {
        if (oldVersion < 1) {
          database.createObjectStore('projects', { keyPath: 'id' });
          const assets = database.createObjectStore('assets', { keyPath: 'id' });
          assets.createIndex('by-project', 'projectId');
          database.createObjectStore('meta', { keyPath: 'key' });
        }
        if (oldVersion < 2) {
          const parts = database.createObjectStore('parts', { keyPath: 'id' });
          parts.createIndex('by-asset', 'assetId');
          parts.createIndex('by-project', 'projectId');
          database.createObjectStore('assemblies', { keyPath: 'projectId' });
        }
        if (oldVersion < 3) {
          database.createObjectStore('rigs', { keyPath: 'projectId' });
        }
      },
    });
    return new Store(db);
  }

  close(): void {
    this.db.close();
  }

  // ---- Proyek ----

  async createProject(rawName: string): Promise<Project> {
    const now = Date.now();
    const project: Project = {
      id: crypto.randomUUID(),
      name: cleanName(rawName, 'Nama proyek'),
      createdAt: now,
      updatedAt: now,
    };
    await this.db.put('projects', project);
    return project;
  }

  async getProject(id: string): Promise<Project | undefined> {
    return this.db.get('projects', id);
  }

  async listProjects(): Promise<Project[]> {
    const all = await this.db.getAll('projects');
    return all.sort((a, b) => b.updatedAt - a.updatedAt);
  }

  async renameProject(id: string, rawName: string): Promise<Project> {
    const project = await this.db.get('projects', id);
    if (!project) throw new Error('Proyek tidak ditemukan.');
    project.name = cleanName(rawName, 'Nama proyek');
    project.updatedAt = Date.now();
    await this.db.put('projects', project);
    return project;
  }

  /** Menandai proyek berubah (dipakai sebagai autosave timestamp). */
  async touchProject(id: string): Promise<void> {
    const project = await this.db.get('projects', id);
    if (!project) return;
    project.updatedAt = Date.now();
    await this.db.put('projects', project);
  }

  /** Menggandakan proyek beserta aset, bagian, dan rakitannya (id dipetakan ulang). */
  async duplicateProject(id: string): Promise<Project> {
    const source = await this.db.get('projects', id);
    if (!source) throw new Error('Proyek tidak ditemukan.');
    const now = Date.now();
    const copy: Project = {
      id: crypto.randomUUID(),
      name: `${source.name} (salinan)`.slice(0, MAX_NAME_LENGTH),
      createdAt: now,
      updatedAt: now,
    };
    const assets = await this.db.getAllFromIndex('assets', 'by-project', id);
    const parts = await this.db.getAllFromIndex('parts', 'by-project', id);
    const assembly = await this.db.get('assemblies', id);
    const rig = await this.db.get('rigs', id);

    const assetMap = new Map<string, string>();
    for (const a of assets) assetMap.set(a.id, crypto.randomUUID());
    const partMap = new Map<string, string>();
    for (const p of parts) partMap.set(p.id, crypto.randomUUID());

    const tx = this.db.transaction(['projects', 'assets', 'parts', 'assemblies', 'rigs'], 'readwrite');
    await tx.objectStore('projects').put(copy);
    for (const asset of assets) {
      await tx.objectStore('assets').put({
        ...asset,
        id: assetMap.get(asset.id)!,
        projectId: copy.id,
        data: asset.data.slice(0),
      });
    }
    for (const part of parts) {
      await tx.objectStore('parts').put({
        ...part,
        id: partMap.get(part.id)!,
        assetId: assetMap.get(part.assetId) ?? part.assetId,
        projectId: copy.id,
      });
    }
    if (assembly) {
      await tx.objectStore('assemblies').put({
        ...assembly,
        projectId: copy.id,
        layers: assembly.layers
          .filter((l) => partMap.has(l.partId))
          .map((l) => ({ ...l, partId: partMap.get(l.partId)! })),
        groups: assembly.groups.map((g) => ({ ...g })),
        updatedAt: now,
      });
    }
    if (rig) {
      // id layer dan bone tidak berubah (unik per proyek), jadi ikatan tetap valid pada salinan.
      await tx.objectStore('rigs').put({
        ...rig,
        projectId: copy.id,
        bones: rig.bones.map((b) => ({ ...b })),
        bindings: rig.bindings.map((b) => ({ ...b })),
        updatedAt: now,
      });
    }
    await tx.done;
    return copy;
  }

  async deleteProject(id: string): Promise<void> {
    const assetKeys = await this.db.getAllKeysFromIndex('assets', 'by-project', id);
    const partKeys = await this.db.getAllKeysFromIndex('parts', 'by-project', id);
    const tx = this.db.transaction(['projects', 'assets', 'parts', 'assemblies', 'rigs'], 'readwrite');
    for (const key of assetKeys) await tx.objectStore('assets').delete(key);
    for (const key of partKeys) await tx.objectStore('parts').delete(key);
    await tx.objectStore('assemblies').delete(id);
    await tx.objectStore('rigs').delete(id);
    await tx.objectStore('projects').delete(id);
    await tx.done;
  }

  // ---- Aset ----

  async addAsset(
    projectId: string,
    input: Omit<SpriteAsset, 'id' | 'projectId' | 'createdAt'>,
  ): Promise<SpriteAsset> {
    const project = await this.db.get('projects', projectId);
    if (!project) throw new Error('Proyek tidak ditemukan.');
    const asset: SpriteAsset = {
      ...input,
      name: cleanName(input.name, 'Nama aset'),
      id: crypto.randomUUID(),
      projectId,
      createdAt: Date.now(),
    };
    const tx = this.db.transaction(['assets', 'projects'], 'readwrite');
    await tx.objectStore('assets').put(asset);
    project.updatedAt = Date.now();
    await tx.objectStore('projects').put(project);
    await tx.done;
    return asset;
  }

  async getAsset(id: string): Promise<SpriteAsset | undefined> {
    return this.db.get('assets', id);
  }

  async listAssets(projectId: string): Promise<SpriteAsset[]> {
    const all = await this.db.getAllFromIndex('assets', 'by-project', projectId);
    return all.sort((a, b) => b.createdAt - a.createdAt);
  }

  async countAssets(projectId: string): Promise<number> {
    return this.db.countFromIndex('assets', 'by-project', projectId);
  }

  async renameAsset(id: string, rawName: string): Promise<void> {
    const asset = await this.db.get('assets', id);
    if (!asset) throw new Error('Aset tidak ditemukan.');
    asset.name = cleanName(rawName, 'Nama aset');
    await this.db.put('assets', asset);
    await this.touchProject(asset.projectId);
  }

  /** Menghapus aset beserta bagian-bagiannya, dan layer rakitan yang memakai bagian itu. */
  async deleteAsset(id: string): Promise<void> {
    const asset = await this.db.get('assets', id);
    if (!asset) return;
    const partKeys = await this.db.getAllKeysFromIndex('parts', 'by-asset', id);
    const tx = this.db.transaction(['assets', 'parts', 'assemblies', 'projects'], 'readwrite');
    for (const key of partKeys) await tx.objectStore('parts').delete(key);
    await tx.objectStore('assets').delete(id);
    const remaining = new Set<string>(await tx.objectStore('parts').index('by-project').getAllKeys(asset.projectId));
    const asm = await tx.objectStore('assemblies').get(asset.projectId);
    if (asm) {
      const pruned = pruneAssembly(asm, remaining);
      if (pruned) await tx.objectStore('assemblies').put(pruned);
    }
    const project = await tx.objectStore('projects').get(asset.projectId);
    if (project) {
      project.updatedAt = Date.now();
      await tx.objectStore('projects').put(project);
    }
    await tx.done;
  }

  // ---- Bagian (parts) hasil slicing ----

  async listParts(projectId: string): Promise<Part[]> {
    const all = await this.db.getAllFromIndex('parts', 'by-project', projectId);
    return all.sort((a, b) => a.assetId.localeCompare(b.assetId) || a.order - b.order);
  }

  async listPartsByAsset(assetId: string): Promise<Part[]> {
    const all = await this.db.getAllFromIndex('parts', 'by-asset', assetId);
    return all.sort((a, b) => a.order - b.order);
  }

  async countPartsByAsset(assetId: string): Promise<number> {
    return this.db.countFromIndex('parts', 'by-asset', assetId);
  }

  /**
   * Mengganti seluruh bagian milik satu aset (hasil editing di Slicer).
   * Bagian yang hilang dari daftar akan memangkas layer rakitan yang memakainya.
   * Bagian dengan id yang sama dipertahankan sehingga layer tetap valid.
   */
  async replacePartsForAsset(assetId: string, parts: Part[]): Promise<void> {
    const asset = await this.db.get('assets', assetId);
    if (!asset) throw new Error('Aset tidak ditemukan.');
    if (parts.length > MAX_PARTS_PER_ASSET) {
      throw new Error(`Jumlah bagian melebihi batas ${MAX_PARTS_PER_ASSET}.`);
    }
    const seen = new Set<string>();
    const clean: Part[] = parts.map((p, i) => {
      if (seen.has(p.id)) throw new Error('Id bagian duplikat.');
      seen.add(p.id);
      if (![p.x, p.y, p.w, p.h].every(Number.isFinite) || p.w < 1 || p.h < 1) {
        throw new Error(`Ukuran bagian "${p.name}" tidak valid.`);
      }
      if (p.x < 0 || p.y < 0 || p.x + p.w > asset.width || p.y + p.h > asset.height) {
        throw new Error(`Bagian "${p.name}" berada di luar sprite sheet.`);
      }
      return {
        ...p,
        name: cleanName(p.name, 'Nama bagian'),
        category: p.category.trim().slice(0, 40) || 'custom',
        projectId: asset.projectId,
        assetId,
        order: i,
      };
    });

    const oldKeys = await this.db.getAllKeysFromIndex('parts', 'by-asset', assetId);
    const tx = this.db.transaction(['parts', 'assemblies', 'projects'], 'readwrite');
    const partsStore = tx.objectStore('parts');
    for (const key of oldKeys) await partsStore.delete(key);
    for (const p of clean) await partsStore.put(p);
    const valid = new Set<string>(await partsStore.index('by-project').getAllKeys(asset.projectId));
    const asm = await tx.objectStore('assemblies').get(asset.projectId);
    if (asm) {
      const pruned = pruneAssembly(asm, valid);
      if (pruned) await tx.objectStore('assemblies').put(pruned);
    }
    const project = await tx.objectStore('projects').get(asset.projectId);
    if (project) {
      project.updatedAt = Date.now();
      await tx.objectStore('projects').put(project);
    }
    await tx.done;
  }

  async updatePart(id: string, patch: { name?: string; category?: string }): Promise<Part> {
    const part = await this.db.get('parts', id);
    if (!part) throw new Error('Bagian tidak ditemukan.');
    if (patch.name !== undefined) part.name = cleanName(patch.name, 'Nama bagian');
    if (patch.category !== undefined) part.category = patch.category.trim().slice(0, 40) || 'custom';
    await this.db.put('parts', part);
    await this.touchProject(part.projectId);
    return part;
  }

  async deletePart(id: string): Promise<void> {
    const part = await this.db.get('parts', id);
    if (!part) return;
    const tx = this.db.transaction(['parts', 'assemblies'], 'readwrite');
    await tx.objectStore('parts').delete(id);
    const valid = new Set<string>(await tx.objectStore('parts').index('by-project').getAllKeys(part.projectId));
    const asm = await tx.objectStore('assemblies').get(part.projectId);
    if (asm) {
      const pruned = pruneAssembly(asm, valid);
      if (pruned) await tx.objectStore('assemblies').put(pruned);
    }
    await tx.done;
    await this.touchProject(part.projectId);
  }

  // ---- Rakitan karakter ----

  async getAssembly(projectId: string): Promise<Assembly | undefined> {
    return this.db.get('assemblies', projectId);
  }

  async saveAssembly(assembly: Assembly): Promise<void> {
    const project = await this.db.get('projects', assembly.projectId);
    if (!project) throw new Error('Proyek tidak ditemukan.');
    const validParts = new Set<string>(await this.db.getAllKeysFromIndex('parts', 'by-project', assembly.projectId));
    const layers = assembly.layers.filter((l) => validParts.has(l.partId));
    await this.db.put('assemblies', { ...assembly, layers, updatedAt: Date.now() });
    await this.touchProject(assembly.projectId);
  }

  // ---- Rig bone (Fase 3) ----

  async getRig(projectId: string): Promise<Rig | undefined> {
    return this.db.get('rigs', projectId);
  }

  /**
   * Menyimpan rig. Hierarki divalidasi (tanpa induk hilang atau siklus) dan ikatan ke layer yang
   * sudah tidak ada dibuang. Rig yang tidak valid ditolak dan tidak pernah disimpan.
   */
  async saveRig(rig: Rig): Promise<void> {
    const project = await this.db.get('projects', rig.projectId);
    if (!project) throw new Error('Proyek tidak ditemukan.');
    assertValidRig(rig.bones, rig.bindings);
    const assembly = await this.db.get('assemblies', rig.projectId);
    const layerIds = new Set<string>((assembly?.layers ?? []).map((l) => l.id));
    await this.db.put('rigs', {
      ...rig,
      bones: rig.bones.map((b) => ({ ...b })),
      bindings: pruneBindings(rig.bindings, layerIds).map((b) => ({ ...b })),
      updatedAt: Date.now(),
    });
    await this.touchProject(rig.projectId);
  }

  // ---- Meta (mis. proyek terakhir untuk pemulihan sesi) ----

  async getMeta<T>(key: string): Promise<T | undefined> {
    const record = await this.db.get('meta', key);
    return record?.value as T | undefined;
  }

  async setMeta(key: string, value: unknown): Promise<void> {
    await this.db.put('meta', { key, value });
  }

  async deleteMeta(key: string): Promise<void> {
    await this.db.delete('meta', key);
  }
}
