import { webCapabilities } from '../platform/web/capabilities';
import type { View } from '../context';
import { icon } from '../icons';
import { h, formatDate } from '../dom';
import { getStatus, subscribeStatus } from '../status';
import { formatBytes } from '../core/validation';

export const homeView: View = async (ctx) => {
  const currentId = ctx.getCurrentProjectId();
  const project = currentId ? await ctx.store.getProject(currentId) : undefined;
  const assetCount = project ? await ctx.store.countAssets(project.id) : 0;

  const projectCard = project
    ? h(
        'section',
        { class: 'card' },
        h('h2', {}, 'Proyek aktif'),
        h('p', { class: 'big' }, project.name),
        h(
          'p',
          { class: 'muted' },
          `${assetCount} sprite sheet · diubah ${formatDate(project.updatedAt)}`,
        ),
        h(
          'div',
          { class: 'row' },
          h('a', { class: 'btn primary', href: '#/pustaka' }, 'Buka pustaka aset'),
          h('a', { class: 'btn', href: '#/proyek' }, 'Kelola proyek'),
        ),
      )
    : h(
        'section',
        { class: 'card empty' },
        h('h2', {}, 'Belum ada proyek aktif'),
        h('p', { class: 'muted' }, 'Buat proyek pertama untuk mulai mengimpor sprite sheet.'),
        h('a', { class: 'btn primary', href: '#/proyek' }, 'Buat proyek'),
      );

  const netValue = h('strong', {});
  const offlineValue = h('strong', {});
  const storageValue = h('strong', {}, 'memeriksa…');

  function paintStatus() {
    const s = getStatus();
    netValue.textContent = s.online ? 'Online' : 'Offline';
    offlineValue.textContent = s.swError
      ? 'Gagal mendaftarkan cache'
      : s.offlineReady
        ? 'Siap offline'
        : 'Belum siap (cache sedang disiapkan atau belum aktif)';
  }
  paintStatus();
  ctx.onLeave(subscribeStatus(paintStatus));

  webCapabilities
    .storageEstimate()
    .then((e) => {
      storageValue.textContent = e ? `${formatBytes(e.usage)} terpakai dari perkiraan kuota ${formatBytes(e.quota)}` : 'Tidak didukung browser ini';
    })
    .catch(() => {
      storageValue.textContent = 'Tidak tersedia';
    });

  return h(
    'div',
    { class: 'stack' },
    h('h1', {}, 'VTuber Studio Mobile'),
    projectCard,
    h(
      'section',
      { class: 'card' },
      h('h2', {}, 'Status aplikasi'),
      h('dl', { class: 'kv' },
        h('dt', {}, 'Koneksi'), h('dd', {}, netValue),
        h('dt', {}, 'Cache offline'), h('dd', {}, offlineValue),
        h('dt', {}, 'Penyimpanan'), h('dd', {}, storageValue),
      ),
    ),
    h(
      'section',
      { class: 'card warn' },
      h('h2', {}, 'Data tersimpan di browser ini'),
      h(
        'p',
        {},
        'Proyek dan aset disimpan lokal di perangkat Anda. Menghapus data browser atau situs dapat menghapus proyek secara permanen.',
      ),
    ),
    h(
      'section',
      { class: 'card' },
      h('h2', {}, 'Status fitur'),
      h(
        'ul',
        { class: 'plain' },
        statusItem(true, 'Fase 1: proyek, impor sprite sheet PNG, pustaka aset, PWA/offline'),
        statusItem(true, 'Fase 2: slicing sprite, manajer bagian, rakit karakter'),
        statusItem(true, 'Fase 3: Bone Editor (rig, template, auto-rig, preview gerakan)'),
        statusItem(true, 'Fase 4: Face & Body Tracking (kamera lokal, kalibrasi, avatar mengikuti wajah dan badan)'),
        statusItem(true, 'Fase 5: Animasi dan Physics (preset, ekspresi, mulut, rambut/aksesori bergerak)'),
        statusItem(true, 'Fase 5.1: UI Animasi ringkas, kamera lebih cepat tampil, arsitektur modular'),
        statusItem(true, 'Fase 6: banyak model per proyek, pustaka aset per sprite sheet, gizmo transformasi, pilih tembus'),
        statusItem(true, 'Startup tahan gagal: tahap startup, log error, dan tombol Salin Log (0.6.3)'),
        statusItem(true, 'Tracking stabil, Eye/Head Rig, kedip terpisah, ekspor/impor .vtmodel (0.6.4)'),
        statusItem(true, 'Mulut multi-tekstur, lip sync mikrofon, Hair Rig, pupil dan alis (0.6.5)'),
        statusItem(true, 'Fase 6.2: PSD sebagai satu aset karakter, tambah ke Rakitan satu aksi; scroll daftar bagian diperbaiki'),
        statusItem(true, 'Fase 6.1: impor PSD ke Pustaka (pilih layer, nama, kategori; posisi dan urutan dipertahankan)'),
        statusItem(false, 'Live Studio dan ekspor: belum tersedia'),
      ),
    ),
  );
};

function statusItem(done: boolean, text: string): HTMLElement {
  return h(
    'li',
    { class: 'row' },
    icon(done ? 'check' : 'clock', { size: 18 }),
    h('span', { class: done ? '' : 'muted' }, text),
  );
}
