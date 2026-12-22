// Penstabil kanal tracking (Fase 6.3). Murni, tanpa DOM; waktu disuntikkan lewat parameter.
//
// Urutan per kanal, setelah normalisasi dan sebelum/sesudah filter One Euro (lihat pipeline.ts):
//   1. zona mati terhadap netral  : derau kecil di sekitar pose netral dihapus sepenuhnya, sehingga avatar
//                                   benar-benar diam ketika pengguna diam (tanpa lompatan: nilai di luar zona
//                                   diskalakan ulang mulai dari 0).
//   2. pita tahan (hold)          : pergerakan di bawah pita diabaikan di posisi mana pun (bukan hanya netral);
//                                   jangkar mengikuti nilai hanya bila keluar dari pita (tanpa lompatan).
//   3. batas laju (slew)          : perubahan per detik dibatasi, sehingga salah deteksi satu frame atau
//                                   pulihnya wajah setelah hilang tidak membuat avatar melompat.

import { NEUTRAL, clamp, type Normalized } from './types';

export interface ChannelTuning {
  /** zona mati terhadap netral (satuan ternormalisasi) */
  dead: number;
  /** setengah lebar pita tahan */
  hold: number;
  /** laju perubahan maksimum (satuan/detik) */
  rate: number;
}

/** Nilai bawaan per kanal. Kanal yang tidak tercantum tidak distabilkan (mis. kedipan diatur BlinkController). */
export const TUNING: Partial<Record<keyof Normalized, ChannelTuning>> = {
  headX: { dead: 0.1, hold: 0.03, rate: 3 },
  headY: { dead: 0.1, hold: 0.03, rate: 3 },
  yaw: { dead: 0.06, hold: 0.02, rate: 4 },
  pitch: { dead: 0.1, hold: 0.03, rate: 3 },
  roll: { dead: 0.05, hold: 0.015, rate: 4 },
  gazeX: { dead: 0.12, hold: 0.04, rate: 8 },
  gazeY: { dead: 0.14, hold: 0.05, rate: 8 },
  mouthOpen: { dead: 0.04, hold: 0.015, rate: 12 },
  smile: { dead: 0.05, hold: 0.02, rate: 6 },
  brow: { dead: 0.1, hold: 0.03, rate: 4 },
  browTilt: { dead: 0.14, hold: 0.04, rate: 4 },
  eyeSquint: { dead: 0.1, hold: 0.03, rate: 5 },
  bodyX: { dead: 0.08, hold: 0.03, rate: 2.5 },
  bodyY: { dead: 0.08, hold: 0.03, rate: 2.5 },
  shoulderRoll: { dead: 0.06, hold: 0.02, rate: 3 },
  lean: { dead: 0.06, hold: 0.02, rate: 3 },
  hipRoll: { dead: 0.06, hold: 0.02, rate: 3 },
  torsoTurn: { dead: 0.1, hold: 0.03, rate: 3 },
};

/** Pengali zona mati/pita dari pengaturan `stability` 0..1 (0 = mati, 0,5 = bawaan, 1 = dua kali bawaan). */
export function bandScale(stability: number): number {
  return clamp(stability, 0, 1) * 2;
}

/** Zona mati lunak: nol di dalam zona, lalu diskalakan ulang sehingga nilai maksimum tetap tercapai. */
export function deadZone(d: number, dead: number, max = 1): number {
  const a = Math.abs(d);
  if (a <= dead) return 0;
  return Math.sign(d) * ((a - dead) / Math.max(max - dead, 1e-6)) * max;
}

export class ChannelStabilizer {
  private anchor = new Map<keyof Normalized, number>();
  private lastT = new Map<keyof Normalized, number>();

  /** Tahap 1-2 (sebelum filter): zona mati dan pita tahan. */
  gate(key: keyof Normalized, v: number, scale: number): number {
    const t = TUNING[key];
    if (!t || scale <= 0) return v;
    const neutral = NEUTRAL[key];
    const x = neutral + deadZone(v - neutral, t.dead * scale);
    const hold = t.hold * scale;
    let a = this.anchor.get(key);
    if (a === undefined) a = x;
    else if (x - a > hold) a = x - hold;
    else if (x - a < -hold) a = x + hold;
    this.anchor.set(key, a);
    return a;
  }

  /** Tahap 3 (sesudah filter): membatasi laju perubahan terhadap keluaran sebelumnya. `boost` < 1 memperlambat. */
  slew(key: keyof Normalized, prev: number, target: number, tSec: number, boost = 1): number {
    const t = TUNING[key];
    const last = this.lastT.get(key);
    this.lastT.set(key, tSec);
    if (!t) return target;
    // tanpa riwayat (awal/pulih setelah hilang) dipakai langkah nominal 1/30 dtk: tetap dibatasi, tidak melompat
    const dt = last === undefined ? 1 / 30 : clamp(tSec - last, 0, 0.5);
    const lim = t.rate * boost * dt;
    return prev + clamp(target - prev, -lim, lim);
  }

  /** Melupakan keadaan kanal (dipakai saat wajah hilang/pulih agar tidak ada jangkar atau waktu usang). */
  reset(key?: keyof Normalized): void {
    if (key) {
      this.anchor.delete(key);
      this.lastT.delete(key);
    } else {
      this.anchor.clear();
      this.lastT.clear();
    }
  }
}
