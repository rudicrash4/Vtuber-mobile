// Pemilihan dan pengepasan untuk editor rakitan (Fase 6). Fungsi murni tanpa DOM.

/**
 * Pemilihan bergilir untuk objek yang bertumpuk: `candidates` berurutan dari depan ke belakang.
 * Bila `current` ada di dalamnya, kembalikan yang berikutnya (lebih ke belakang, melingkar);
 * jika tidak, kembalikan yang paling depan. Urutan layer tidak pernah diubah.
 */
export function cycleNext(candidates: readonly string[], current: string | null): string | null {
  if (candidates.length === 0) return null;
  const i = current ? candidates.indexOf(current) : -1;
  if (i < 0) return candidates[0];
  return candidates[(i + 1) % candidates.length];
}

/** Membulatkan sudut (radian) ke kelipatan `stepDeg` derajat. */
export function snapAngle(rad: number, stepDeg: number): number {
  const step = (stepDeg * Math.PI) / 180;
  return Math.round(rad / step) * step;
}

/** Membulatkan nilai ke kelipatan `step`. */
export function snapValue(v: number, step: number): number {
  return step > 0 ? Math.round(v / step) * step : v;
}

export const SNAP = { angleDeg: 15, scale: 0.05, move: 4 } as const;
