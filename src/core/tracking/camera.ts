// Camera Manager (core): status, galat, dan siklus hidup kamera di atas CameraSource (port platform).
// Kamera TIDAK pernah dinyalakan otomatis; `start()` hanya dipanggil dari tombol.
// Tidak ada akses DOM/navigator di sini: implementasi web ada di src/platform/web/camera.ts.

import type { CameraDevice, CameraOpenRequest, CameraSource, PermissionState, StreamLike } from '../../platform/ports';

export type CameraErrorCode = 'unsupported' | 'insecure' | 'denied' | 'not-found' | 'busy' | 'overconstrained' | 'ended' | 'unknown';
export type PermissionStatus = PermissionState;
export type CameraStatus = 'mati' | 'meminta' | 'aktif' | 'galat';

export const CAMERA_MESSAGES: Record<CameraErrorCode, string> = {
  unsupported: 'Browser ini tidak mendukung akses kamera (navigator.mediaDevices). Gunakan Chrome atau browser Android terbaru.',
  insecure: 'Kamera hanya dapat dipakai pada koneksi aman (HTTPS). Buka situs lewat alamat https.',
  denied: 'Izin kamera ditolak. Buka pengaturan situs di browser, izinkan Kamera, lalu tekan Mulai lagi.',
  'not-found': 'Kamera tidak ditemukan. Pastikan perangkat memiliki kamera dan tidak sedang dicabut.',
  busy: 'Kamera sedang dipakai aplikasi lain atau tidak dapat dibuka. Tutup aplikasi lain yang memakai kamera, lalu coba lagi.',
  overconstrained: 'Kamera tidak mendukung pengaturan resolusi yang diminta.',
  ended: 'Kamera berhenti (dicabut, izin dicabut, atau dihentikan sistem). Tekan Mulai untuk mencoba lagi.',
  unknown: 'Kamera gagal dibuka karena kesalahan yang tidak dikenal.',
};

export class CameraError extends Error {
  constructor(
    readonly code: CameraErrorCode,
    detail?: string,
  ) {
    super(CAMERA_MESSAGES[code] + (detail ? ` (${detail})` : ''));
    this.name = 'CameraError';
  }
}

export type CameraRequest = CameraOpenRequest;

type Listener = () => void;

const now = (): number => (typeof performance !== 'undefined' ? performance.now() : Date.now());

export class CameraManager {
  status: CameraStatus = 'mati';
  permission: PermissionStatus = 'unknown';
  devices: CameraDevice[] = [];
  deviceId: string | null = null;
  error: CameraError | null = null;
  stream: StreamLike | null = null;
  private listeners = new Set<Listener>();
  private source: CameraSource;
  /** generasi permintaan: stop()/start() baru membatalkan permintaan yang masih menunggu */
  private gen = 0;
  /** lama (ms) pemanggilan getUserMedia terakhir; mencakup waktu pengguna menjawab dialog izin bila izin belum diberikan */
  lastOpenMs = 0;
  /** lama (ms) permissions.query terakhir */
  lastPermissionQueryMs = 0;

  constructor(source: CameraSource) {
    this.source = source;
  }

  onChange(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  private emit(): void {
    for (const l of [...this.listeners]) l();
  }

  get supported(): boolean {
    return this.source.supported;
  }

  get active(): boolean {
    return this.status === 'aktif' && !!this.stream;
  }

  /** Membaca status izin tanpa memicu dialog izin. */
  async refreshPermission(): Promise<PermissionStatus> {
    const t0 = now();
    this.permission = this.supported ? await this.source.queryPermission().catch((): PermissionState => 'unknown') : 'unsupported';
    this.lastPermissionQueryMs = Math.round(now() - t0);
    this.emit();
    return this.permission;
  }

  async listDevices(): Promise<CameraDevice[]> {
    try {
      this.devices = await this.source.listDevices();
    } catch {
      this.devices = [];
    }
    this.emit();
    return this.devices;
  }

  /**
   * Membuka kamera. Harus dipanggil dari tindakan pengguna. Kamera depan (facingMode user) diutamakan
   * bila `deviceId` tidak diberikan.
   */
  async start(req: CameraRequest): Promise<StreamLike> {
    if (!this.supported) {
      this.fail(new CameraError(this.source.secure ? 'unsupported' : 'insecure'));
      throw this.error!;
    }
    this.stop(); // memastikan tidak ada stream lama; juga membatalkan permintaan lama yang masih menunggu
    const gen = ++this.gen;
    this.status = 'meminta';
    this.error = null;
    this.emit();
    const t0 = now();
    try {
      const stream = await this.source.open(req);
      this.lastOpenMs = Math.round(now() - t0);
      if (gen !== this.gen) {
        // dibatalkan (stop/start baru) saat menunggu: stream yang terlambat tidak boleh tertinggal menyala
        for (const t of stream.getTracks()) t.stop();
        throw new CameraError('ended', 'permintaan dibatalkan');
      }
      this.stream = stream;
      this.status = 'aktif';
      this.permission = 'granted';
      const track = stream.getVideoTracks()[0];
      this.deviceId = track?.getSettings?.().deviceId ?? req.deviceId ?? null;
      track?.addEventListener('ended', this.onEnded);
      void this.listDevices(); // di latar belakang: pratinjau tidak menunggu enumerasi perangkat
      this.emit();
      return stream;
    } catch (e) {
      const err = e instanceof CameraError ? e : new CameraError('unknown', (e as Error)?.message);
      if (gen !== this.gen) throw err; // dibatalkan: jangan ubah status (stop() sudah menanganinya)
      if (err.code === 'denied') this.permission = 'denied';
      this.fail(err);
      throw err;
    }
  }

  private onEnded = (): void => {
    if (this.status !== 'aktif') return;
    this.releaseStream();
    this.fail(new CameraError('ended'));
  };

  private fail(err: CameraError): void {
    this.error = err;
    this.status = 'galat';
    this.emit();
  }

  private releaseStream(): void {
    const s = this.stream;
    this.stream = null;
    if (!s) return;
    for (const t of s.getTracks()) {
      t.removeEventListener('ended', this.onEnded);
      t.stop();
    }
  }

  /** Menghentikan semua track (lampu kamera padam). Aman dipanggil berulang. */
  stop(): void {
    this.gen++;
    this.releaseStream();
    if (this.status === 'aktif' || this.status === 'meminta') this.status = 'mati';
    this.emit();
  }

  /** ID perangkat berikutnya dalam daftar kamera, atau null bila hanya satu kamera. */
  nextDeviceId(): string | null {
    if (this.devices.length < 2) return null;
    const i = this.devices.findIndex((d) => d.deviceId === this.deviceId);
    return this.devices[(i + 1) % this.devices.length].deviceId;
  }

  clearError(): void {
    this.error = null;
    if (this.status === 'galat') this.status = 'mati';
    this.emit();
  }
}
