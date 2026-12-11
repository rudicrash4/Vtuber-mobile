// Bentuk mulut (5 bentuk) dan estimasi ekspresi dasar dari blendshape wajah.
//
// Batasan yang jujur: ini estimasi dari skor blendshape MediaPipe, bukan pengenalan emosi.
// "Merona" tidak dapat dideteksi dari landmark, jadi hanya dapat dipilih manual.
// Tidak ada pengenalan fonem atau lip-sync suara.

import type { Expression, MouthShape } from './types';
import { clamp } from './types';

export function classifyMouth(open: number, smile: number, prev: MouthShape = 'tutup'): MouthShape {
  // histeresis ±0.03 di sekitar ambang agar tidak berkedip antar bentuk
  const h = 0.03;
  const th = (shape: MouthShape, base: number) => base + (prev === shape ? -h : h);
  if (smile > th('senyum', 0.5) && open < 0.4) return 'senyum';
  if (open >= th('lebar', 0.6)) return 'lebar';
  if (open >= th('sedang', 0.3)) return 'sedang';
  if (open >= th('kecil', 0.12)) return 'kecil';
  return 'tutup';
}

export interface ExpressionScores {
  senang: number;
  sedih: number;
  terkejut: number;
  marah: number;
}

const b = (m: Record<string, number>, k: string): number => (typeof m[k] === 'number' && Number.isFinite(m[k]) ? m[k] : 0);
const avg2 = (m: Record<string, number>, l: string, r: string): number => (b(m, l) + b(m, r)) / 2;

export function expressionScores(m: Record<string, number>): ExpressionScores {
  const smile = avg2(m, 'mouthSmileLeft', 'mouthSmileRight');
  const frown = avg2(m, 'mouthFrownLeft', 'mouthFrownRight');
  const browDown = avg2(m, 'browDownLeft', 'browDownRight');
  const browUp = (avg2(m, 'browOuterUpLeft', 'browOuterUpRight') + b(m, 'browInnerUp')) / 2;
  const wide = avg2(m, 'eyeWideLeft', 'eyeWideRight');
  const jaw = b(m, 'jawOpen');
  const sneer = avg2(m, 'noseSneerLeft', 'noseSneerRight');
  const press = avg2(m, 'mouthPressLeft', 'mouthPressRight');
  const cheek = avg2(m, 'cheekSquintLeft', 'cheekSquintRight');
  return {
    senang: clamp(smile * 1.3 + cheek * 0.3 - frown * 0.5, 0, 1),
    sedih: clamp(frown * 1.2 + b(m, 'browInnerUp') * 0.4 - smile, 0, 1),
    terkejut: jaw > 0.2 && browUp > 0.3 ? clamp(0.5 * browUp + 0.4 * jaw + 0.4 * wide, 0, 1) : 0,
    marah: clamp(browDown * 1.0 + sneer * 0.3 + press * 0.3 - smile * 0.5, 0, 1),
  };
}

export type ExpressionMode = 'auto' | Expression;

export interface ExpressionOptions {
  /** ambang masuk (0..1); makin besar makin sulit berubah ekspresi */
  enter: number;
  /** ambang keluar (histeresis) */
  exit: number;
  /** lama kandidat harus bertahan sebelum ekspresi berganti (ms) */
  holdMs: number;
  /** koefisien EMA skor (0..1; kecil = lebih halus) */
  alpha: number;
}

export const DEFAULT_EXPRESSION_OPTIONS: ExpressionOptions = { enter: 0.5, exit: 0.32, holdMs: 350, alpha: 0.35 };

export class ExpressionTracker {
  private scores: ExpressionScores = { senang: 0, sedih: 0, terkejut: 0, marah: 0 };
  private current: Expression = 'netral';
  private candidate: Expression = 'netral';
  private candidateSince = 0;
  mode: ExpressionMode = 'auto';

  constructor(public options: ExpressionOptions = DEFAULT_EXPRESSION_OPTIONS) {}

  /** Kunci manual memiliki prioritas atas deteksi otomatis. */
  get locked(): boolean {
    return this.mode !== 'auto';
  }

  get value(): Expression {
    return this.mode === 'auto' ? this.current : this.mode;
  }

  get smoothed(): ExpressionScores {
    return this.scores;
  }

  setMode(m: ExpressionMode): void {
    this.mode = m;
    if (m === 'auto') {
      this.candidate = this.current;
      this.candidateSince = 0;
    }
  }

  /** `blendshapes` null = wajah hilang: ekspresi otomatis kembali ke netral perlahan. */
  update(blendshapes: Record<string, number> | null, tMs: number): Expression {
    const raw = blendshapes ? expressionScores(blendshapes) : { senang: 0, sedih: 0, terkejut: 0, marah: 0 };
    const a = this.options.alpha;
    for (const k of Object.keys(this.scores) as (keyof ExpressionScores)[]) this.scores[k] += a * (raw[k] - this.scores[k]);
    if (this.mode !== 'auto') return this.mode; // kunci manual: deteksi otomatis diabaikan

    let best: Expression = 'netral';
    let bestScore = this.options.enter;
    for (const k of Object.keys(this.scores) as (keyof ExpressionScores)[]) {
      if (this.scores[k] > bestScore) {
        bestScore = this.scores[k];
        best = k;
      }
    }
    // histeresis: ekspresi aktif bertahan selama skornya di atas ambang keluar
    if (this.current !== 'netral' && this.current !== 'merona' && this.scores[this.current as keyof ExpressionScores] > this.options.exit && best === 'netral') {
      best = this.current;
    }
    if (best !== this.candidate) {
      this.candidate = best;
      this.candidateSince = tMs;
    }
    if (this.candidate !== this.current && tMs - this.candidateSince >= this.options.holdMs) {
      this.current = this.candidate;
    }
    return this.current;
  }

  reset(): void {
    this.scores = { senang: 0, sedih: 0, terkejut: 0, marah: 0 };
    this.current = 'netral';
    this.candidate = 'netral';
    this.candidateSince = 0;
  }
}
