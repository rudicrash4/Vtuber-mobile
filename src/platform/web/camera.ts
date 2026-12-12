// Implementasi web dari CameraSource (getUserMedia). Satu-satunya tempat yang mengetahui MediaDevices/DOMException.
import { CameraError } from '../../core/tracking/camera';
import type { CameraDevice, CameraOpenRequest, CameraSource, PermissionState, StreamLike } from '../ports';

export interface CameraEnv {
  mediaDevices: Pick<MediaDevices, 'getUserMedia' | 'enumerateDevices'> | undefined;
  permissions?: { query(d: { name: PermissionName }): Promise<{ state: string; onchange: unknown }> };
  isSecureContext: boolean;
}

export function browserCameraEnv(): CameraEnv {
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

export class WebCameraSource implements CameraSource {
  constructor(private readonly env: CameraEnv = browserCameraEnv()) {}

  get supported(): boolean {
    return !!this.env.mediaDevices?.getUserMedia;
  }
  get secure(): boolean {
    return this.env.isSecureContext;
  }

  async open(req: CameraOpenRequest): Promise<StreamLike> {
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
        if (code !== 'overconstrained' && code !== 'not-found') throw mapCameraError(e);
      }
    }
    throw mapCameraError(last);
  }

  async listDevices(): Promise<CameraDevice[]> {
    const all = (await this.env.mediaDevices?.enumerateDevices()) ?? [];
    return all.filter((d) => d.kind === 'videoinput').map((d) => ({ deviceId: d.deviceId, label: d.label }));
  }

  async queryPermission(): Promise<PermissionState> {
    if (!this.supported) return 'unsupported';
    if (!this.env.permissions) return 'unknown';
    try {
      const s = await this.env.permissions.query({ name: 'camera' as PermissionName });
      return s.state === 'granted' || s.state === 'denied' || s.state === 'prompt' ? s.state : 'unknown';
    } catch {
      return 'unknown'; // beberapa browser tidak mendukung query kamera
    }
  }
}
