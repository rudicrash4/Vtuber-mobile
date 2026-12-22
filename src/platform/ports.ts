// Kontrak platform ("port"): kemampuan perangkat yang dibutuhkan Core Engine dan UI.
// Implementasi saat ini: Web APIs (src/platform/web/). Implementasi Android Native BELUM ada;
// kontrak ini hanya menetapkan batas agar kelak dapat diganti tanpa menyentuh core.
// Berkas ini tidak boleh mengimpor UI, DOM, maupun modul views.

// ---------- Penyimpanan ----------
/** Penyimpanan kunci-nilai kecil (pengaturan, kalibrasi, preset). Diimplementasikan oleh Store (IndexedDB). */
export interface MetaStore {
  getMeta<T>(key: string): Promise<T | undefined>;
  setMeta(key: string, value: unknown): Promise<void>;
  deleteMeta(key: string): Promise<void>;
}

// ---------- Kamera dan izin ----------
export type PermissionState = 'unknown' | 'prompt' | 'granted' | 'denied' | 'unsupported';

export interface TrackLike {
  stop(): void;
  getSettings?(): { deviceId?: string };
  addEventListener(type: 'ended', fn: () => void): void;
  removeEventListener(type: 'ended', fn: () => void): void;
}

/** Aliran video dari kamera. Di web berupa MediaStream; di Android kelak berupa handle kamera native. */
export interface StreamLike {
  getTracks(): TrackLike[];
  getVideoTracks(): TrackLike[];
}

export interface CameraDevice {
  deviceId: string;
  label: string;
}

export interface CameraOpenRequest {
  deviceId?: string | null;
  width: number;
  height: number;
  frameRate: number;
}

/**
 * Sumber kamera. `open` HARUS melempar CameraError (kode: denied, not-found, busy, ...) bukan galat mentah platform,
 * dan hanya dipanggil dari tindakan pengguna.
 */
export interface CameraSource {
  readonly supported: boolean;
  readonly secure: boolean;
  open(req: CameraOpenRequest): Promise<StreamLike>;
  listDevices(): Promise<CameraDevice[]>;
  /** membaca status izin TANPA memicu dialog */
  queryPermission(): Promise<PermissionState>;
}

/** Permukaan video tempat detektor membaca frame. Di web: HTMLVideoElement. */
export interface VideoSurface {
  muted: boolean;
  playsInline: boolean;
  srcObject: unknown;
  readonly readyState: number;
  readonly videoWidth: number;
  readonly videoHeight: number;
  play(): Promise<void>;
  pause(): void;
}

// ---------- Berkas ----------
export interface PickedFile {
  name: string;
  size: number;
  type: string;
  arrayBuffer(): Promise<ArrayBuffer>;
}

export interface FilePort {
  /** Dialog pilih berkas; harus dipanggil dari tindakan pengguna. */
  pickFiles(opts: { accept: string; multiple?: boolean }): Promise<PickedFile[]>;
  /** Menyimpan/mengunduh berkas hasil (ekspor). */
  saveFile(name: string, data: Uint8Array | Blob, mime: string): Promise<void>;
}

// ---------- Kapabilitas runtime ----------
export interface StorageEstimate {
  usage: number;
  quota: number;
}

export interface RuntimeCapabilities {
  readonly secureContext: boolean;
  readonly hasCamera: boolean;
  readonly hasWasm: boolean;
  online(): boolean;
  /** perkiraan pemakaian penyimpanan; null bila tidak didukung */
  storageEstimate(): Promise<StorageEstimate | null>;
  /** null = tidak didukung */
  storagePersisted(): Promise<boolean | null>;
  requestPersistentStorage(): Promise<boolean | null>;
}

// ---------- Mikrofon (hanya level suara; tidak ada perekaman) ----------
/** Aliran level suara. Di web: AnalyserNode di atas MediaStream mikrofon. Tidak menyimpan/merekam audio apa pun. */
export interface AudioLevelStream {
  /** level RMS sesaat 0..1 (amplitudo penuh = 1) */
  level(): number;
  /** dipanggil bila sumber berhenti dari luar (dicabut, izin dicabut) */
  onEnded(fn: () => void): void;
  /** melepas mikrofon sepenuhnya (menghentikan track, menutup konteks audio). Idempoten. */
  close(): void;
}

/** Sumber mikrofon. `open` HARUS melempar MicError (bukan galat mentah platform) dan hanya dipanggil dari tindakan pengguna. */
export interface AudioInputSource {
  readonly supported: boolean;
  readonly secure: boolean;
  open(): Promise<AudioLevelStream>;
  queryPermission(): Promise<PermissionState>;
}
