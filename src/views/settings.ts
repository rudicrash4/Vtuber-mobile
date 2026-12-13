import { webCapabilities } from '../platform/web/capabilities';
import type { View } from '../context';
import { h } from '../dom';
import { getStatus, subscribeStatus } from '../status';
import { APP_VERSION } from '../version';

export const settingsView: View = async (ctx) => {
  const persistMsg = h('p', { class: 'msg', role: 'status', 'aria-live': 'polite' });
  const persistedValue = h('strong', {}, 'memeriksa…');
  const cacheValue = h('strong', {});

  function paint() {
    const s = getStatus();
    cacheValue.textContent = s.swError
      ? `Gagal: ${s.swError}`
      : s.offlineReady
        ? 'Siap offline'
        : 'Belum aktif';
  }
  paint();
  ctx.onLeave(subscribeStatus(paint));

  async function refreshPersisted() {
    const persisted = await webCapabilities.storagePersisted();
    if (persisted === null) {
      persistedValue.textContent = 'Tidak didukung browser ini';
      return;
    }
    persistedValue.textContent = persisted
      ? 'Ya (dilindungi dari pembersihan otomatis)'
      : 'Belum (browser boleh membersihkan saat ruang menipis)';
  }
  await refreshPersisted();

  const persistBtn = h(
    'button',
    {
      class: 'btn',
      type: 'button',
      onclick: async () => {
        const granted = await webCapabilities.requestPersistentStorage();
        if (granted === null) {
          persistMsg.textContent = 'Browser ini tidak mendukung penyimpanan persisten.';
          persistMsg.className = 'msg err';
          return;
        }
        persistMsg.textContent = granted
          ? 'Penyimpanan persisten diaktifkan.'
          : 'Browser tidak memberikan penyimpanan persisten (keputusan browser, bukan kesalahan aplikasi).';
        persistMsg.className = `msg ${granted ? 'ok' : 'err'}`;
        await refreshPersisted();
      },
    },
    'Minta penyimpanan persisten',
  );

  return h(
    'div',
    { class: 'stack' },
    h('h1', {}, 'Pengaturan'),
    h(
      'section',
      { class: 'card' },
      h('h2', {}, 'Penyimpanan & cache'),
      h('dl', { class: 'kv' },
        h('dt', {}, 'Penyimpanan persisten'), h('dd', {}, persistedValue),
        h('dt', {}, 'Cache offline'), h('dd', {}, cacheValue),
      ),
      persistBtn,
      persistMsg,
      h(
        'p',
        { class: 'muted small' },
        'Menghapus data browser/situs dapat menghapus semua proyek lokal. Backup ZIP/JSON akan tersedia pada fase ekspor.',
      ),
    ),
    h(
      'section',
      { class: 'card' },
      h('h2', {}, 'Privasi'),
      h(
        'ul',
        { class: 'plain' },
        h('li', {}, 'Semua data proyek dan aset disimpan lokal di browser ini (IndexedDB).'),
        h('li', {}, 'Tidak ada akun, telemetry, analytics, atau unggahan ke server.'),
        h('li', {}, 'Kamera dan mikrofon belum dipakai pada versi ini; izin hanya akan diminta saat Anda mengaktifkannya (fase berikutnya).'),
      ),
    ),
    h(
      'section',
      { class: 'card' },
      h('h2', {}, 'Keterbatasan yang diketahui'),
      h(
        'ul',
        { class: 'plain' },
        h('li', {}, 'Belum ada editor, slicing, rigging, tracking, animasi, Live Studio, atau ekspor.'),
        h('li', {}, 'Dukungan offline dan instalasi PWA belum diuji pada perangkat Android nyata.'),
      ),
    ),
    h('p', { class: 'muted small' }, `VTuber Studio Mobile v${APP_VERSION}`),
  );
};
