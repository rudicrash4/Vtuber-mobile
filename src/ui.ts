import { h } from './dom';
import { icon, type IconName } from './icons';

export interface IconButtonOptions {
  /** teks tampil di bawah/samping ikon */
  text?: string;
  cls?: string;
  pressed?: boolean;
  disabled?: boolean;
}

/** Tombol dengan ikon SVG. `label` menjadi aria-label (wajib untuk tombol yang hanya berisi ikon). */
export function ibtn(
  name: IconName,
  label: string,
  onclick?: (e: MouseEvent) => void,
  opts: IconButtonOptions = {},
): HTMLButtonElement {
  return h(
    'button',
    {
      type: 'button',
      class: `ibtn${opts.cls ? ` ${opts.cls}` : ''}`,
      'aria-label': label,
      title: label,
      'aria-pressed': opts.pressed === undefined ? undefined : String(opts.pressed),
      disabled: opts.disabled,
      onclick,
    },
    icon(name),
    opts.text ? h('span', { class: 'ibtn-text' }, opts.text) : null,
  );
}

/** Tombol teks standar dengan ikon kecil di depan. */
export function tbtn(
  name: IconName | null,
  text: string,
  onclick?: (e: MouseEvent) => void,
  cls = '',
): HTMLButtonElement {
  return h(
    'button',
    { type: 'button', class: `btn${cls ? ` ${cls}` : ''}`, onclick },
    name ? icon(name, { size: 20 }) : null,
    h('span', {}, text),
  );
}

export function setPressed(btn: HTMLElement, on: boolean): void {
  btn.setAttribute('aria-pressed', String(on));
  btn.classList.toggle('on', on);
}

/** Judul bagian kecil di dalam panel. */
export function panelTitle(text: string): HTMLElement {
  return h('h3', { class: 'panel-title' }, text);
}

/**
 * Thumbnail yang digambar saat barisnya terlihat (IntersectionObserver), agar daftar
 * dengan ratusan bagian tidak menggambar semua pratinjau sekaligus.
 */
export function lazyThumb(
  box: HTMLElement,
  make: () => HTMLElement | null,
  root: Element | null,
): void {
  if (typeof IntersectionObserver === 'undefined') {
    const el = make();
    if (el) box.replaceChildren(el);
    return;
  }
  const io = new IntersectionObserver(
    (entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      io.disconnect();
      const el = make();
      if (el) box.replaceChildren(el);
    },
    { root, rootMargin: '120px' },
  );
  io.observe(box);
}

/** Mengganti isi kontainer yang dapat digulir tanpa mereset posisi gulirnya. */
export function replaceKeepScroll(container: HTMLElement, nodes: Node[]): void {
  const top = container.scrollTop;
  container.replaceChildren(...nodes);
  container.scrollTop = top;
}

export interface NumberFieldOptions {
  step?: number;
  min?: number;
  max?: number;
  disabled?: boolean;
}

/** Kolom angka berlabel. `onSet` dipanggil saat nilai berubah dan valid; nilai tidak valid memanggil `onInvalid`. */
export function numberField(
  label: string,
  value: number,
  onSet: (v: number) => void,
  onInvalid: (message: string) => void,
  opts: NumberFieldOptions = {},
): HTMLElement {
  const shown = String(Math.round(value * 1000) / 1000);
  const input = h('input', {
    type: 'number',
    step: opts.step ?? 1,
    min: opts.min,
    max: opts.max,
    inputmode: 'decimal',
    'aria-label': label,
    disabled: opts.disabled,
  });
  input.value = shown;
  input.addEventListener('change', () => {
    const v = parseFloat(input.value);
    if (!Number.isFinite(v)) {
      input.value = shown;
      onInvalid(`${label}: nilai tidak valid.`);
      return;
    }
    onSet(v);
  });
  return h('label', { class: 'field' }, h('span', {}, label), input);
}

export interface ListToolbar {
  /** header panel yang tetap (satu baris: pencarian + tombol filter + aksi) */
  el: HTMLElement;
  search: HTMLInputElement;
  /** tandai bahwa ada filter aktif (titik pada tombol filter) */
  setFilterActive(on: boolean): void;
}

/**
 * Header ringkas untuk panel daftar: pencarian, tombol filter yang membuka baris filter/urutan,
 * dan tombol aksi. Dibuat satu baris agar daftar mendapat ruang terbanyak.
 */
export function listToolbar(opts: {
  placeholder: string;
  onSearch: (value: string) => void;
  filters: HTMLElement[];
  actions?: HTMLElement[];
}): ListToolbar {
  const search = h('input', {
    type: 'search',
    placeholder: opts.placeholder,
    'aria-label': opts.placeholder,
    autocomplete: 'off',
    enterkeyhint: 'search',
  });
  search.addEventListener('input', () => opts.onSearch(search.value));
  const filterRow = h('div', { class: 'filters', hidden: true }, ...opts.filters);
  const toggle = ibtn('filter', 'Filter dan urutan', () => {
    const open = !!filterRow.hidden;
    filterRow.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
    setPressed(toggle, open);
  }, { cls: 'filter-toggle', pressed: false });
  toggle.setAttribute('aria-expanded', 'false');
  const el = h(
    'div',
    { class: 'panel-fixed' },
    h('div', { class: 'list-bar' }, h('div', { class: 'search' }, icon('search', { size: 18 }), search), toggle, ...(opts.actions ?? [])),
    filterRow,
  );
  return {
    el,
    search,
    setFilterActive(on) {
      toggle.classList.toggle('active-dot', on);
    },
  };
}
