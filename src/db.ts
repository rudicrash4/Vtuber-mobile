import { openDB, type DBSchema, type IDBPDatabase } from 'idb';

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
}

export const DB_NAME = 'vtuber-studio';
export const DB_VERSION = 1;
export const MAX_NAME_LENGTH = 80;

function cleanName(raw: string, label: string): string {
  const name = raw.trim().replace(/\s+/g, ' ');
  if (!name) throw new Error(`${label} tidak boleh kosong.`);
  return name.slice(0, MAX_NAME_LENGTH);
}

export class Store {
  private constructor(private readonly db: IDBPDatabase<StudioSchema>) {}

  static async open(name: string = DB_NAME): Promise<Store> {
    const db = await openDB<StudioSchema>(name, DB_VERSION, {
      upgrade(database) {
        database.createObjectStore('projects', { keyPath: 'id' });
        const assets = database.createObjectStore('assets', { keyPath: 'id' });
        assets.createIndex('by-project', 'projectId');
        database.createObjectStore('meta', { keyPath: 'key' });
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
    const tx = this.db.transaction(['projects', 'assets'], 'readwrite');
    await tx.objectStore('projects').put(copy);
    for (const asset of assets) {
      await tx.objectStore('assets').put({
        ...asset,
        id: crypto.randomUUID(),
        projectId: copy.id,
        data: asset.data.slice(0),
      });
    }
    await tx.done;
    return copy;
  }

  async deleteProject(id: string): Promise<void> {
    const keys = await this.db.getAllKeysFromIndex('assets', 'by-project', id);
    const tx = this.db.transaction(['projects', 'assets'], 'readwrite');
    for (const key of keys) await tx.objectStore('assets').delete(key);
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

  async listAssets(projectId: string): Promise<SpriteAsset[]> {
    const all = await this.db.getAllFromIndex('assets', 'by-project', projectId);
    return all.sort((a, b) => b.createdAt - a.createdAt);
  }

  async countAssets(projectId: string): Promise<number> {
    return this.db.countFromIndex('assets', 'by-project', projectId);
  }

  async deleteAsset(id: string): Promise<void> {
    const asset = await this.db.get('assets', id);
    if (!asset) return;
    await this.db.delete('assets', id);
    await this.touchProject(asset.projectId);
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
