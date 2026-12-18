// Kerangka workspace editor (canvas-first) yang dipakai Slicer, Rakit, dan Bone Editor.
//
// Ponsel  : header ringkas, kanvas mengisi layar, toolbar tetap di bawah (mudah dijangkau jempol),
//           panel berupa bottom sheet yang bisa dibuka, ditutup, dan diubah ukurannya.
// Lebar   : (>= 900px, atau landscape pendek >= 640px) panel kiri | kanvas | panel kanan; kedua panel dapat disembunyikan.
// Halaman tidak pernah menjadi satu scroll panjang; hanya isi panel yang boleh menggulir.

import { h } from './dom';
import { icon, type IconName } from './icons';
import { ibtn, setPressed } from './ui';

export interface PanelDef {
  id: string;
  label: string;
  icon: IconName;
  /** sisi panel pada layar lebar */
  side: 'left' | 'right';
  el: HTMLElement;
}

export interface MenuItem {
  icon: IconName;
  label: string;
  href?: string;
  onClick?: () => void;
  disabled?: boolean;
}

export interface WorkspaceOptions {
  title: string;
  backHref: string;
  backLabel: string;
  /**
   * Mode ringkas: toolbar hanya memuat satu tombol "Pengaturan" untuk semua panel (bukan satu tombol per panel);
   * perpindahan antarpanel lewat tab di dalam panel. Dipakai bila panel banyak (mis. Animasi) agar toolbar tidak sesak.
   */
  compactPanels?: boolean;
}

export type SaveState = 'saved' | 'saving' | 'error';
export type ToastKind = 'info' | 'ok' | 'err';

export interface Workspace {
  el: HTMLElement;
  /** tempat kanvas (stage.wrap) dipasang */
  canvasHost: HTMLElement;
  /** tombol aksi di sisi kanan header (mis. undo/redo) */
  setHeaderActions(nodes: HTMLElement[]): void;
  /** tombol alat di toolbar bawah; tombol panel ditambahkan otomatis di sebelah kanannya */
  setTools(nodes: HTMLElement[]): void;
  setPanels(defs: PanelDef[]): void;
  setMenu(items: MenuItem[]): void;
  /** Overlay di pojok kanvas (mis. tombol Pas layar). */
  setCanvasOverlay(nodes: HTMLElement[]): void;
  openPanel(id: string): void;
  closePanels(): void;
  isPanelVisible(id: string): boolean;
  /** Dipanggil setiap kali sebuah panel menjadi terlihat. */
  onPanelShown(cb: (id: string) => void): void;
  setSave(state: SaveState): void;
  toast(text: string, kind?: ToastKind): void;
  dispose(): void;
}

// Layar lebar, atau HP landscape (pendek): panel di samping kanvas, bukan bottom sheet yang menyempitkan daftar.
const WIDE_QUERY = '(min-width: 900px), (min-width: 640px) and (max-height: 500px)';
const SHEET_KEY = 'vts.sheetH';
const SHEET_MIN = 120;
const SETTINGS_ID = '__pengaturan';

/** Tinggi pilihan pengguna; null = belum pernah diatur (pakai proporsi layar). */
function readSheetH(): number | null {
  try {
    const raw = localStorage.getItem(SHEET_KEY);
    const v = raw === null ? NaN : Number(raw);
    if (Number.isFinite(v) && v >= SHEET_MIN) return v;
  } catch {
    /* penyimpanan dapat diblokir; abaikan */
  }
  return null;
}

function writeSheetH(v: number): void {
  try {
    localStorage.setItem(SHEET_KEY, String(Math.round(v)));
  } catch {
    /* abaikan */
  }
}

export function createWorkspace(opts: WorkspaceOptions): Workspace {
  const compact = !!opts.compactPanels;
  const sideOf = (p: PanelDef): 'left' | 'right' => (compact ? 'right' : p.side);
  const mq = window.matchMedia(WIDE_QUERY);
  let wide = mq.matches;
  let panels: PanelDef[] = [];
  let sheetOpen = false;
  let sheetTab = '';
  const sideHidden = { left: false, right: false };
  const sideTab = { left: '', right: '' };
  let sheetH: number | null = readSheetH();
  let shownCb: ((id: string) => void) | null = null;
  let toastTimer: number | undefined;
  let disposed = false;

  // ---------- Header ----------
  const subtitle = h('span', { class: 'ws-save', role: 'status', 'aria-live': 'polite' });
  const titleBox = h(
    'div',
    { class: 'ws-title' },
    h('strong', {}, opts.title),
    subtitle,
  );
  const actions = h('div', { class: 'ws-actions' });
  const menuBtn = ibtn('more', 'Menu lainnya', () => toggleMenu(), { cls: 'ws-more' });
  menuBtn.setAttribute('aria-haspopup', 'menu');
  menuBtn.setAttribute('aria-expanded', 'false');
  const menuEl = h('div', { class: 'ws-menu', role: 'menu', hidden: true });
  const header = h(
    'header',
    { class: 'ws-header' },
    h('a', { class: 'ibtn', href: opts.backHref, 'aria-label': opts.backLabel, title: opts.backLabel }, icon('arrow-left')),
    titleBox,
    actions,
    menuBtn,
  );

  function closeMenu() {
    menuEl.hidden = true;
    menuBtn.setAttribute('aria-expanded', 'false');
  }
  function toggleMenu() {
    const open = menuEl.hidden;
    menuEl.hidden = !open;
    menuBtn.setAttribute('aria-expanded', String(open));
    if (open) menuEl.querySelector<HTMLElement>('button,a')?.focus();
  }
  const onDocPointer = (e: Event) => {
    if (menuEl.hidden) return;
    const t = e.target as Node;
    if (!menuEl.contains(t) && !menuBtn.contains(t)) closeMenu();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && !menuEl.hidden) {
      closeMenu();
      menuBtn.focus();
    }
  };
  document.addEventListener('pointerdown', onDocPointer);
  document.addEventListener('keydown', onKey);

  // ---------- Kanvas + panel ----------
  const canvasHost = h('div', { class: 'ws-canvas-host' });
  const overlay = h('div', { class: 'ws-overlay' });
  const toastEl = h('div', { class: 'ws-toast', role: 'status', 'aria-live': 'polite', hidden: true });
  const canvasBox = h('div', { class: 'ws-canvas' }, canvasHost, overlay, toastEl);

  const leftBody = h('div', { class: 'side-body' });
  const rightBody = h('div', { class: 'side-body' });
  const leftTabs = h('div', { class: 'tabs', role: 'tablist' });
  const rightTabs = h('div', { class: 'tabs', role: 'tablist' });
  const leftSide = h('aside', { class: 'side left', 'aria-label': 'Panel kiri', hidden: true }, leftTabs, leftBody);
  const rightSide = h('aside', { class: 'side right', 'aria-label': 'Panel kanan', hidden: true }, rightTabs, rightBody);

  const handle = h(
    'button',
    {
      type: 'button',
      class: 'sheet-handle',
      'aria-label': 'Ubah ukuran panel. Seret ke atas atau bawah, atau gunakan tombol panah.',
    },
    h('span', { class: 'grip-bar' }),
  );
  const sheetTabs = h('div', { class: 'tabs', role: 'tablist' });
  const sheetClose = ibtn('x', 'Tutup panel', () => closePanels(), { cls: 'sheet-close' });
  const sheetBody = h('div', { class: 'sheet-body' });
  const sheet = h(
    'section',
    { class: 'sheet', 'aria-label': 'Panel', hidden: true },
    handle,
    h('div', { class: 'sheet-head' }, sheetTabs, sheetClose),
    sheetBody,
  );

  const main = h('div', { class: 'ws-main' }, leftSide, canvasBox, rightSide, sheet);
  const toolbar = h('nav', { class: 'ws-toolbar', 'aria-label': 'Alat editor' });
  const toolsBox = h('div', { class: 'tool-group' });
  const panelBtnBox = h('div', { class: 'tool-group panels' });
  toolbar.append(toolsBox, h('span', { class: 'tool-sep', 'aria-hidden': 'true' }), panelBtnBox);

  const root = h('div', { class: compact ? 'ws compact' : 'ws' }, header, menuEl, main, toolbar);

  // ---------- Ukuran bottom sheet ----------
  function maxSheetH(): number {
    const mainH = main.getBoundingClientRect().height;
    // layar pendek (HP landscape): kanvas boleh menyempit agar daftar di sheet tetap punya ruang gulir
    const reserve = window.innerHeight < 500 ? 64 : 140;
    return Math.max(SHEET_MIN, mainH - reserve);
  }
  /** Menerapkan tinggi yang diinginkan, dibatasi ruang yang tersedia (nilai keinginan tidak berubah). */
  function applySheetH() {
    // tanpa pilihan pengguna: sekitar separuh area kerja agar daftar punya ruang dan kanvas tetap terlihat
    // mode ringkas memberi lebih banyak ruang untuk pratinjau karakter
    const short = window.innerHeight < 500;
    const want = sheetH ?? (short ? 9999 : Math.min(520, Math.max(240, main.getBoundingClientRect().height * (compact ? 0.42 : 0.55))));
    const shown = Math.max(SHEET_MIN, Math.min(want, maxSheetH()));
    root.style.setProperty('--sheet-h', `${Math.round(shown)}px`);
  }
  function setSheetH(v: number, persist: boolean) {
    sheetH = Math.max(SHEET_MIN, Math.min(v, maxSheetH()));
    applySheetH();
    if (persist) writeSheetH(sheetH);
  }
  let dragStartY = 0;
  let dragStartH = 0;
  let dragMoved = false;
  handle.addEventListener('pointerdown', (e) => {
    handle.setPointerCapture(e.pointerId);
    dragStartY = e.clientY;
    dragStartH = sheet.getBoundingClientRect().height;
    dragMoved = false;
  });
  handle.addEventListener('pointermove', (e) => {
    if (!handle.hasPointerCapture(e.pointerId)) return;
    const dy = dragStartY - e.clientY;
    if (Math.abs(dy) > 4) dragMoved = true;
    setSheetH(dragStartH + dy, false);
  });
  const endDrag = (e: PointerEvent) => {
    if (!handle.hasPointerCapture(e.pointerId)) return;
    handle.releasePointerCapture(e.pointerId);
    if (dragMoved) {
      if (sheetH !== null) writeSheetH(sheetH);
    } else {
      // ketukan tanpa geser: siklus kecil -> sedang -> besar
      const max = maxSheetH();
      const steps = [SHEET_MIN + 40, Math.round(max * 0.5), max];
      const cur = sheet.getBoundingClientRect().height;
      const next = steps.find((s) => s > cur + 8) ?? steps[0];
      setSheetH(next, true);
    }
  };
  handle.addEventListener('pointerup', endDrag);
  handle.addEventListener('pointercancel', endDrag);
  handle.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSheetH(sheet.getBoundingClientRect().height + 40, true);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSheetH(sheet.getBoundingClientRect().height - 40, true);
    }
  });

  // ---------- Render panel ----------
  const byId = (id: string) => panels.find((p) => p.id === id);
  const sidePanels = (side: 'left' | 'right') => panels.filter((p) => sideOf(p) === side);

  function tabButtons(defs: PanelDef[], active: string, onPick: (id: string) => void): HTMLElement[] {
    return defs.map((p) => {
      const b = h(
        'button',
        {
          type: 'button',
          role: 'tab',
          class: 'tab',
          'aria-selected': String(p.id === active),
          'aria-label': p.label,
          onclick: () => onPick(p.id),
        },
        icon(p.icon, { size: 20 }),
        h('span', {}, p.label),
      );
      return b;
    });
  }

  function visibleIds(): string[] {
    if (wide) {
      const ids: string[] = [];
      if (!sideHidden.left && sideTab.left) ids.push(sideTab.left);
      if (!sideHidden.right && sideTab.right) ids.push(sideTab.right);
      return ids;
    }
    return sheetOpen && sheetTab ? [sheetTab] : [];
  }

  let lastShown = new Set<string>();

  function render() {
    if (disposed) return;
    root.classList.toggle('wide', wide);

    for (const p of panels) p.el.classList.add('panel');

    if (wide) {
      sheet.hidden = true;
      for (const side of ['left', 'right'] as const) {
        const defs = sidePanels(side);
        const box = side === 'left' ? leftSide : rightSide;
        const tabs = side === 'left' ? leftTabs : rightTabs;
        const body = side === 'left' ? leftBody : rightBody;
        box.hidden = defs.length === 0 || sideHidden[side];
        if (!defs.some((p) => p.id === sideTab[side])) sideTab[side] = defs[0]?.id ?? '';
        tabs.hidden = defs.length < 2;
        tabs.replaceChildren(
          ...tabButtons(defs, sideTab[side], (id) => {
            sideTab[side] = id;
            render();
          }),
        );
        const active = byId(sideTab[side]);
        body.replaceChildren(...(active && !box.hidden ? [active.el] : []));
      }
    } else {
      leftSide.hidden = true;
      rightSide.hidden = true;
      if (!byId(sheetTab)) sheetTab = panels[0]?.id ?? '';
      sheet.hidden = !sheetOpen || panels.length === 0;
      sheetTabs.replaceChildren(
        ...tabButtons(panels, sheetTab, (id) => {
          sheetTab = id;
          render();
        }),
      );
      const active = byId(sheetTab);
      sheetBody.replaceChildren(...(active && !sheet.hidden ? [active.el] : []));
      if (!sheet.hidden) applySheetH();
    }

    // tombol panel pada toolbar
    const vis = new Set(visibleIds());
    for (const b of panelBtnBox.querySelectorAll<HTMLElement>('[data-panel]')) {
      const id = b.getAttribute('data-panel')!;
      setPressed(b, id === SETTINGS_ID ? [...vis].some(isColumnOpen) : vis.has(id) && isColumnOpen(id));
    }

    const now = new Set(visibleIds().filter(isColumnOpen));
    for (const id of now) if (!lastShown.has(id)) shownCb?.(id);
    lastShown = now;
  }

  function isColumnOpen(id: string): boolean {
    const p = byId(id);
    if (!p) return false;
    if (wide) return !sideHidden[sideOf(p)] && sideTab[sideOf(p)] === id;
    return sheetOpen && sheetTab === id;
  }

  function togglePanel(id: string) {
    const p = byId(id);
    if (!p) return;
    if (wide) {
      const side = sideOf(p);
      if (isColumnOpen(id)) {
        sideHidden[side] = true;
      } else {
        sideHidden[side] = false;
        sideTab[side] = id;
      }
    } else if (isColumnOpen(id)) {
      sheetOpen = false;
    } else {
      sheetOpen = true;
      sheetTab = id;
    }
    render();
  }

  function openPanel(id: string) {
    const p = byId(id);
    if (!p) return;
    if (wide) {
      sideHidden[sideOf(p)] = false;
      sideTab[sideOf(p)] = id;
    } else {
      sheetOpen = true;
      sheetTab = id;
    }
    render();
  }

  /** Tombol "Pengaturan" (mode ringkas): membuka panel terakhir dipakai, atau menutup bila sudah terbuka. */
  function toggleSettings() {
    const anyOpen = panels.some((p) => isColumnOpen(p.id));
    if (anyOpen) {
      if (wide) sideHidden.right = true;
      else sheetOpen = false;
      render();
      return;
    }
    const last = wide ? sideTab.right : sheetTab;
    const id = byId(last) ? last : (panels[0]?.id ?? '');
    if (id) openPanel(id);
  }

  function closePanels() {
    sheetOpen = false;
    render();
  }

  function onMq() {
    wide = mq.matches;
    render();
  }
  mq.addEventListener('change', onMq);

  const ro = new ResizeObserver(() => {
    if (!wide && !sheet.hidden) applySheetH();
  });
  ro.observe(main);

  // ---------- API ----------
  return {
    el: root,
    canvasHost,
    setHeaderActions(nodes) {
      actions.replaceChildren(...nodes);
    },
    setTools(nodes) {
      toolsBox.replaceChildren(...nodes);
    },
    setPanels(defs) {
      panels = defs;
      if (compact) {
        const b = ibtn('sliders', 'Pengaturan', () => toggleSettings(), { cls: 'tool-btn', text: 'Pengaturan', pressed: false });
        b.setAttribute('data-panel', SETTINGS_ID);
        panelBtnBox.replaceChildren(b);
        render();
        return;
      }
      panelBtnBox.replaceChildren(
        ...defs.map((p) => {
          const b = ibtn(p.icon, p.label, () => togglePanel(p.id), { cls: 'tool-btn', text: p.label, pressed: false });
          b.setAttribute('data-panel', p.id);
          return b;
        }),
      );
      render();
    },
    setMenu(items) {
      menuEl.replaceChildren(
        ...items.map((it) => {
          const inner = [icon(it.icon, { size: 20 }), h('span', {}, it.label)];
          if (it.href) {
            return h('a', { class: 'menu-item', role: 'menuitem', href: it.href, onclick: () => closeMenu() }, ...inner);
          }
          return h(
            'button',
            {
              type: 'button',
              class: 'menu-item',
              role: 'menuitem',
              disabled: it.disabled,
              onclick: () => {
                closeMenu();
                it.onClick?.();
              },
            },
            ...inner,
          );
        }),
      );
    },
    setCanvasOverlay(nodes) {
      overlay.replaceChildren(...nodes);
    },
    openPanel,
    closePanels,
    isPanelVisible: (id) => isColumnOpen(id),
    onPanelShown(cb) {
      shownCb = cb;
    },
    setSave(state) {
      subtitle.className = `ws-save ${state}`;
      const label = state === 'saved' ? 'Tersimpan' : state === 'saving' ? 'Menyimpan' : 'Gagal menyimpan';
      const ic: IconName = state === 'saved' ? 'check' : state === 'saving' ? 'sync' : 'alert';
      subtitle.replaceChildren(icon(ic, { size: 14 }), h('span', {}, label));
    },
    toast(text, kind = 'info') {
      toastEl.textContent = text;
      toastEl.className = `ws-toast ${kind}`;
      toastEl.hidden = false;
      if (toastTimer) window.clearTimeout(toastTimer);
      toastTimer = window.setTimeout(() => {
        toastEl.hidden = true;
      }, kind === 'err' ? 7000 : 4500);
    },
    dispose() {
      disposed = true;
      mq.removeEventListener('change', onMq);
      ro.disconnect();
      document.removeEventListener('pointerdown', onDocPointer);
      document.removeEventListener('keydown', onKey);
      if (toastTimer) window.clearTimeout(toastTimer);
    },
  };
}
