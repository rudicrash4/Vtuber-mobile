import './style.css';
import { registerSW } from 'virtual:pwa-register';
import type { AppContext, Route } from './context';
import { Store } from './storage/db';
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

function fatal(root: HTMLElement, message: string) {
  root.replaceChildren(
    h(
      'div',
      { class: 'card error', role: 'alert' },
      h('h1', {}, 'Aplikasi tidak dapat dimulai'),
      h('p', {}, message),
      h(
        'p',
        { class: 'muted' },
        'Penyimpanan lokal (IndexedDB) diperlukan. Pastikan mode privat/penyimpanan tidak diblokir, lalu muat ulang.',
      ),
    ),
  );
}

function setupServiceWorker() {
  registerSW({
    immediate: true,
    onOfflineReady() {
      setStatus({ offlineReady: true });
    },
    onRegisterError(error) {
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

async function boot() {
  const root = document.getElementById('app')!;

  let store: Store;
  try {
    store = await Store.open();
  } catch (err) {
    fatal(root, err instanceof Error ? err.message : String(err));
    return;
  }

  // Pemulihan sesi: buka kembali proyek terakhir bila masih ada.
  let currentProjectId: string | null = null;
  try {
    const saved = await store.getMeta<string>(CURRENT_PROJECT_KEY);
    if (saved && (await store.getProject(saved))) currentProjectId = saved;
  } catch {
    currentProjectId = null;
  }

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

  setupServiceWorker();
  await router.start();
}

void boot();
