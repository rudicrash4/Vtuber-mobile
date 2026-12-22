// Mic Manager (core): status, galat, dan siklus hidup mikrofon di atas AudioInputSource (port platform).
// Mikrofon TIDAK pernah dinyalakan otomatis: `start()` hanya dipanggil dari tombol. Hanya level suara yang dibaca;
// audio tidak direkam, disimpan, atau dikirim. `stop()` melepas sumber sepenuhnya.

import type { AudioInputSource, AudioLevelStream, PermissionState } from '../../platform/ports';

export type MicErrorCode = 'unsupported' | 'insecure' | 'denied' | 'not-found' | 'busy' | 'ended' | 'unknown';
export type MicStatus = 'mati' | 'meminta' | 'aktif' | 'galat';

export const MIC_MESSAGES: Record<MicErrorCode, string> = {
  unsupported: 'Browser ini tidak mendukung akses mikrofon. Gunakan Chrome atau browser Android terbaru.',
  insecure: 'Mikrofon hanya dapat dipakai pada koneksi aman (HTTPS). Buka situs lewat alamat https.',
  denied: 'Izin mikrofon ditolak. Buka pengaturan situs di browser, izinkan Mikrofon, lalu aktifkan lagi. Lip sync lain dan tracking tetap berjalan.',
  'not-found': 'Mikrofon tidak ditemukan. Pastikan perangkat memiliki mikrofon dan tidak sedang dicabut.',
  busy: 'Mikrofon sedang dipakai aplikasi lain atau tidak dapat dibuka. Tutup aplikasi lain yang memakai mikrofon, lalu coba lagi.',
  ended: 'Mikrofon berhenti (dicabut, izin dicabut, atau dihentikan sistem). Aktifkan lagi untuk mencoba.',
  unknown: 'Mikrofon gagal dibuka karena kesalahan yang tidak dikenal.',
};

export class MicError extends Error {
  constructor(
    readonly code: MicErrorCode,
    detail?: string,
  ) {
    super(MIC_MESSAGES[code] + (detail ? ` (${detail})` : ''));
    this.name = 'MicError';
  }
}

type Listener = () => void;

export class MicManager {
  status: MicStatus = 'mati';
  permission: PermissionState = 'unknown';
  error: MicError | null = null;
  private stream: AudioLevelStream | null = null;
  private listeners = new Set<Listener>();
  /** generasi permintaan: stop()/start() baru membatalkan permintaan yang masih menunggu */
  private gen = 0;

  constructor(private readonly source: AudioInputSource) {}

  get active(): boolean {
    return this.status === 'aktif';
  }
  get supported(): boolean {
    return this.source.supported;
  }

  onChange(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  private emit(): void {
    for (const fn of [...this.listeners]) fn();
  }

  /** Membaca izin TANPA memicu dialog. */
  async refreshPermission(): Promise<void> {
    try {
      this.permission = await this.source.queryPermission();
    } catch {
      this.permission = 'unknown';
    }
    this.emit();
  }

  async start(): Promise<boolean> {
    if (this.status === 'aktif' || this.status === 'meminta') return this.status === 'aktif';
    this.error = null;
    if (!this.source.supported) return this.fail(new MicError('unsupported'));
    if (!this.source.secure) return this.fail(new MicError('insecure'));
    const my = ++this.gen;
    this.status = 'meminta';
    this.emit();
    let stream: AudioLevelStream;
    try {
      stream = await this.source.open();
    } catch (e) {
      if (my !== this.gen) return false;
      return this.fail(e instanceof MicError ? e : new MicError('unknown', (e as Error)?.message));
    }
    if (my !== this.gen) {
      stream.close(); // dibatalkan (stop() dipanggil saat menunggu izin): lepaskan segera
      return false;
    }
    this.stream = stream;
    stream.onEnded(() => {
      if (this.stream === stream) {
        this.release();
        this.fail(new MicError('ended'));
      }
    });
    this.status = 'aktif';
    this.permission = 'granted';
    this.emit();
    return true;
  }

  private fail(err: MicError): false {
    this.release();
    this.error = err;
    this.status = 'galat';
    if (err.code === 'denied') this.permission = 'denied';
    this.emit();
    return false;
  }

  private release(): void {
    const s = this.stream;
    this.stream = null;
    try {
      s?.close();
    } catch {
      /* sumber sudah tertutup */
    }
  }

  /** Level RMS sesaat 0..1; 0 bila mati. */
  read(): number {
    if (!this.stream) return 0;
    try {
      const v = this.stream.level();
      return Number.isFinite(v) ? Math.min(Math.max(v, 0), 1) : 0;
    } catch {
      return 0;
    }
  }

  /** Mematikan dan melepas mikrofon. Idempoten; juga membatalkan permintaan izin yang tertunda. */
  stop(): void {
    this.gen++;
    this.release();
    if (this.status !== 'mati') {
      this.status = 'mati';
      this.error = null;
      this.emit();
    }
  }

  dispose(): void {
    this.stop();
    this.listeners.clear();
  }
}
