import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { Assembly, Part } from '../core/model';
import { assertValidRig, pruneBindings, type Rig } from '../core/rig';
import type { ImportBatchItem } from '../core/psd/pipeline';
import { cloneAssembly, cloneRig, cleanModelName, copyName, nextModelName, activeAfterDelete, canDeleteModel, canCreateModel, MAX_MODELS_PER_PROJECT, type Model } from '../core/models';
import { MAX_NAME_LENGTH, MAX_PARTS_PER_ASSET, pruneAssembly, type Project, type SpriteAsset } from '../core/project';
import type { MetaStore } from '../platform/ports';
import type { ModelSource, ParsedModel } from '../core/vtmodel/format';

// Tipe dan aturan proyek ada di core/project.ts; diekspor ulang agar impor lama tetap berlaku.
export * from '../core/project';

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
  // v4 (Fase 6): multi-model. Store lama (assemblies/rigs per proyek) dipertahankan sebagai cadangan.
  models: { key: string; value: Model; indexes: { 'by-project': string } };
  model_assemblies: { key: string; value: ModelAssembly };
  model_rigs: { key: string; value: ModelRig };
}

type ModelAssembly = Assembly & { modelId: string };
type ModelRig = Rig & { modelId: string };

const activeKey = (projectId: string) => `model.active.${projectId}`;

export const DB_NAME = 'vtuber-studio';
export const DB_VERSION = 4;

function cleanName(raw: string, label: string): string {
  const name = raw.trim().replace(/\s+/g, ' ');
  if (!name) throw new Error(`${label} tidak boleh kosong.`);
  return name.slice(0, MAX_NAME_LENGTH);
}


type PruneTx = {
  objectStore(name: 'models'): { index(n: 'by-project'): { getAllKeys(k: string): Promise<string[]> } };
  objectStore(name: 'model_assemblies'): { get(k: string): Promise<ModelAssembly | undefined>; put(v: ModelAssembly): Promise<unknown> };
  objectStore(name: 'model_rigs'): { get(k: string): Promise<ModelRig | undefined>; put(v: ModelRig): Promise<unknown> };
};

/** Membuang layer (dan ikatan bone) yang merujuk bagian yang sudah hilang, di SEMUA model proyek. */
async function pruneModels(tx: unknown, projectId: string, validParts: Set<string>): Promise<void> {
  const t = tx as PruneTx;
  const ids = await t.objectStore('models').index('by-project').getAllKeys(projectId);
  for (const id of ids) {
    const asm = await t.objectStore('model_assemblies').get(id);
    if (!asm) continue;
    const pruned = pruneAssembly(asm, validParts);
    if (!pruned) continue;
    await t.objectStore('model_assemblies').put({ ...pruned, modelId: id });
    const rig = await t.objectStore('model_rigs').get(id);
    if (rig) {
      const layerIds = new Set(pruned.layers.map((l) => l.id));
      await t.objectStore('model_rigs').put({ ...rig, bindings: pruneBindings(rig.bindings, layerIds) });
    }
  }
}

export class Store implements MetaStore {
  private constructor(private readonly db: IDBPDatabase<StudioSchema>) {}

  /**
   * `hooks.blocked`: pembaruan skema tertahan koneksi lama di tab lain; `hooks.blocking`: tab ini menahan pembaruan di tab lain
   * (koneksi ditutup agar tab baru tidak macet). Tidak ada data yang dihapus oleh kedua jalur ini.
   */
  static async open(
    name: string = DB_NAME,
    hooks: { blocked?: () => void; blocking?: () => void; terminated?: () => void } = {},
  ): Promise<Store> {
    let dbRef: IDBPDatabase<StudioSchema> | undefined;
    const db = await openDB<StudioSchema>(name, DB_VERSION, {
      blocked: () => hooks.blocked?.(),
      blocking: () => {
        hooks.blocking?.();
        try {
          dbRef?.close();
        } catch {
          /* sudah tertutup */
        }
      },
      terminated: () => hooks.terminated?.(),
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
        if (oldVersion < 4) {
          const models = database.createObjectStore('models', { keyPath: 'id' });
          models.createIndex('by-project', 'projectId');
          database.createObjectStore('model_assemblies', { keyPath: 'modelId' });
          database.createObjectStore('model_rigs', { keyPath: 'modelId' });
        }
      },
    });
    dbRef = db;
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
    await this.ensureModels(id);
    const models = await this.db.getAllFromIndex('models', 'by-project', id);
    const activeId = await this.getMeta<string>(activeKey(id));

    const assetMap = new Map<string, string>();
    for (const a of assets) assetMap.set(a.id, crypto.randomUUID());
    const partMap = new Map<string, string>();
    for (const p of parts) partMap.set(p.id, crypto.randomUUID());

    const tx = this.db.transaction(['projects', 'assets', 'parts', 'models', 'model_assemblies', 'model_rigs'], 'readwrite');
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
    const modelMap = new Map<string, string>();
    for (const m of models) {
      const newId = crypto.randomUUID();
      modelMap.set(m.id, newId);
      await tx.objectStore('models').put({ ...m, id: newId, projectId: copy.id, createdAt: now, updatedAt: now });
      const asm = await tx.objectStore('model_assemblies').get(m.id);
      if (asm) {
        const c = cloneAssembly(asm);
        await tx.objectStore('model_assemblies').put({
          ...c,
          modelId: newId,
          projectId: copy.id,
          layers: c.layers.filter((l) => partMap.has(l.partId)).map((l) => ({ ...l, partId: partMap.get(l.partId)! })),
          updatedAt: now,
        });
      }
      const rig = await tx.objectStore('model_rigs').get(m.id);
      // id layer dan bone tidak berubah (unik per model), jadi ikatan tetap valid pada salinan.
      if (rig) await tx.objectStore('model_rigs').put({ ...cloneRig(rig), modelId: newId, projectId: copy.id, updatedAt: now });
    }
    await tx.done;
    if (activeId && modelMap.has(activeId)) await this.setMeta(activeKey(copy.id), modelMap.get(activeId));
    return copy;
  }

  async deleteProject(id: string): Promise<void> {
    const assetKeys = await this.db.getAllKeysFromIndex('assets', 'by-project', id);
    const partKeys = await this.db.getAllKeysFromIndex('parts', 'by-project', id);
    const modelKeys = await this.db.getAllKeysFromIndex('models', 'by-project', id);
    const tx = this.db.transaction(['projects', 'assets', 'parts', 'assemblies', 'rigs', 'models', 'model_assemblies', 'model_rigs'], 'readwrite');
    for (const key of modelKeys) {
      await tx.objectStore('models').delete(key);
      await tx.objectStore('model_assemblies').delete(key);
      await tx.objectStore('model_rigs').delete(key);
    }
    for (const key of assetKeys) await tx.objectStore('assets').delete(key);
    for (const key of partKeys) await tx.objectStore('parts').delete(key);
    await tx.objectStore('assemblies').delete(id);
    await tx.objectStore('rigs').delete(id);
    await tx.objectStore('projects').delete(id);
    await tx.done;
    await this.deleteMeta(activeKey(id));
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

  /**
   * Menyimpan beberapa sprite sheet beserta bagiannya dalam SATU transaksi (impor PSD).
   * Gagal di mana pun -> tidak ada aset/bagian yang tersimpan. Tidak menyentuh model, rakitan, atau rig.
   */
  async addAssetsWithParts(projectId: string, items: ImportBatchItem[]): Promise<SpriteAsset[]> {
    const project = await this.db.get('projects', projectId);
    if (!project) throw new Error('Proyek tidak ditemukan.');
    if (items.length === 0) throw new Error('Tidak ada aset untuk disimpan.');
    const now = Date.now();
    const assets: SpriteAsset[] = [];
    const parts: Part[] = [];
    const seen = new Set<string>();
    for (const item of items) {
      const asset: SpriteAsset = {
        ...item.asset,
        name: cleanName(item.asset.name, 'Nama aset'),
        id: crypto.randomUUID(),
        projectId,
        createdAt: now,
      };
      if (item.parts.length > MAX_PARTS_PER_ASSET) throw new Error(`Jumlah bagian melebihi batas ${MAX_PARTS_PER_ASSET}.`);
      item.parts.forEach((p, i) => {
        if (seen.has(p.id)) throw new Error('Id bagian duplikat.');
        seen.add(p.id);
        if (![p.x, p.y, p.w, p.h].every(Number.isFinite) || p.w < 1 || p.h < 1) throw new Error(`Ukuran bagian "${p.name}" tidak valid.`);
        if (p.x < 0 || p.y < 0 || p.x + p.w > asset.width || p.y + p.h > asset.height) {
          throw new Error(`Bagian "${p.name}" berada di luar sprite sheet.`);
        }
        parts.push({
          ...p,
          name: cleanName(p.name, 'Nama bagian'),
          category: p.category.trim().slice(0, 40) || 'custom',
          projectId,
          assetId: asset.id,
          order: i,
          createdAt: now,
        });
      });
      assets.push(asset);
    }
    const tx = this.db.transaction(['assets', 'parts', 'projects'], 'readwrite');
    // Penolakan tx.done saat abort ditangani di sini agar tidak menjadi unhandled rejection.
    const done = tx.done.catch(() => undefined);
    try {
      for (const a of assets) await tx.objectStore('assets').put(a);
      for (const p of parts) await tx.objectStore('parts').put(p);
      project.updatedAt = now;
      await tx.objectStore('projects').put(project);
      await tx.done;
    } catch (err) {
      try {
        tx.abort();
      } catch {
        /* transaksi sudah selesai/dibatalkan */
      }
      await done;
      throw err;
    }
    return assets;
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
    const tx = this.db.transaction(['assets', 'parts', 'models', 'model_assemblies', 'model_rigs', 'projects'], 'readwrite');
    for (const key of partKeys) await tx.objectStore('parts').delete(key);
    await tx.objectStore('assets').delete(id);
    const remaining = new Set<string>(await tx.objectStore('parts').index('by-project').getAllKeys(asset.projectId));
    await pruneModels(tx, asset.projectId, remaining);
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
    const tx = this.db.transaction(['parts', 'models', 'model_assemblies', 'model_rigs', 'projects'], 'readwrite');
    const partsStore = tx.objectStore('parts');
    for (const key of oldKeys) await partsStore.delete(key);
    for (const p of clean) await partsStore.put(p);
    const valid = new Set<string>(await partsStore.index('by-project').getAllKeys(asset.projectId));
    await pruneModels(tx, asset.projectId, valid);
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
    const tx = this.db.transaction(['parts', 'models', 'model_assemblies', 'model_rigs'], 'readwrite');
    await tx.objectStore('parts').delete(id);
    const valid = new Set<string>(await tx.objectStore('parts').index('by-project').getAllKeys(part.projectId));
    await pruneModels(tx, part.projectId, valid);
    await tx.done;
    await this.touchProject(part.projectId);
  }

  // ---- Model (Fase 6) ----

  /**
   * Memastikan proyek punya minimal satu model. Proyek lama (sebelum Fase 6) hanya punya satu rakitan dan
   * satu rig di store lama; keduanya DISALIN ke "Model 1" (store lama tidak diubah/dihapus sebagai cadangan).
   * Dilakukan dalam satu transaksi sehingga pemanggilan bersamaan tidak membuat model ganda.
   */
  async ensureModels(projectId: string): Promise<Model[]> {
    const project = await this.db.get('projects', projectId);
    if (!project) throw new Error('Proyek tidak ditemukan.');
    const tx = this.db.transaction(['models', 'model_assemblies', 'model_rigs', 'assemblies', 'rigs', 'parts'], 'readwrite');
    let models = await tx.objectStore('models').index('by-project').getAll(projectId);
    if (models.length === 0) {
      const now = Date.now();
      const model: Model = { id: crypto.randomUUID(), projectId, name: 'Model 1', createdAt: now, updatedAt: now };
      await tx.objectStore('models').put(model);
      const legacyAsm = await tx.objectStore('assemblies').get(projectId);
      const validParts = new Set<string>(await tx.objectStore('parts').index('by-project').getAllKeys(projectId));
      if (legacyAsm) await tx.objectStore('model_assemblies').put({ ...cloneAssembly(legacyAsm, validParts), modelId: model.id });
      const legacyRig = await tx.objectStore('rigs').get(projectId);
      if (legacyRig) await tx.objectStore('model_rigs').put({ ...cloneRig(legacyRig), modelId: model.id });
      models = [model];
    }
    await tx.done;
    return models.sort((a, b) => a.createdAt - b.createdAt || a.name.localeCompare(b.name));
  }

  async listModels(projectId: string): Promise<Model[]> {
    return this.ensureModels(projectId);
  }

  async getModel(modelId: string): Promise<Model | undefined> {
    return this.db.get('models', modelId);
  }

  /** Model aktif proyek; bila tidak valid, jatuh ke model pertama. */
  async getActiveModel(projectId: string): Promise<Model> {
    const models = await this.ensureModels(projectId);
    const id = await this.getMeta<string>(activeKey(projectId));
    return models.find((m) => m.id === id) ?? models[0];
  }

  async setActiveModel(projectId: string, modelId: string): Promise<Model> {
    const models = await this.ensureModels(projectId);
    const m = models.find((x) => x.id === modelId);
    if (!m) throw new Error('Model tidak ditemukan.');
    await this.setMeta(activeKey(projectId), m.id);
    return m;
  }

  /** Membuat model kosong baru dan menjadikannya aktif. */
  async createModel(projectId: string, rawName?: string): Promise<Model> {
    const models = await this.ensureModels(projectId);
    if (!canCreateModel(models)) throw new Error('Jumlah model sudah mencapai batas.');
    const now = Date.now();
    const model: Model = {
      id: crypto.randomUUID(),
      projectId,
      name: rawName?.trim() ? cleanModelName(rawName) : nextModelName(models.map((m) => m.name)),
      createdAt: now,
      updatedAt: now,
    };
    await this.db.put('models', model);
    await this.setMeta(activeKey(projectId), model.id);
    await this.touchProject(projectId);
    return model;
  }

  async renameModel(modelId: string, rawName: string): Promise<Model> {
    const m = await this.db.get('models', modelId);
    if (!m) throw new Error('Model tidak ditemukan.');
    m.name = cleanModelName(rawName);
    m.updatedAt = Date.now();
    await this.db.put('models', m);
    await this.touchProject(m.projectId);
    return m;
  }

  /** Menggandakan model (rakitan + rig). Bagian/aset tidak disalin: salinan memakai sumber yang sama. */
  async duplicateModel(modelId: string): Promise<Model> {
    const src = await this.db.get('models', modelId);
    if (!src) throw new Error('Model tidak ditemukan.');
    const models = await this.ensureModels(src.projectId);
    if (!canCreateModel(models)) throw new Error('Jumlah model sudah mencapai batas.');
    const now = Date.now();
    const copy: Model = {
      id: crypto.randomUUID(),
      projectId: src.projectId,
      name: copyName(src.name, models.map((m) => m.name)),
      createdAt: now,
      updatedAt: now,
    };
    const tx = this.db.transaction(['models', 'model_assemblies', 'model_rigs'], 'readwrite');
    await tx.objectStore('models').put(copy);
    const asm = await tx.objectStore('model_assemblies').get(modelId);
    if (asm) await tx.objectStore('model_assemblies').put({ ...cloneAssembly(asm), modelId: copy.id, updatedAt: now });
    const rig = await tx.objectStore('model_rigs').get(modelId);
    if (rig) await tx.objectStore('model_rigs').put({ ...cloneRig(rig), modelId: copy.id, updatedAt: now });
    await tx.done;
    await this.setMeta(activeKey(src.projectId), copy.id);
    await this.touchProject(src.projectId);
    return copy;
  }

  /** Menghapus satu model (bukan yang terakhir). Model lain dan sprite sheet tidak tersentuh. */
  async deleteModel(modelId: string): Promise<Model> {
    const m = await this.db.get('models', modelId);
    if (!m) throw new Error('Model tidak ditemukan.');
    const models = await this.ensureModels(m.projectId);
    if (!canDeleteModel(models)) throw new Error('Proyek harus memiliki minimal satu model.');
    const active = await this.getMeta<string>(activeKey(m.projectId));
    const tx = this.db.transaction(['models', 'model_assemblies', 'model_rigs'], 'readwrite');
    await tx.objectStore('models').delete(modelId);
    await tx.objectStore('model_assemblies').delete(modelId);
    await tx.objectStore('model_rigs').delete(modelId);
    await tx.done;
    const next = activeAfterDelete(models, modelId, active ?? null);
    if (next) await this.setMeta(activeKey(m.projectId), next);
    await this.touchProject(m.projectId);
    return (await this.db.get('models', next!))!;
  }

  // ---- Paket model (.vtmodel, Fase 6.3) ----

  /**
   * Mengumpulkan semua data satu model untuk diekspor: rakitan, rig, serta sprite sheet dan bagian yang
   * dipakai (seluruh bagian dari sprite sheet itu, agar pustaka tetap bisa dipakai setelah impor).
   * Hanya membaca; tidak mengubah apa pun.
   */
  async collectModel(modelId: string): Promise<ModelSource> {
    const model = await this.db.get('models', modelId);
    if (!model) throw new Error('Model tidak ditemukan.');
    const asm = await this.db.get('model_assemblies', modelId);
    const rig = await this.db.get('model_rigs', modelId);
    const allParts = await this.listParts(model.projectId);
    const used = new Set((asm?.layers ?? []).map((l) => l.partId));
    const assetIds = new Set(allParts.filter((p) => used.has(p.id)).map((p) => p.assetId));
    const assets: ModelSource['assets'] = [];
    for (const id of assetIds) {
      const a = await this.db.get('assets', id);
      if (a) assets.push({ asset: a, data: new Uint8Array(a.data) });
    }
    const have = new Set(assets.map((a) => a.asset.id));
    return {
      name: model.name,
      assets,
      parts: allParts.filter((p) => have.has(p.assetId)),
      assembly: { layers: (asm?.layers ?? []).map((l) => ({ ...l })), groups: (asm?.groups ?? []).map((g) => ({ ...g })) },
      rig: rig ? { template: rig.template, bones: rig.bones.map((b) => ({ ...b })), bindings: rig.bindings.map((b) => ({ ...b })) } : null,
    };
  }

  /**
   * Memasukkan model hasil impor sebagai model BARU di proyek (model dan data lama tidak pernah diubah atau
   * dihapus). Seluruh penulisan terjadi dalam satu transaksi: gagal di mana pun = tidak ada yang tersimpan.
   * Id sprite sheet dan bagian dibuat baru (tidak bentrok dengan pustaka yang ada); id layer dan bone
   * dipertahankan karena hanya perlu unik di dalam satu model.
   */
  async importModel(projectId: string, parsed: ParsedModel): Promise<Model> {
    const project = await this.db.get('projects', projectId);
    if (!project) throw new Error('Proyek tidak ditemukan.');
    const existing = await this.ensureModels(projectId);
    if (!canCreateModel(existing)) throw new Error(`Jumlah model sudah mencapai batas ${MAX_MODELS_PER_PROJECT}. Hapus satu model lalu coba lagi.`);
    assertValidRig(parsed.rig.bones, parsed.rig.bindings);
    const now = Date.now();
    const assetMap = new Map<string, string>();
    const assets: SpriteAsset[] = parsed.assets.map((a) => {
      const id = crypto.randomUUID();
      assetMap.set(a.id, id);
      const data = a.data.buffer.slice(a.data.byteOffset, a.data.byteOffset + a.data.byteLength) as ArrayBuffer;
      return {
        id,
        projectId,
        name: cleanName(a.name, 'Nama aset'),
        mime: a.mime,
        size: a.data.length,
        width: a.width,
        height: a.height,
        createdAt: now,
        data,
        ...(a.origin ? { origin: a.origin } : {}),
      };
    });
    const partMap = new Map<string, string>();
    const parts: Part[] = parsed.parts.map((p, i) => {
      const id = crypto.randomUUID();
      partMap.set(p.id, id);
      return { ...p, id, projectId, assetId: assetMap.get(p.assetId) as string, order: i, createdAt: now };
    });
    const layers = parsed.layers.map((l) => ({ ...l, partId: partMap.get(l.partId) as string }));
    const names = existing.map((m) => m.name);
    const base = cleanModelName(parsed.name);
    const model: Model = { id: crypto.randomUUID(), projectId, name: names.includes(base) ? copyName(base, names) : base, createdAt: now, updatedAt: now };
    const tx = this.db.transaction(['assets', 'parts', 'models', 'model_assemblies', 'model_rigs', 'projects'], 'readwrite');
    const done = tx.done.catch(() => undefined);
    try {
      for (const a of assets) await tx.objectStore('assets').put(a);
      for (const p of parts) await tx.objectStore('parts').put(p);
      await tx.objectStore('models').put(model);
      await tx.objectStore('model_assemblies').put({ projectId, modelId: model.id, layers, groups: parsed.groups.map((g) => ({ ...g })), updatedAt: now });
      await tx.objectStore('model_rigs').put({
        projectId,
        modelId: model.id,
        template: parsed.rig.template,
        bones: parsed.rig.bones.map((b) => ({ ...b })),
        bindings: parsed.rig.bindings.map((b) => ({ ...b })),
        updatedAt: now,
      });
      project.updatedAt = now;
      await tx.objectStore('projects').put(project);
      await tx.done;
    } catch (err) {
      try {
        tx.abort();
      } catch {
        /* transaksi sudah selesai/dibatalkan */
      }
      await done;
      throw err;
    }
    await this.setMeta(activeKey(projectId), model.id);
    return model;
  }

  // ---- Rakitan karakter (per model) ----

  async getAssembly(modelId: string): Promise<Assembly | undefined> {
    return this.db.get('model_assemblies', modelId);
  }

  async saveAssembly(modelId: string, assembly: Assembly): Promise<void> {
    const model = await this.db.get('models', modelId);
    if (!model) throw new Error('Model tidak ditemukan.');
    const validParts = new Set<string>(await this.db.getAllKeysFromIndex('parts', 'by-project', model.projectId));
    const layers = assembly.layers.filter((l) => validParts.has(l.partId));
    const now = Date.now();
    await this.db.put('model_assemblies', { ...assembly, projectId: model.projectId, modelId, layers, updatedAt: now });
    model.updatedAt = now;
    await this.db.put('models', model);
    await this.touchProject(model.projectId);
  }

  // ---- Rig bone (per model) ----

  async getRig(modelId: string): Promise<Rig | undefined> {
    return this.db.get('model_rigs', modelId);
  }

  /**
   * Menyimpan rig. Hierarki divalidasi (tanpa induk hilang atau siklus) dan ikatan ke layer yang
   * sudah tidak ada dibuang. Rig yang tidak valid ditolak dan tidak pernah disimpan.
   */
  async saveRig(modelId: string, rig: Rig): Promise<void> {
    const model = await this.db.get('models', modelId);
    if (!model) throw new Error('Model tidak ditemukan.');
    assertValidRig(rig.bones, rig.bindings);
    const assembly = await this.db.get('model_assemblies', modelId);
    const layerIds = new Set<string>((assembly?.layers ?? []).map((l) => l.id));
    await this.db.put('model_rigs', {
      ...rig,
      projectId: model.projectId,
      modelId,
      bones: rig.bones.map((b) => ({ ...b })),
      bindings: pruneBindings(rig.bindings, layerIds).map((b) => ({ ...b })),
      updatedAt: Date.now(),
    });
    await this.touchProject(model.projectId);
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
