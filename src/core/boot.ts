// Utilitas startup murni (tanpa DOM): batas waktu tahap, deskripsi error, dan format laporan untuk "Salin Log".

export class StageTimeoutError extends Error {
  constructor(
    readonly stage: string,
    readonly ms: number,
    hint: string,
  ) {
    super(`Tahap "${stage}" tidak selesai dalam ${Math.round(ms / 1000)} detik. ${hint}`.trim());
    this.name = 'StageTimeoutError';
  }
}

/** Menolak dengan StageTimeoutError bila `promise` tidak selesai dalam `ms`. Promise asli tidak dibatalkan. */
export function withTimeout<T>(promise: Promise<T>, ms: number, stage: string, hint = ''): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new StageTimeoutError(stage, ms, hint)), ms);
    promise.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e) => {
        clearTimeout(timer);
        reject(e);
      },
    );
  });
}

/** Teks error selengkap mungkin (nama, pesan, stack) tanpa pernah melempar. */
export function describeError(err: unknown): string {
  try {
    if (err instanceof Error) {
      const head = `${err.name}: ${err.message}`;
      return err.stack && !err.stack.includes(err.message) ? `${head}\n${err.stack}` : (err.stack ?? head);
    }
    if (typeof err === 'object' && err !== null) {
      const o = err as { name?: unknown; message?: unknown };
      if (o.message !== undefined) return `${String(o.name ?? 'Error')}: ${String(o.message)}`;
      return JSON.stringify(err);
    }
    return String(err);
  } catch {
    return 'Error tidak dapat dideskripsikan';
  }
}

export interface BootReportInput {
  app: string;
  stage: string;
  state: string;
  error?: string;
  log: string[];
  env: string[];
}

export function formatReport(r: BootReportInput): string {
  return [
    `Laporan startup ${r.app}`,
    `Status: ${r.state}`,
    `Tahap terakhir: ${r.stage}`,
    r.error ? `Error: ${r.error}` : null,
    '',
    ...r.env,
    '',
    'Log:',
    ...r.log,
  ]
    .filter((l): l is string => l !== null)
    .join('\n');
}

/** Pesan manusiawi untuk kegagalan membuka IndexedDB. */
export function dbFailureHint(err: unknown): string {
  if (err instanceof StageTimeoutError) {
    return 'Database tidak merespons. Kemungkinan tab/jendela lain dari aplikasi ini (versi lama) masih terbuka dan memblokir pembaruan database, atau penyimpanan browser sedang bermasalah. Tutup semua tab aplikasi lalu muat ulang. Data proyek Anda tidak dihapus.';
  }
  const name = err instanceof Error ? err.name : '';
  if (name === 'QuotaExceededError') return 'Penyimpanan perangkat penuh. Kosongkan ruang lalu muat ulang. Data proyek tidak dihapus.';
  if (name === 'SecurityError' || name === 'InvalidStateError') return 'Penyimpanan lokal (IndexedDB) diblokir oleh browser (mode privat atau pengaturan situs). Izinkan penyimpanan untuk situs ini lalu muat ulang.';
  return 'Database lokal (IndexedDB) tidak dapat dibuka. Data proyek Anda tidak dihapus; coba muat ulang atau salin log ini untuk laporan.';
}
