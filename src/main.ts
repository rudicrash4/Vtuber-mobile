import './style.css';
import { registerSW } from 'virtual:pwa-register';
import type { AppContext, Route } from './context';
import { DB_VERSION, Store } from './storage/db';
import { dbFailureHint, describeError, withTimeout } from './core/boot';
import { diag } from './bootDiag';
import { APP_VERSION } from './version';
import { h } from './dom';
import { createRouter } from './router';
import { getStatus, setStatus, subscribeStatus } from './status';
import { homeView } from './views/home';
import { libraryView } from './views/library';
import { assemblyView } from './views/assembly';
import { bonesView } from './views/bones';
import { animationView } from './views/animation';
import { trackingView } from './views/tracking';
import { partsView } from './views/parts';
import { projectsView } from './views/projects';
import { settingsView } from './views/settings';
import { slicerView } from './views/slicer';

const CURRENT_PROJECT_KEY = 'currentProjectId';

const routes: Route[] = [
  { path: '/', label: 'Beranda', icon: 'home', view: homeView },
  { path: '/proyek', label: 'Proyek', icon: 'folder', view: projectsView },
  { path: '/pustaka', label: 'Pustaka', icon: 'image', view: libraryView },
  { path: '/rakit', label: 'Rakit', icon: 'layers', view: assemblyView },
  { path: '/tulang', label: 'Tulang', icon: 'bone', view: bonesView },
  { path: '/lacak', label: 'Lacak', icon: 'camera', view: trackingView },
  { path: '/animasi', label: 'Animasi', icon: 'activity', view: animationView },
  { path: '/pengaturan', label: 'Pengaturan', icon: 'settings', view: settingsView },
  // Halaman yang dibuka dari Pustaka (tidak tampil di navigasi bawah).
  { path: '/slicer', label: 'Slicer', icon: 'scissors', view: slicerView, nav: false, parent: '/pustaka' },
  { path: '/bagian', label: 'Bagian', icon: 'list', view: partsView, nav: false, parent: '/pustaka' },
];

function setupServiceWorker() {
  // Kegagalan Service Worker tidak boleh menghalangi aplikasi: dibungkus try/catch dan dijalankan setelah aplikasi siap.
  try {
    registerSWUnsafe();
  } catch (err) {
    diag().add('peringatan', `Service Worker gagal disiapkan: ${describeError(err)}`);
    setStatus({ swError: err instanceof Error ? err.message : String(err) });
  }
}

function registerSWUnsafe() {
  registerSW({
    immediate: true,
    onOfflineReady() {
      setStatus({ offlineReady: true });
    },
    onRegisterError(error) {
      diag().add('peringatan', `Registrasi Service Worker gagal: ${describeError(error)}`);
      setStatus({ swError: error instanceof Error ? error.message : String(error) });
    },
  });
  // Kunjungan berikutnya: SW yang mengendalikan halaman berarti precache sudah selesai.
  if ('serviceWorker' in navigator && navigator.serviceWorker.controller) {
    setStatus({ offlineReady: true });
  }
  navigator.serviceWorker?.addEventListener('controllerchange', () => {
    if (navigator.serviceWorker.controller) setStatus({ offlineReady: true });
  });
}

/** Batas waktu tahap startup (ms); dapat dipersingkat oleh tes lewat window.__vtsTimeouts. */
function limit(name: 'db' | 'meta' | 'view', fallback: number): number {
  const o = (window as unknown as { __vtsTimeouts?: Partial<Record<string, number>> }).__vtsTimeouts;
  return o?.[name] ?? fallback;
}

async function boot() {
  const d = diag();
  const root = document.getElementById('app')!;
  d.add('info', `VTuber Studio Mobile ${APP_VERSION}; base=${import.meta.env.BASE_URL}; skema DB v${DB_VERSION}`);

  let store: Store;
  d.stage('Membuka database…');
  try {
    store = await withTimeout(
      Store.open(undefined, {
        blocked: () => d.add('peringatan', 'Pembaruan database tertahan oleh tab lain yang masih membuka versi lama.'),
        blocking: () => d.add('peringatan', 'Tab ini menutup koneksi database karena tab lain memerlukan pembaruan.'),
        terminated: () => d.add('peringatan', 'Koneksi database diputus oleh browser.'),
      }),
      limit('db', 10_000),
      'Membuka database',
      'Menunggu IndexedDB.',
    );
  } catch (err) {
    d.fail('Membuka database…', err, dbFailureHint(err));
    return;
  }

  // Pemulihan sesi: buka kembali proyek terakhir bila masih ada.
  d.stage('Memeriksa proyek terakhir…');
  let currentProjectId: string | null = null;
  try {
    const saved = await withTimeout(store.getMeta<string>(CURRENT_PROJECT_KEY), limit('meta', 8_000), 'Memeriksa proyek terakhir');
    if (saved && (await withTimeout(store.getProject(saved), limit('meta', 8_000), 'Memeriksa proyek terakhir'))) currentProjectId = saved;
  } catch (err) {
    // Tidak fatal: aplikasi tetap dibuka tanpa proyek aktif; penyebabnya dicatat untuk laporan.
    d.add('peringatan', `Proyek terakhir tidak dapat dipulihkan: ${describeError(err)}`);
    currentProjectId = null;
  }

  d.stage('Menyiapkan navigasi…');
  const badge = h('span', { class: 'badge', role: 'status' });
  const header = h(
    'header',
    { class: 'topbar' },
    h('span', { class: 'brand' }, 'VTuber Studio'),
    badge,
  );
  const main = h('main', { id: 'view', tabindex: '-1' });
  const nav = h('nav', { class: 'bottom-nav', 'aria-label': 'Navigasi utama' });
  root.replaceChildren(header, main, nav);

  function paintBadge() {
    const s = getStatus();
    badge.textContent = !s.online ? 'Offline' : s.offlineReady ? 'Online · siap offline' : 'Online';
    badge.className = `badge ${s.online ? 'ok' : 'warn'}`;
  }
  paintBadge();
  subscribeStatus(paintBadge);
  window.addEventListener('online', () => setStatus({ online: true }));
  window.addEventListener('offline', () => setStatus({ online: false }));

  const router = createRouter(routes, main, nav, (onLeave, query): AppContext => ({
    query,
    store,
    getCurrentProjectId: () => currentProjectId,
    async setCurrentProjectId(id) {
      currentProjectId = id;
      if (id) await store.setMeta(CURRENT_PROJECT_KEY, id);
      else await store.deleteMeta(CURRENT_PROJECT_KEY);
    },
    onLeave,
    navigate(path) {
      location.hash = `#${path}`;
    },
    reload() {
      void router.render();
    },
  }));

  d.stage('Memuat halaman awal…');
  try {
    await withTimeout(router.start(), limit('view', 15_000), 'Memuat halaman awal');
  } catch (err) {
    d.add('peringatan', `Halaman awal gagal: ${describeError(err)}`);
    d.fail('Memuat halaman awal…', err, 'Halaman awal tidak selesai dimuat.', main);
    return;
  }
  d.ready();
  setupServiceWorker();
}

boot().catch((err) => {
  // Jaring pengaman terakhir: error tak terduga pada boot() tidak boleh meninggalkan layar "Memuat aplikasi".
  diag().fail(diag().stageName(), err, 'Terjadi error tak terduga saat startup.');
});
