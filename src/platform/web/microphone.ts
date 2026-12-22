// Implementasi web dari AudioInputSource (getUserMedia + AnalyserNode). Satu-satunya tempat yang mengetahui
// MediaDevices/AudioContext untuk mikrofon. Hanya MENGUKUR level: node analyser tidak disambung ke keluaran
// audio, tidak ada MediaRecorder, dan tidak ada buffer audio yang disimpan di luar frame yang sedang dibaca.
import { MicError } from '../../core/audio/mic';
import type { AudioInputSource, AudioLevelStream, PermissionState } from '../ports';

export interface MicEnv {
  mediaDevices: Pick<MediaDevices, 'getUserMedia'> | undefined;
  permissions?: { query(d: { name: PermissionName }): Promise<{ state: string }> };
  isSecureContext: boolean;
  createContext(): AudioContext | null;
}

export function browserMicEnv(): MicEnv {
  return {
    mediaDevices: typeof navigator !== 'undefined' ? navigator.mediaDevices : undefined,
    permissions: typeof navigator !== 'undefined' ? (navigator.permissions as unknown as MicEnv['permissions']) : undefined,
    isSecureContext: typeof window !== 'undefined' ? window.isSecureContext : true,
    createContext: () => {
      const C = (typeof window !== 'undefined' ? (window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext) : undefined) as typeof AudioContext | undefined;
      return C ? new C() : null;
    },
  };
}

export function mapMicError(e: unknown): MicError {
  if (e instanceof MicError) return e;
  const name = (e as { name?: string } | null)?.name ?? '';
  const msg = (e as { message?: string } | null)?.message;
  if (name === 'NotAllowedError' || name === 'SecurityError' || name === 'PermissionDeniedError') return new MicError('denied');
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError' || name === 'OverconstrainedError') return new MicError('not-found');
  if (name === 'NotReadableError' || name === 'TrackStartError' || name === 'AbortError') return new MicError('busy');
  return new MicError('unknown', msg);
}

export class WebMicSource implements AudioInputSource {
  constructor(private readonly env: MicEnv = browserMicEnv()) {}

  get supported(): boolean {
    return !!this.env.mediaDevices?.getUserMedia;
  }
  get secure(): boolean {
    return this.env.isSecureContext;
  }

  async queryPermission(): Promise<PermissionState> {
    if (!this.supported) return 'unsupported';
    try {
      const r = await this.env.permissions?.query({ name: 'microphone' as PermissionName });
      return r ? ((r.state === 'granted' || r.state === 'denied' || r.state === 'prompt' ? r.state : 'unknown') as PermissionState) : 'unknown';
    } catch {
      return 'unknown'; // beberapa browser tidak mendukung query 'microphone'
    }
  }

  async open(): Promise<AudioLevelStream> {
    const md = this.env.mediaDevices!;
    let media: MediaStream;
    try {
      media = await md.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: false }, video: false });
    } catch (e) {
      const err = mapMicError(e);
      if (err.code === 'unknown') {
        try {
          media = await md.getUserMedia({ audio: true, video: false });
        } catch (e2) {
          throw mapMicError(e2);
        }
      } else throw err;
    }
    const ctx = this.env.createContext();
    if (!ctx) {
      media.getTracks().forEach((t) => t.stop());
      throw new MicError('unsupported');
    }
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    const source = ctx.createMediaStreamSource(media);
    source.connect(analyser); // TIDAK disambung ke ctx.destination: tidak ada suara keluar, tidak ada rekaman
    void ctx.resume?.();
    const buf = new Float32Array(analyser.fftSize);
    let closed = false;
    const endedFns: Array<() => void> = [];
    const track = media.getAudioTracks()[0];
    const fireEnded = () => {
      if (!closed) for (const f of endedFns) f();
    };
    track?.addEventListener('ended', fireEnded);
    return {
      level() {
        if (closed) return 0;
        analyser.getFloatTimeDomainData(buf);
        let sum = 0;
        for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
        return Math.sqrt(sum / buf.length);
      },
      onEnded(fn) {
        endedFns.push(fn);
      },
      close() {
        if (closed) return;
        closed = true;
        track?.removeEventListener('ended', fireEnded);
        try {
          source.disconnect();
        } catch {
          /* sudah terputus */
        }
        media.getTracks().forEach((t) => t.stop());
        void ctx.close?.().catch(() => {});
      },
    };
  }
}
