// Penghalus One Euro (Casiez dkk. 2012): halus saat diam, responsif saat bergerak cepat.

function alpha(cutoff: number, dt: number): number {
  const tau = 1 / (2 * Math.PI * cutoff);
  return 1 / (1 + tau / dt);
}

export interface OneEuroParams {
  /** Hz; makin kecil makin halus (lebih lambat) */
  minCutoff: number;
  /** makin besar makin responsif terhadap gerakan cepat */
  beta: number;
  dCutoff?: number;
}

export class OneEuro {
  private x: number | null = null;
  private dx = 0;
  private t: number | null = null;

  constructor(public params: OneEuroParams) {}

  get value(): number | null {
    return this.x;
  }

  /** Menimpa keadaan (dipakai saat nilai diturunkan ke netral agar filter tidak melompat). */
  set(value: number, t?: number): void {
    this.x = value;
    this.dx = 0;
    if (t !== undefined) this.t = t;
  }

  reset(): void {
    this.x = null;
    this.dx = 0;
    this.t = null;
  }

  /** @param t waktu dalam detik */
  filter(v: number, t: number): number {
    if (this.x === null || this.t === null) {
      this.x = v;
      this.t = t;
      this.dx = 0;
      return v;
    }
    const dt = Math.max(t - this.t, 1e-3);
    this.t = t;
    const dRaw = (v - this.x) / dt;
    const ad = alpha(this.params.dCutoff ?? 1, dt);
    this.dx = this.dx + ad * (dRaw - this.dx);
    const cutoff = this.params.minCutoff + this.params.beta * Math.abs(this.dx);
    const a = alpha(cutoff, dt);
    this.x = this.x + a * (v - this.x);
    return this.x;
  }
}

/**
 * Parameter dari slider smoothing 0..1 (0 = langsung, 1 = sangat halus).
 * Catatan Fase 6.3: pada perangkat lambat inferensi hanya 5-12 Hz. Dengan cutoff dasar lama (~2 Hz) dan
 * interval 0,1 dtk, koefisien filter ~0,56 sehingga derau nyaris tidak dihaluskan. Cutoff dasar kini lebih
 * rendah dan `beta` lebih kecil (sinyal sudah ternormalisasi -1..1) agar derau kecil tertahan sementara
 * gerakan nyata tetap mengikuti.
 */
export function paramsForSmoothing(s: number, speed = 1): OneEuroParams {
  const k = Math.min(1, Math.max(0, s));
  return {
    minCutoff: 6 * Math.pow(0.04, k) * speed,
    beta: 0.25 * (1 - k) + 0.01,
    dCutoff: 1,
  };
}
