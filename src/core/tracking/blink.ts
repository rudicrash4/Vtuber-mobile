// Sistem kedip (Fase 6.3): dua mekanisme terpisah yang dikoordinasikan.
//
//  - Kedip otomatis : penjadwal acak (interval bervariasi, kadang kedip ganda), berjalan sendiri.
//  - Kedip tracking : mengikuti keterbukaan mata dari kamera, dengan histeresis (tutup di bawah `close`,
//                     buka lagi di atas `open`) sehingga tidak bergetar di sekitar ambang, dan hanya
//                     dipercaya selama wajah benar-benar terlacak (tidak ada kedip palsu saat wajah hilang).
//
// Keluaran akhir = min(tracking, otomatis) per mata, lalu dibatasi laju buka/tutup (Blink Speed) sehingga
// durasi kedip wajar pada kecepatan render berapa pun. Murni (tanpa DOM); waktu dan acak disuntikkan.

import { clamp } from './types';

export interface BlinkConfig {
  auto: boolean;
  tracking: boolean;
  /** pengali kecepatan 0.5..2 (1 = durasi kedip penuh `duration`) */
  speed: number;
  /** durasi satu kedip penuh pada speed 1 (detik) */
  duration: number;
  intervalMin: number;
  intervalMax: number;
  /** ambang histeresis keterbukaan mata (0..1) */
  close: number;
  open: number;
}

export interface BlinkInput {
  trackL: number;
  trackR: number;
  /** wajah terlacak dan frame segar; false = nilai tracking tidak dipercaya */
  live: boolean;
  /** pengguna menatap ke bawah (0..1): MediaPipe cenderung menaikkan skor kedip saat melirik ke bawah */
  gazeDown: number;
}

/** Waktu maksimum kondisi "tertutup" dari tracking dipertahankan sebelum dianggap salah baca (detik). */
export const MAX_TRACK_CLOSED_S = 3;

export class BlinkController {
  cfg: BlinkConfig;
  /** keterbukaan akhir 0..1 (1 = terbuka) */
  openL = 1;
  openR = 1;
  private nextAt: number;
  private autoT: number | null = null;
  private autoDouble = false;
  private latchedL = false;
  private latchedR = false;
  private closedFor = 0;
  private ignoreUntilOpen = false;
  private clock = 0;
  private lastTrackBlink = -Infinity;

  constructor(cfg: BlinkConfig, private readonly random: () => number = Math.random) {
    this.cfg = cfg;
    this.nextAt = this.delay();
  }

  setConfig(cfg: BlinkConfig): void {
    this.cfg = cfg;
    if (this.nextAt > this.clock + cfg.intervalMax) this.nextAt = this.clock + this.delay();
  }

  private delay(): number {
    const c = this.cfg;
    return c.intervalMin + this.random() * Math.max(c.intervalMax - c.intervalMin, 0);
  }

  /** Memulai satu kedip sekarang (tombol Pratinjau kedip); tidak bergantung pada pengaturan otomatis. */
  preview(): void {
    if (this.autoT === null) {
      this.autoT = 0;
      this.autoDouble = false;
    }
  }

  /** True bila masih ada gerakan kedip yang berlangsung (runtime harus tetap menggambar). */
  isBusy(): boolean {
    return this.autoT !== null || this.latchedL || this.latchedR || this.openL < 0.999 || this.openR < 0.999 || this.cfg.auto;
  }

  /** True bila kedip tracking sedang menahan mata tertutup. */
  get trackingClosed(): boolean {
    return this.latchedL || this.latchedR;
  }

  private latch(open: number, was: boolean, gazeDown: number): boolean {
    // melirik ke bawah menurunkan skor keterbukaan: ambang tutup diturunkan sedikit agar tidak salah tutup
    const close = this.cfg.close - 0.12 * clamp(gazeDown, 0, 1);
    if (was) return open < this.cfg.open; // tetap tertutup sampai melewati ambang buka
    return open < close;
  }

  update(dt: number, inp: BlinkInput): { L: number; R: number } {
    const c = this.cfg;
    this.clock += dt;
    const D = Math.max(c.duration / clamp(c.speed, 0.25, 4), 0.04);

    // ---- kedip tracking (histeresis) ----
    let tL = 1;
    let tR = 1;
    if (c.tracking && inp.live) {
      const wasClosed = this.latchedL || this.latchedR;
      if (this.ignoreUntilOpen) {
        // pengaman: setelah tertahan terlalu lama, abaikan sampai kedua mata terbaca terbuka sekali
        if (inp.trackL >= c.open && inp.trackR >= c.open) this.ignoreUntilOpen = false;
        this.latchedL = false;
        this.latchedR = false;
      } else {
        this.latchedL = this.latch(inp.trackL, this.latchedL, inp.gazeDown);
        this.latchedR = this.latch(inp.trackR, this.latchedR, inp.gazeDown);
      }
      if (this.ignoreUntilOpen) {
        tL = tR = 1; // pembacaan dianggap salah sampai terbaca terbuka
      } else {
        tL = this.latchedL ? Math.min(inp.trackL, c.close) : inp.trackL;
        tR = this.latchedR ? Math.min(inp.trackR, c.close) : inp.trackR;
      }
      if (this.latchedL || this.latchedR) {
        this.closedFor += dt;
        if (this.closedFor > MAX_TRACK_CLOSED_S) {
          this.ignoreUntilOpen = true;
          this.latchedL = false;
          this.latchedR = false;
          tL = tR = 1;
          this.closedFor = 0;
        }
      } else this.closedFor = 0;
      if (wasClosed && !this.latchedL && !this.latchedR) this.lastTrackBlink = this.clock;
    } else {
      // tracking mati atau wajah hilang: tidak ada kedip palsu; kunci dilepas
      this.latchedL = false;
      this.latchedR = false;
      this.closedFor = 0;
      this.ignoreUntilOpen = false;
    }
    const trackBusy = this.latchedL || this.latchedR;

    // ---- kedip otomatis ----
    let autoClosed = 0;
    if (this.autoT === null && c.auto) {
      if (trackBusy || this.clock - this.lastTrackBlink < 0.3) {
        // pengguna sedang/baru berkedip sendiri: tunda kedip otomatis agar tidak dobel
        this.nextAt = Math.max(this.nextAt, this.clock + this.delay());
      } else if (this.clock >= this.nextAt) {
        this.autoT = 0;
        this.autoDouble = this.random() < 0.12;
      }
    }
    if (this.autoT !== null) {
      this.autoT += dt;
      const half = D / 2;
      const u = this.autoT < half ? this.autoT / half : 1 - (this.autoT - half) / half;
      autoClosed = u * u * (3 - 2 * clamp(u, 0, 1));
      if (this.autoT >= D) {
        this.autoT = null;
        autoClosed = 0;
        this.nextAt = this.clock + (this.autoDouble ? 0.22 : this.delay());
        this.autoDouble = false;
      }
    }

    // ---- gabung dan batasi laju ----
    const goalL = Math.min(tL, 1 - autoClosed);
    const goalR = Math.min(tR, 1 - autoClosed);
    const closeRate = 1 / (0.45 * D);
    const openRate = 1 / (0.55 * D);
    this.openL = slew(this.openL, goalL, dt, closeRate, openRate);
    this.openR = slew(this.openR, goalR, dt, closeRate, openRate);
    return { L: this.openL, R: this.openR };
  }

  reset(): void {
    this.openL = this.openR = 1;
    this.autoT = null;
    this.latchedL = this.latchedR = false;
    this.closedFor = 0;
    this.ignoreUntilOpen = false;
    this.nextAt = this.clock + this.delay();
  }
}

function slew(cur: number, goal: number, dt: number, closeRate: number, openRate: number): number {
  if (goal < cur) return Math.max(goal, cur - closeRate * dt);
  return Math.min(goal, cur + openRate * dt);
}
