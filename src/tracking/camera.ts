// Camera Manager: izin kamera hanya setelah tindakan pengguna, pilihan kamera, dan pembersihan yang pasti.
// Kamera TIDAK pernah dinyalakan otomatis; `start()` hanya dipanggil dari tombol.

export type CameraErrorCode = 'unsupported' | 'insecure' | 'denied' | 'not-found' | 'busy' | 'overconstrained' | 'ended' | 'unknown';
export type PermissionStatus = 'unknown' | 'prompt' | 'granted' | 'denied' | 'unsupported';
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

export interface CameraRequest {
  deviceId?: string | null;
  width: number;
  height: number;
  frameRate: number;
}

export interface CameraEnv {
  mediaDevices: Pick<MediaDevices, 'getUserMedia' | 'enumerateDevices'> | undefined;
  permissions?: { query(d: { name: PermissionName }): Promise<{ state: string; onchange: unknown }> };
  isSecureContext: boolean;
}

function defaultEnv(): CameraEnv {
  return {
    mediaDevices: typeof navigator !== 'undefined' ? navigator.mediaDevices : undefined,
    permissions: typeof navigator !== 'undefined' ? (navigator.permissions as unknown as CameraEnv['permissions']) : undefined,
    isSecureContext: typeof window !== 'undefined' ? window.isSecureContext : true,
  };
}

export function mapCameraError(e: unknown): CameraError {
  if (e instanceof CameraError) return e;
  const name = (e as { name?: string } | null)?.name ?? '';
  const msg = (e as { message?: string } | null)?.message;
  if (name === 'NotAllowedError' || name === 'SecurityError' || name === 'PermissionDeniedError') return new CameraError('denied');
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') return new CameraError('not-found');
  if (name === 'NotReadableError' || name === 'TrackStartError' || name === 'AbortError') return new CameraError('busy');
  if (name === 'OverconstrainedError' || name === 'ConstraintNotSatisfiedError') return new CameraError('overconstrained');
  return new CameraError('unknown', msg);
}

type Listener = () => void;

export class CameraManager {
  status: CameraStatus = 'mati';
  permission: PermissionStatus = 'unknown';
  devices: MediaDeviceInfo[] = [];
  deviceId: string | null = null;
  error: CameraError | null = null;
  stream: MediaStream | null = null;
  private listeners = new Set<Listener>();
  private env: CameraEnv;
  private starting = false;

  constructor(env?: CameraEnv) {
    this.env = env ?? defaultEnv();
  }

  onChange(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  private emit(): void {
    for (const l of [...this.listeners]) l();
  }

  get supported(): boolean {
    return !!this.env.mediaDevices?.getUserMedia;
  }

  get active(): boolean {
    return this.status === 'aktif' && !!this.stream;
  }

  /** Membaca status izin tanpa memicu dialog izin. */
  async refreshPermission(): Promise<PermissionStatus> {
    if (!this.supported) {
      this.permission = 'unsupported';
    } else if (this.env.permissions) {
      try {
        const s = await this.env.permissions.query({ name: 'camera' as PermissionName });
        this.permission = s.state === 'granted' || s.state === 'denied' || s.state === 'prompt' ? s.state : 'unknown';
      } catch {
        this.permission = 'unknown'; // beberapa browser tidak mendukung query kamera
      }
    }
    this.emit();
    return this.permission;
  }

  async listDevices(): Promise<MediaDeviceInfo[]> {
    try {
      const all = (await this.env.mediaDevices?.enumerateDevices()) ?? [];
      this.devices = all.filter((d) => d.kind === 'videoinput');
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
  async start(req: CameraRequest): Promise<MediaStream> {
    if (this.starting) throw new CameraError('busy', 'permintaan sebelumnya masih berjalan');
    if (!this.supported) {
      this.fail(new CameraError(this.env.isSecureContext ? 'unsupported' : 'insecure'));
      throw this.error!;
    }
    this.stop(); // memastikan tidak ada stream lama yang tertinggal
    this.starting = true;
    this.status = 'meminta';
    this.error = null;
    this.emit();
    try {
      const stream = await this.open(req);
      this.stream = stream;
      this.status = 'aktif';
      this.permission = 'granted';
      const track = stream.getVideoTracks()[0];
      this.deviceId = track?.getSettings?.().deviceId ?? req.deviceId ?? null;
      track?.addEventListener('ended', this.onEnded);
      await this.listDevices(); // label perangkat baru tersedia setelah izin
      this.emit();
      return stream;
    } catch (e) {
      const err = mapCameraError(e);
      if (err.code === 'denied') this.permission = 'denied';
      this.fail(err);
      throw err;
    } finally {
      this.starting = false;
    }
  }

  private async open(req: CameraRequest): Promise<MediaStream> {
    const md = this.env.mediaDevices!;
    const base = { width: { ideal: req.width }, height: { ideal: req.height }, frameRate: { ideal: req.frameRate, max: Math.max(req.frameRate, 30) } };
    const tries: MediaStreamConstraints[] = [];
    if (req.deviceId) tries.push({ audio: false, video: { ...base, deviceId: { exact: req.deviceId } } });
    tries.push({ audio: false, video: { ...base, facingMode: 'user' } });
    tries.push({ audio: false, video: true });
    let last: unknown;
    for (const c of tries) {
      try {
        return await md.getUserMedia(c);
      } catch (e) {
        last = e;
        const code = mapCameraError(e).code;
        // hanya kegagalan konfigurasi yang layak dicoba ulang dengan batasan lebih longgar
        if (code !== 'overconstrained' && code !== 'not-found') throw e;
      }
    }
    throw last;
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
