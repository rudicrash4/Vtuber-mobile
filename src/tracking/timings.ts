// Ringkasan waktu startup untuk ditampilkan. Fungsi murni (tanpa DOM). Hanya tahap yang benar-benar terukur yang ditampilkan.
import type { StartupTimings } from './engine';

export interface TimingRow {
  label: string;
  value: string;
  hint?: string;
}

const ms = (v: number | undefined): string => (v === undefined ? '-' : v >= 1000 ? `${(v / 1000).toFixed(2)} dtk` : `${Math.round(v)} ms`);

export function describeTimings(t: StartupTimings): TimingRow[] {
  const rows: TimingRow[] = [];
  if (t.permissionQueryMs !== undefined) rows.push({ label: 'Cek status izin', value: ms(t.permissionQueryMs) });
  rows.push({
    label: 'getUserMedia',
    value: ms(t.getUserMediaMs),
    hint: t.permissionPrompted ? 'Mencakup waktu Anda menjawab dialog izin.' : undefined,
  });
  rows.push({ label: 'Pratinjau tampil', value: ms(t.previewMs) });
  rows.push({ label: 'Frame video pertama', value: ms(t.firstFrameMs) });
  if (t.detectorCached) rows.push({ label: 'Pemuatan MediaPipe', value: 'dipakai ulang (hangat)' });
  else {
    rows.push({ label: 'Muat pustaka', value: ms(t.load.library), hint: 'Berjalan bersamaan dengan unduh model.' });
    rows.push({ label: 'Muat model wajah', value: ms(t.load.download) });
    rows.push({ label: 'Inisialisasi detektor', value: ms(t.load.init) });
  }
  rows.push({ label: 'Detektor siap', value: ms(t.detectorReadyMs) });
  rows.push({ label: 'Hasil tracking pertama', value: ms(t.firstResultMs) });
  if (t.poseLoadMs !== undefined) rows.push({ label: 'Muat model badan (malas)', value: ms(t.poseLoadMs) });
  return rows;
}
