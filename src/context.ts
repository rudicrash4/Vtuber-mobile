import type { Store } from './storage/db';
import type { IconName } from './icons';

export interface AppContext {
  store: Store;
  getCurrentProjectId(): string | null;
  /** Menyimpan proyek aktif ke IndexedDB agar pulih saat aplikasi dibuka lagi. */
  setCurrentProjectId(id: string | null): Promise<void>;
  /** Mendaftarkan pembersihan yang dijalankan saat berpindah halaman. */
  onLeave(fn: () => void): void;
  navigate(path: string): void;
  /** Menggambar ulang halaman saat ini (mis. setelah mengganti model aktif). */
  reload(): void;
  /** Parameter query dari hash, mis. #/slicer?aset=ID */
  query: URLSearchParams;
}

export type View = (ctx: AppContext) => HTMLElement | Promise<HTMLElement>;

export interface Route {
  path: string;
  label: string;
  icon: IconName;
  view: View;
  /** false = tidak muncul di navigasi bawah (halaman yang dibuka dari halaman lain) */
  nav?: boolean;
  /** path item navigasi yang disorot saat halaman ini aktif */
  parent?: string;
}
