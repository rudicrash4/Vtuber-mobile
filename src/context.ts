import type { Store } from './db';

export interface AppContext {
  store: Store;
  getCurrentProjectId(): string | null;
  /** Menyimpan proyek aktif ke IndexedDB agar pulih saat aplikasi dibuka lagi. */
  setCurrentProjectId(id: string | null): Promise<void>;
  /** Mendaftarkan pembersihan yang dijalankan saat berpindah halaman. */
  onLeave(fn: () => void): void;
  navigate(path: string): void;
}

export type View = (ctx: AppContext) => HTMLElement | Promise<HTMLElement>;

export interface Route {
  path: string;
  label: string;
  icon: string;
  view: View;
}
