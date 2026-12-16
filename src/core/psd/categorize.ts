// Pemetaan kategori dari nama layer dan path grup. Aturan deterministik berbasis teks;
// TIDAK memakai AI atau analisis piksel. Semua saran dapat diubah pengguna.

export type CategoryId =
  | 'head' | 'eyes' | 'pupils' | 'eyebrows' | 'mouth' | 'hair_front' | 'hair_back' | 'hair_side'
  | 'neck' | 'chest' | 'abdomen' | 'waist' | 'accessory' | 'custom';

export type Side = 'left' | 'right' | null;

export interface Suggestion {
  category: CategoryId;
  side: Side;
  /** true untuk background/sketsa/panduan: disarankan TIDAK diimpor (bukan dihapus) */
  ignore: boolean;
  /** true bila ada aturan yang cocok */
  matched: boolean;
}

/** huruf kecil, tanpa aksen, pemisah (spasi _ - . /) menjadi satu spasi */
export function normalizeName(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/([a-z])([A-Z])/g, '$1 $2') // camelCase: eyeLeft -> eye Left
    .toLowerCase()
    .replace(/[_\-./\\|()[\]{}]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokens(norm: string): string[] {
  return norm.split(' ').filter(Boolean);
}

/** Sisi dari token terpisah: l/r/left/right/kiri/kanan. Sisi mengikuti nama, bukan posisi piksel. */
export function detectSide(norm: string): Side {
  const t = tokens(norm);
  const L = t.some((x) => x === 'l' || x === 'left' || x === 'kiri' || x === 'lft');
  const R = t.some((x) => x === 'r' || x === 'right' || x === 'kanan' || x === 'rgt');
  if (L && !R) return 'left';
  if (R && !L) return 'right';
  return null; // tidak ada, atau ambigu (keduanya)
}

const IGNORE = ['background', 'bg', 'sketch', 'sketsa', 'reference', 'referensi', 'ref', 'guide', 'panduan', 'template', 'lineart guide', 'latar', 'latar belakang'];

interface Rule {
  category: CategoryId;
  words: string[]; // token atau frasa yang harus ada
}

// Urutan penting: yang lebih spesifik lebih dulu (pupil sebelum eye, hair + front sebelum hair).
const RULES: Rule[] = [
  { category: 'pupils', words: ['pupil', 'pupils', 'iris', 'bola mata', 'pupila'] },
  { category: 'eyebrows', words: ['eyebrow', 'eyebrows', 'brow', 'brows', 'alis'] },
  { category: 'mouth', words: ['mouth', 'mulut', 'lip', 'lips', 'bibir'] },
  { category: 'eyes', words: ['eye', 'eyes', 'mata', 'eyelid', 'eyelash', 'eyelashes', 'bulu mata'] },
  { category: 'neck', words: ['neck', 'leher'] },
  { category: 'chest', words: ['chest', 'dada', 'torso', 'body', 'badan', 'bust'] },
  { category: 'abdomen', words: ['abdomen', 'stomach', 'perut', 'belly', 'tummy'] },
  { category: 'waist', words: ['waist', 'pinggang', 'hip', 'hips', 'pinggul'] },
  { category: 'accessory', words: ['accessory', 'accessories', 'aksesori', 'aksesoris', 'ribbon', 'pita', 'hat', 'topi', 'glasses', 'kacamata', 'earring', 'anting', 'bow', 'ornament'] },
  { category: 'head', words: ['head', 'kepala', 'face', 'wajah', 'muka', 'cheek', 'pipi', 'nose', 'hidung', 'ear', 'telinga', 'blush'] },
];

const HAIR = ['hair', 'rambut', 'bangs', 'poni', 'fringe', 'ponytail', 'twintail'];
const BACK = ['back', 'belakang', 'behind'];
const SIDE = ['side', 'samping', 'sidelock', 'sidelocks'];

function has(norm: string, toks: string[], word: string): boolean {
  return word.includes(' ') ? ` ${norm} `.includes(` ${word} `) : toks.includes(word);
}
const any = (norm: string, toks: string[], words: string[]) => words.some((w) => has(norm, toks, w));

/** Menyarankan kategori dari nama layer; `groupPath` (nama grup induk, terluar dulu) dipakai bila nama sendiri tidak cukup. */
export function suggestCategory(name: string, groupPath: readonly string[] = []): Suggestion {
  const own = normalizeName(name);
  const ownTok = tokens(own);
  if (any(own, ownTok, IGNORE)) return { category: 'custom', side: detectSide(own), ignore: true, matched: true };

  const fromNorm = (norm: string): Suggestion | null => {
    const t = tokens(norm);
    if (any(norm, t, HAIR)) {
      // belakang/samping/depan; "bangs/poni/fringe" tanpa penunjuk = depan
      const category: CategoryId = any(norm, t, BACK) ? 'hair_back' : any(norm, t, SIDE) ? 'hair_side' : 'hair_front';
      return { category, side: detectSide(norm), ignore: false, matched: true };
    }
    for (const r of RULES) {
      if (any(norm, t, r.words)) return { category: r.category, side: detectSide(norm), ignore: false, matched: true };
    }
    return null;
  };

  const direct = fromNorm(own);
  if (direct) {
    // "Eye" di dalam grup "Hair"? Tetap pakai nama layer sendiri; sisi dicari juga di path bila nama tak punya.
    if (direct.side === null) direct.side = detectSide(normalizeName(groupPath.join(' ')));
    return direct;
  }
  // nama tak dikenal: coba nama grup induk dari yang terdekat
  for (let i = groupPath.length - 1; i >= 0; i--) {
    const g = normalizeName(groupPath[i]);
    if (any(g, tokens(g), IGNORE)) return { category: 'custom', side: null, ignore: true, matched: true };
    const viaGroup = fromNorm(g);
    if (viaGroup) {
      if (viaGroup.side === null) viaGroup.side = detectSide(own);
      return viaGroup;
    }
  }
  return { category: 'custom', side: detectSide(own), ignore: false, matched: false };
}

/** Nama hasil impor: nama asli dibersihkan; bila ada sisi dan belum tertulis, tidak diubah otomatis. */
export function defaultImportName(raw: string, fallback: string): string {
  const n = raw.replace(/\s+/g, ' ').trim();
  return n || fallback;
}
