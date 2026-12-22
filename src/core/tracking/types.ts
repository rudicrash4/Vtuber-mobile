// Tipe dasar Fase 4 (Face & Body Tracking). Semua pemrosesan terjadi lokal di browser.

export interface Landmark {
  /** koordinat ternormalisasi gambar 0..1 (x ke kanan, y ke bawah) */
  x: number;
  y: number;
  z: number;
  visibility?: number;
}

export interface FaceDetection {
  landmarks: Landmark[];
  /** skor blendshape MediaPipe (0..1) menurut nama, mis. jawOpen, eyeBlinkLeft */
  blendshapes: Record<string, number>;
}

export interface PoseDetection {
  landmarks: Landmark[];
}

/** Hasil satu siklus deteksi. `faceRan`/`poseRan` false = model tidak dijalankan pada frame ini (tahan nilai terakhir). */
export interface DetectionFrame {
  face: FaceDetection | null;
  pose: PoseDetection | null;
  faceRan: boolean;
  poseRan: boolean;
  /** lebar / tinggi frame kamera, dipakai agar sudut tidak terdistorsi */
  aspect: number;
}

/** Besaran mentah hasil ekstraksi dari landmark/blendshape (belum dikalibrasi). */
export interface FaceFeatures {
  /** posisi hidung terhadap pusat frame, -1..1; positif = ke kanan layar (setelah penyesuaian cermin) */
  headX: number;
  /** -1..1; positif = ke bawah (searah sumbu Y layar) */
  headY: number;
  /** radian perkiraan; positif = menoleh ke kanan layar */
  yaw: number;
  /** rasio hidung terhadap garis mata-dagu; positif = menunduk */
  pitch: number;
  /** radian; positif = searah jarum jam pada layar */
  roll: number;
  /** keterbukaan mata 0..1 (1 = terbuka). L/R = sisi LAYAR pada tampilan yang dipakai */
  eyeOpenL: number;
  eyeOpenR: number;
  /** estimasi arah pandang; gazeX positif = kanan layar, gazeY positif = ke bawah */
  gazeX: number;
  gazeY: number;
  mouthOpen: number;
  smile: number;
  /** lebar mulut relatif 0..1 */
  mouthWidth: number;
  browUp: number;
  /** selisih alis kanan-kiri layar (-1..1); opsional agar data lama tetap valid */
  browAsym?: number;
  browDown: number;
  /** menyipit mata 0..1 (rata-rata blendshape eyeSquint kiri/kanan) */
  squint: number;
}

export interface BodyFeatures {
  /** pusat bahu terhadap pusat frame -1..1 */
  shoulderX: number;
  shoulderY: number;
  /** radian; garis bahu */
  shoulderRoll: number;
  /** lebar bahu (0..1 lebar frame) */
  shoulderWidth: number;
  /** radian, kemiringan torso dari vertikal; null bila pinggul tidak terlihat */
  lean: number | null;
  /** -1..1 perkiraan putaran badan (dari kedalaman bahu); positif = ke kanan layar */
  torsoTurn: number;
  /** radian, garis pinggul; null bila tidak terlihat */
  hipRoll: number | null;
  hipX: number | null;
  hipsVisible: boolean;
}

export interface RawFeatures {
  face: FaceFeatures | null;
  body: BodyFeatures | null;
}

/** Besaran setelah kalibrasi: sekitar -1..1 (bipolar) atau 0..1. Netral = 0 (atau 1 untuk mata terbuka). */
export interface Normalized {
  headX: number;
  headY: number;
  yaw: number;
  pitch: number;
  roll: number;
  eyeOpenL: number;
  eyeOpenR: number;
  gazeX: number;
  gazeY: number;
  mouthOpen: number;
  smile: number;
  mouthWidth: number;
  brow: number;
  /** alis kiri/kanan tidak sama tinggi -1..1 (positif = alis kanan layar lebih tinggi dari kiri) */
  browTilt: number;
  /** Eye Rig (Fase 6.3). -1 = melebar, 0 = netral, 1 = menyipit */
  eyeSquint: number;
  /** bentuk mata tersenyum 0..1 */
  eyeSmile: number;
  /** kemiringan bentuk mata -1..1 (positif = ujung dalam turun / tajam, negatif = sedih) */
  eyeAngle: number;
  /** ukuran pupil -1..1 (0 = ukuran asli, -1 = minimum, 1 = maksimum) */
  pupilSize: number;
  /** kemiringan alis -1..1 (positif = ujung dalam turun / marah, negatif = ujung dalam naik / sedih) */
  browAngle: number;
  bodyX: number;
  bodyY: number;
  shoulderRoll: number;
  lean: number;
  hipRoll: number;
  torsoTurn: number;
}

export const NEUTRAL: Normalized = Object.freeze({
  headX: 0,
  headY: 0,
  yaw: 0,
  pitch: 0,
  roll: 0,
  eyeOpenL: 1,
  eyeOpenR: 1,
  gazeX: 0,
  gazeY: 0,
  mouthOpen: 0,
  smile: 0,
  mouthWidth: 0.5,
  brow: 0,
  browTilt: 0,
  eyeSquint: 0,
  eyeSmile: 0,
  eyeAngle: 0,
  pupilSize: 0,
  browAngle: 0,
  bodyX: 0,
  bodyY: 0,
  shoulderRoll: 0,
  lean: 0,
  hipRoll: 0,
  torsoTurn: 0,
}) as Normalized;

export const EXPRESSIONS = ['netral', 'senang', 'sedih', 'terkejut', 'marah', 'merona'] as const;
export type Expression = (typeof EXPRESSIONS)[number];
export const EXPRESSION_LABELS: Record<Expression, string> = {
  netral: 'Netral',
  senang: 'Senang',
  sedih: 'Sedih',
  terkejut: 'Terkejut',
  marah: 'Marah',
  merona: 'Merona',
};

/** Bentuk mulut. 'a'..'o' adalah slot vokal OPSIONAL: hanya dipakai bila dipilih manual (tidak ada pengenalan fonem). */
export const MOUTH_SHAPES = ['tutup', 'kecil', 'sedang', 'lebar', 'senyum', 'sedih', 'a', 'i', 'u', 'e', 'o'] as const;
/** slot utama (selalu ditampilkan di UI) dan slot vokal opsional */
export const MOUTH_MAIN: readonly MouthShape[] = ['tutup', 'kecil', 'sedang', 'lebar', 'senyum', 'sedih'];
export const MOUTH_VOWELS: readonly MouthShape[] = ['a', 'i', 'u', 'e', 'o'];
export type MouthShape = (typeof MOUTH_SHAPES)[number];
export const MOUTH_LABELS: Record<MouthShape, string> = {
  tutup: 'Tertutup',
  kecil: 'Kecil',
  sedang: 'Sedang',
  lebar: 'Lebar',
  senyum: 'Senyum',
  sedih: 'Sedih',
  a: 'Vokal A',
  i: 'Vokal I',
  u: 'Vokal U',
  e: 'Vokal E',
  o: 'Vokal O',
};

export const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
