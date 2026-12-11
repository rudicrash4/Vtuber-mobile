import { h } from './dom';
import type { AppContext, Route } from './context';
import { icon } from './icons';

/** Router berbasis hash (#/proyek) agar kompatibel dengan GitHub Pages tanpa rewrite server. */
export function createRouter(
  routes: Route[],
  outlet: HTMLElement,
  nav: HTMLElement,
  makeCtx: (onLeave: (fn: () => void) => void, query: URLSearchParams) => AppContext,
) {
  let cleanups: Array<() => void> = [];
  let renderId = 0;

  function parseHash(): { path: string; query: URLSearchParams } {
    const raw = location.hash.replace(/^#/, '') || '/';
    const [pathPart, queryPart = ''] = raw.split('?');
    const path = routes.some((r) => r.path === pathPart) ? pathPart : '/';
    return { path, query: new URLSearchParams(queryPart) };
  }

  function updateNav(path: string) {
    nav.querySelectorAll('a').forEach((a) => {
      const active = a.getAttribute('data-path') === path;
      if (active) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    });
  }

  async function render() {
    const id = ++renderId;
    const { path, query } = parseHash();
    cleanups.forEach((fn) => fn());
    cleanups = [];
    const route = routes.find((r) => r.path === path)!;
    updateNav(route.parent ?? path);
    document.documentElement.classList.remove('immersive');
    outlet.setAttribute('aria-busy', 'true');
    try {
      const ctx = makeCtx((fn) => cleanups.push(fn), query);
      const el = await route.view(ctx);
      if (id !== renderId) return; // navigasi lain sudah mengambil alih
      outlet.replaceChildren(el);
      // Halaman editor (workspace) memakai layar penuh tanpa topbar/navigasi bawah.
      document.documentElement.classList.toggle('immersive', el.classList.contains('ws'));
    } catch (err) {
      if (id !== renderId) return;
      const message = err instanceof Error ? err.message : String(err);
      outlet.replaceChildren(
        h(
          'div',
          { class: 'card error', role: 'alert' },
          h('h3', {}, 'Terjadi kesalahan'),
          h('p', {}, message),
          h('a', { class: 'btn', href: '#/' }, 'Kembali ke Beranda'),
        ),
      );
    } finally {
      if (id === renderId) outlet.removeAttribute('aria-busy');
    }
    outlet.scrollTop = 0;
    window.scrollTo(0, 0);
  }

  nav.replaceChildren(
    ...routes.filter((r) => r.nav !== false).map((r) =>
      h(
        'a',
        { href: `#${r.path}`, 'data-path': r.path, class: 'nav-item' },
        h('span', { class: 'nav-icon' }, icon(r.icon, { size: 22 })),
        h('span', {}, r.label),
      ),
    ),
  );

  window.addEventListener('hashchange', () => void render());
  return { start: () => render(), render };
}
