// Saran penempatan otomatis. Hanya titik awal: semua transform dapat dikoreksi pengguna
// (SPECIFICATION: penempatan otomatis bukan hasil final).

export interface PlaceInput {
  id: string;
  category: string;
  w: number;
  h: number;
}

export interface PlaceResult {
  partId: string;
  /** posisi pusat bagian di dunia (pivot default = pusat) */
  x: number;
  y: number;
}

const FACE_DETAIL = new Set(['eyes', 'pupils', 'eyebrows']);
const CENTERED_ON_HEAD = new Set(['hair_back', 'hair_front', 'hair_side', 'accessory', 'custom']);
const BODY_CHAIN = ['neck', 'chest', 'abdomen', 'waist'] as const;

/**
 * Menyusun bagian di sekitar kepala: detail wajah di atas kepala, rambut berpusat di kepala,
 * dan badan ditumpuk ke bawah (leher, dada, perut, pinggang) dengan sedikit tumpang tindih.
 * Kepala berada di (0,0). Tanpa bagian kepala, ukuran kepala diasumsikan 400x400.
 */
export function suggestPlacement(parts: PlaceInput[]): PlaceResult[] {
  const results: PlaceResult[] = [];
  const head = parts.find((p) => p.category === 'head');
  const hw = head?.w ?? 400;
  const hh = head?.h ?? 400;

  if (head) results.push({ partId: head.id, x: 0, y: 0 });

  // Detail wajah: jika ada beberapa (mis. mata kiri/kanan) sebar horizontal.
  const yFor: Record<string, number> = { eyes: -0.05 * hh, pupils: -0.05 * hh, eyebrows: -0.22 * hh };
  for (const cat of FACE_DETAIL) {
    const group = parts.filter((p) => p.category === cat);
    group.forEach((p, i) => {
      const spread = group.length > 1 ? (i - (group.length - 1) / 2) * 0.32 * hw : 0;
      results.push({ partId: p.id, x: spread, y: yFor[cat] });
    });
  }

  for (const p of parts.filter((q) => q.category === 'mouth')) {
    results.push({ partId: p.id, x: 0, y: 0.25 * hh });
  }

  for (const p of parts) {
    if (CENTERED_ON_HEAD.has(p.category)) results.push({ partId: p.id, x: 0, y: 0 });
  }

  // Rantai badan ke bawah dari dagu.
  let bottom = hh / 2 - 0.08 * hh;
  for (const cat of BODY_CHAIN) {
    for (const p of parts.filter((q) => q.category === cat)) {
      const cy = bottom + p.h / 2;
      results.push({ partId: p.id, x: 0, y: cy });
      bottom = cy + p.h / 2 - 0.04 * p.h;
    }
  }

  // Kategori tak dikenal diperlakukan seperti kustom agar tidak hilang dari hasil.
  const placed = new Set(results.map((r) => r.partId));
  for (const p of parts) {
    if (!placed.has(p.id)) results.push({ partId: p.id, x: 0, y: 0 });
  }
  return results;
}
