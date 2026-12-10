type Child = Node | string | null | undefined | false;

/**
 * Pembuat elemen DOM kecil. Teks anak selalu dimasukkan sebagai text node
 * (bukan innerHTML), sehingga nama proyek/file dari pengguna aman dari injeksi HTML.
 */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Record<string, unknown> = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === null || value === undefined || value === false) continue;
    if (key.startsWith('on') && typeof value === 'function') {
      el.addEventListener(key.slice(2).toLowerCase(), value as EventListener);
    } else if (key === 'class') {
      el.className = String(value);
    } else if (value === true) {
      el.setAttribute(key, '');
    } else {
      el.setAttribute(key, String(value));
    }
  }
  for (const child of children) {
    if (child !== null && child !== undefined && child !== false) el.append(child);
  }
  return el;
}

export function emptyState(title: string, text: string, action?: HTMLElement): HTMLElement {
  return h(
    'div',
    { class: 'card empty' },
    h('h3', {}, title),
    h('p', { class: 'muted' }, text),
    action,
  );
}

export function formatDate(ts: number): string {
  return new Date(ts).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' });
}
