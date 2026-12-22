// Gerak pupil yang natural (core, murni): pegas teredam kritis dengan batas kecepatan (akselerasi dan deselerasi halus,
// tanpa overshoot) ditambah gerakan mikro kecil saat pandangan diam. Hanya mengubah NILAI pandangan -1..1 sebelum
// Face Rig; batas geometris mata tetap dijaga oleh mapFace (pupil tidak pernah keluar dari area mata).

import { clamp } from './types';

export interface PupilMotionConfig {
  /** 0.1..1: makin besar makin cepat menyusul sasaran */
  response: number;
  /** 0..1: besar gerakan mikro (0 = mati) */
  micro: number;
}

/** Kecepatan maksimum (satuan pandang per detik): menyeberang penuh -1..1 butuh >= 0,2 dtk, mirip saccade manusia yang dihaluskan. */
const MAX_SPEED = 10;
/** amplitudo gerakan mikro pada micro = 1 (fraksi ruang gerak) */
const MICRO_AMP = 0.07;

export class PupilMotion {
  x = 0;
  y = 0;
  private vx = 0;
  private vy = 0;
  private mx = 0;
  private my = 0;
  private nextMicro = 0;
  private clock = 0;
  private primed = false;

  constructor(private readonly random: () => number = Math.random) {}

  /** Satu langkah. (gx, gy) = sasaran pandang -1..1. Mengembalikan posisi pupil yang dihaluskan. */
  update(gx: number, gy: number, dt: number, cfg: PupilMotionConfig): { x: number; y: number } {
    const d = clamp(Number.isFinite(dt) ? dt : 0, 0, 0.1);
    const tx = clamp(Number.isFinite(gx) ? gx : 0, -1, 1);
    const ty = clamp(Number.isFinite(gy) ? gy : 0, -1, 1);
    if (!this.primed) {
      this.x = tx;
      this.y = ty;
      this.primed = true;
    }
    if (d === 0) return { x: this.x, y: this.y };

    // gerakan mikro: sasaran bergeser sedikit tiap 0,7-2,3 dtk, hanya saat pandangan hampir diam
    this.clock += d;
    const still = Math.abs(tx - this.x) < 0.05 && Math.abs(ty - this.y) < 0.05;
    if (cfg.micro > 0 && still && this.clock >= this.nextMicro) {
      this.mx = (this.random() * 2 - 1) * MICRO_AMP * cfg.micro;
      this.my = (this.random() * 2 - 1) * MICRO_AMP * cfg.micro * 0.6;
      this.nextMicro = this.clock + 0.7 + this.random() * 1.6;
    }
    if (cfg.micro <= 0) {
      this.mx = 0;
      this.my = 0;
    }
    const gxT = tx + this.mx;
    const gyT = ty + this.my;

    // SmoothDamp (pegas teredam kritis, stabil untuk dt berapa pun)
    const omega = 12 + 30 * clamp(cfg.response, 0.1, 1); // rad/s
    const k = omega * d;
    const exp = 1 / (1 + k + 0.48 * k * k + 0.235 * k * k * k);
    const step = (pos: number, vel: number, target: number): [number, number] => {
      const maxChange = MAX_SPEED / omega;
      const change = clamp(pos - target, -maxChange, maxChange);
      const tgt = pos - change;
      const temp = (vel + omega * change) * d;
      let v = (vel - omega * temp) * exp;
      let p = tgt + (change + temp) * exp;
      if (target - pos > 0 === p > target) {
        p = target; // tanpa overshoot
        v = (p - target) / d;
      }
      return [p, v];
    };
    [this.x, this.vx] = step(this.x, this.vx, gxT);
    [this.y, this.vy] = step(this.y, this.vy, gyT);
    this.x = clamp(this.x, -1, 1);
    this.y = clamp(this.y, -1, 1);
    return { x: this.x, y: this.y };
  }

  /** True selama pupil masih bergerak menuju sasaran (scheduler boleh tidur setelah tenang). */
  isMoving(gx: number, gy: number): boolean {
    return Math.abs(gx + this.mx - this.x) > 1e-3 || Math.abs(gy + this.my - this.y) > 1e-3 || Math.abs(this.vx) > 1e-3 || Math.abs(this.vy) > 1e-3;
  }

  reset(): void {
    this.x = this.y = this.vx = this.vy = this.mx = this.my = 0;
    this.primed = false;
    this.nextMicro = 0;
    this.clock = 0;
  }
}
