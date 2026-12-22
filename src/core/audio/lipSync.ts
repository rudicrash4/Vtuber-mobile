// Lip sync mikrofon sederhana (core, murni): level suara -> bukaan mulut 0..1.
// Hanya mengikuti INTENSITAS suara. Tidak ada pengenalan ucapan/fonem, tidak ada AI atau API eksternal,
// dan tidak ada audio yang disimpan: masukan hanyalah satu angka level per frame.

import { clamp } from '../tracking/types';

export interface LipSyncSettings {
  /** pengali level (0.3..3). Lebih tinggi = mulut terbuka dengan suara lebih pelan */
  sensitivity: number;
  /** ambang derau 0..0.6 pada level terkuat-skala: di bawah ambang mulut tetap tertutup */
  threshold: number;
  /** respons 0..1: 0 = cepat/tajam, 1 = halus/lambat */
  response: number;
}

export const LIPSYNC_KEY = 'lipsync.settings';

export function defaultLipSync(): LipSyncSettings {
  return { sensitivity: 1, threshold: 0.18, response: 0.5 };
}

const num = (v: unknown, lo: number, hi: number, d: number): number => (typeof v === 'number' && Number.isFinite(v) ? clamp(v, lo, hi) : d);

export function sanitizeLipSync(raw: unknown): LipSyncSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const d = defaultLipSync();
  return { sensitivity: num(r.sensitivity, 0.3, 3, d.sensitivity), threshold: num(r.threshold, 0, 0.6, d.threshold), response: num(r.response, 0, 1, d.response) };
}

/** RMS (0..1) -> skala 0..1 pada -60..0 dBFS. Suara bicara normal berada sekitar 0.4-0.8. */
export function rmsToScale(rms: number): number {
  if (!(rms > 1e-5)) return 0;
  return clamp((20 * Math.log10(rms) + 60) / 60, 0, 1);
}

/** Waktu tahan (detik) sebelum gerbang menutup, agar jeda antarsuku kata tidak membuat mulut berkedip. */
const HOLD_S = 0.12;
/** gerbang menutup saat level turun di bawah ambang × faktor ini (histeresis) */
const CLOSE_RATIO = 0.7;

export class LipSyncProcessor {
  settings: LipSyncSettings = defaultLipSync();
  /** level terskala (0..1, sebelum gerbang) untuk indikator */
  level = 0;
  /** bukaan mulut terhaluskan 0..1 */
  open = 0;
  private gate = false;
  private hold = 0;

  setSettings(s: LipSyncSettings): void {
    this.settings = s;
  }

  update(rms: number, dt: number): number {
    const S = this.settings;
    const d = clamp(Number.isFinite(dt) ? dt : 0, 0, 0.1);
    this.level = clamp(rmsToScale(rms) * S.sensitivity, 0, 1);
    const closeAt = S.threshold * CLOSE_RATIO;
    if (this.level >= S.threshold) {
      this.gate = true;
      this.hold = HOLD_S;
    } else if (this.level >= closeAt && this.gate) {
      this.hold = HOLD_S; // di zona histeresis: tetap terbuka
    } else if (this.gate) {
      this.hold -= d;
      if (this.hold <= 0) this.gate = false;
    }
    const target = this.gate ? clamp((this.level - closeAt) / Math.max(1 - closeAt, 0.05), 0, 1) : 0;
    // penghalusan berbasis waktu (tidak bergantung FPS): naik cepat, turun lebih lambat
    const tau = target > this.open ? 0.02 + 0.08 * S.response : 0.06 + 0.22 * S.response;
    this.open += (target - this.open) * (1 - Math.exp(-d / tau));
    if (this.open < 0.004 && target === 0) this.open = 0;
    return this.open;
  }

  /** True selama mulut masih bergerak (scheduler boleh tidur setelah diam). */
  isMoving(): boolean {
    return this.open > 0 || this.gate;
  }

  reset(): void {
    this.level = 0;
    this.open = 0;
    this.gate = false;
    this.hold = 0;
  }
}

export interface MicTestResult {
  samples: number;
  peak: number;
  average: number;
  noiseFloor: number;
  verdict: 'hening' | 'pelan' | 'baik' | 'keras';
  /** ambang derau yang disarankan (di atas lantai derau) */
  suggestedThreshold: number;
  message: string;
}

/** Tes mikrofon: mengumpulkan level beberapa detik lalu menilai apakah suara terdeteksi dan menyarankan ambang. */
export class MicTester {
  private levels: number[] = [];
  add(rms: number): void {
    if (this.levels.length < 2000) this.levels.push(rmsToScale(rms));
  }
  get count(): number {
    return this.levels.length;
  }
  result(): MicTestResult {
    const n = this.levels.length;
    if (n === 0) return { samples: 0, peak: 0, average: 0, noiseFloor: 0, verdict: 'hening', suggestedThreshold: defaultLipSync().threshold, message: 'Belum ada data level.' };
    const sorted = [...this.levels].sort((a, b) => a - b);
    const peak = sorted[n - 1];
    const average = sorted.reduce((a, b) => a + b, 0) / n;
    const noiseFloor = sorted[Math.floor(n * 0.2)];
    const verdict: MicTestResult['verdict'] = peak < 0.12 ? 'hening' : peak < 0.35 ? 'pelan' : peak > 0.95 ? 'keras' : 'baik';
    const suggestedThreshold = clamp(Math.round((noiseFloor + 0.1) * 100) / 100, 0.05, 0.5);
    const message =
      verdict === 'hening'
        ? 'Hampir tidak ada suara terdeteksi. Bicaralah selama tes, periksa mikrofon, atau naikkan sensitivitas.'
        : verdict === 'pelan'
          ? 'Suara terdeteksi tetapi pelan. Naikkan sensitivitas atau dekatkan mikrofon.'
          : verdict === 'keras'
            ? 'Suara sangat keras (hampir mentok). Turunkan sensitivitas agar bukaan mulut tidak selalu penuh.'
            : 'Suara terdeteksi dengan baik.';
    return { samples: n, peak, average, noiseFloor, verdict, suggestedThreshold, message };
  }
}
