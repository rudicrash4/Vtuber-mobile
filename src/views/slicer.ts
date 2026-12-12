import { CATEGORIES, DEFAULT_CATEGORY, categoryLabel } from '../core/categories';
import { createStage } from '../canvasKit';
import type { View } from '../context';
import { MAX_PARTS_PER_ASSET } from '../storage/db';
import { emptyState, h } from '../dom';
import {
  clampRect,
  normalizeRect,
  pointInRect,
  resizeFromCorner,
  roundRect,
  splitRect,
  unionRects,
  type Corner,
  type Point,
  type Rect,
} from '../core/geometry';
import { History } from '../core/history';
import type { IconName } from '../icons';
import { ALL_CATEGORIES, filterSort, type PartSort } from '../listing';
import type { Part } from '../core/model';
import { checkerPattern, loadSheet, makeBandReader, partThumbnail, readRegion, releaseSheets } from '../sheet';
import { DEFAULT_SLICE_OPTIONS, defaultPartName, detectPartsStreaming, opaqueBounds } from '../core/slicing';
import { ibtn, lazyThumb, listToolbar, panelTitle, replaceKeepScroll, setPressed, tbtn } from '../ui';
import { Viewport } from '../core/viewport';
import { attachGestures } from '../gestures';
import { createWorkspace } from '../workspace';

type Draft = Pick<Part, 'id' | 'name' | 'category' | 'x' | 'y' | 'w' | 'h'>;
type Mode = 'pilih' | 'gambar' | 'pecah-x' | 'pecah-y' | 'gabung';
type SortKey = 'urut' | 'nama' | 'ukuran' | 'kategori';

type Drag =
  | { kind: 'move'; id: string; startWorld: Point; orig: Rect }
  | { kind: 'resize'; id: string; corner: Corner; orig: Rect }
  | { kind: 'draw'; start: Point; cur: Point }
  | null;

const HANDLE_HIT_PX = 24;

export const slicerView: View = async (ctx) => {
  const assetId = ctx.query.get('aset');
  const asset = assetId ? await ctx.store.getAsset(assetId) : undefined;
  if (!asset || asset.projectId !== ctx.getCurrentProjectId()) {
    return h(
      'div',
      { class: 'stack' },
      h('h1', {}, 'Slicer'),
      emptyState(
        'Sprite sheet tidak ditemukan',
        'Buka slicer dari halaman Pustaka dengan memilih sprite sheet.',
        h('a', { class: 'btn primary', href: '#/pustaka' }, 'Ke Pustaka'),
      ),
    );
  }

  const sheetName = asset.name;
  const sheetId = asset.id; // salinan non-undefined untuk dipakai di dalam deklarasi function
  const bitmap = await loadSheet(asset);
  ctx.onLeave(() => releaseSheets());
  const W = bitmap.width;
  const H = bitmap.height;

  const existing = await ctx.store.listPartsByAsset(asset.id);
  const createdAt = new Map(existing.map((p) => [p.id, p.createdAt]));
  const toDraft = (p: Part): Draft => ({
    id: p.id, name: p.name, category: p.category, x: p.x, y: p.y, w: p.w, h: p.h,
  });

  let drafts: Draft[] = existing.map(toDraft);
  const history = new History<Draft[]>(drafts);
  let selectedId: string | null = null;
  let mode: Mode = 'pilih';
  let drag: Drag = null;
  let busy = false;
  let listDirty = true;
  const vp = new Viewport();
  let checker: CanvasPattern | null = null;

  const ws = createWorkspace({ title: `Slicer: ${asset.name}`, backHref: '#/pustaka', backLabel: 'Kembali ke Pustaka' });
  ctx.onLeave(() => ws.dispose());
  ws.setSave('saved');
  const say = (text: string, kind: 'ok' | 'err' | 'info' = 'ok') => ws.toast(text, kind);

  // ---------- Opsi deteksi ----------
  function rangeRow(label: string, min: number, max: number, value: number, unit = '') {
    const out = h('output', {}, `${value}${unit}`);
    const input = h('input', { type: 'range', min, max, step: 1, value, 'aria-label': label });
    input.addEventListener('input', () => {
      out.textContent = `${input.value}${unit}`;
    });
    return {
      el: h('label', { class: 'range-row' }, h('span', {}, label), input, out),
      get: () => Number(input.value),
    };
  }
  const optAlpha = rangeRow('Ambang alpha', 1, 100, DEFAULT_SLICE_OPTIONS.alphaThreshold);
  const optMin = rangeRow('Area minimum (piksel)', 1, 500, DEFAULT_SLICE_OPTIONS.minArea);
  const optGap = rangeRow('Gabungkan jarak ≤', 0, 40, DEFAULT_SLICE_OPTIONS.mergeGap, ' px');

  // ---------- Riwayat, simpan, dan sinkron UI ----------
  let saveTimer: number | undefined;
  let saving: Promise<void> = Promise.resolve();
  let dirty = false;

  const toParts = (list: Draft[]): Part[] =>
    list.map((d, i) => ({
      ...d,
      projectId: asset.projectId,
      assetId: asset.id,
      order: i,
      createdAt: createdAt.get(d.id) ?? Date.now(),
    }));

  function flush(): Promise<void> {
    if (saveTimer !== undefined) window.clearTimeout(saveTimer);
    saveTimer = undefined;
    if (!dirty) return saving;
    dirty = false;
    const snapshot = toParts(drafts);
    saving = saving.then(async () => {
      try {
        await ctx.store.replacePartsForAsset(sheetId, snapshot);
        for (const p of snapshot) if (!createdAt.has(p.id)) createdAt.set(p.id, p.createdAt);
        if (!dirty) ws.setSave('saved');
      } catch (err) {
        ws.setSave('error');
        say(err instanceof Error ? err.message : 'Gagal menyimpan bagian.', 'err');
      }
    });
    return saving;
  }

  function scheduleSave() {
    dirty = true;
    ws.setSave('saving');
    if (saveTimer !== undefined) window.clearTimeout(saveTimer);
    saveTimer = window.setTimeout(() => void flush(), 500);
  }
  ctx.onLeave(() => {
    void flush();
  });

  function commit(next: Draft[]) {
    drafts = next;
    // Tanpa perubahan nyata (mis. ketukan tanpa geser) tidak perlu riwayat/simpan.
    if (history.push(next)) {
      listDirty = true;
      scheduleSave();
    }
    syncUI();
  }

  const selected = () => drafts.find((d) => d.id === selectedId) ?? null;

  // ---------- Kanvas ----------
  const stage = createStage(
    (c, w, hh) => {
      c.fillStyle = '#14131d';
      c.fillRect(0, 0, w, hh);
      const tl = vp.worldToScreen({ x: 0, y: 0 });
      const sw = W * vp.scale;
      const sh = H * vp.scale;
      checker ??= checkerPattern(c);
      c.save();
      c.beginPath();
      c.rect(tl.x, tl.y, sw, sh);
      c.clip();
      if (checker) {
        c.fillStyle = checker;
        c.fillRect(tl.x, tl.y, sw, sh);
      }
      c.imageSmoothingEnabled = vp.scale < 1.5;
      c.drawImage(bitmap, tl.x, tl.y, sw, sh);
      c.restore();
      c.strokeStyle = 'rgba(255,255,255,.3)';
      c.lineWidth = 1;
      c.strokeRect(tl.x + 0.5, tl.y + 0.5, sw, sh);

      drafts.forEach((d, i) => {
        const p = vp.worldToScreen({ x: d.x, y: d.y });
        const rw = d.w * vp.scale;
        const rh = d.h * vp.scale;
        const isSel = d.id === selectedId;
        if (isSel) {
          c.fillStyle = 'rgba(167,139,250,.18)';
          c.fillRect(p.x, p.y, rw, rh);
        }
        c.lineWidth = isSel ? 2.5 : 1.5;
        c.strokeStyle = isSel ? '#a78bfa' : 'rgba(255,255,255,.8)';
        c.strokeRect(p.x + 0.5, p.y + 0.5, rw, rh);
        if (rw > 22 && rh > 16) {
          c.fillStyle = isSel ? '#a78bfa' : 'rgba(18,17,26,.85)';
          c.fillRect(p.x, p.y, 20, 14);
          c.fillStyle = isSel ? '#1a1033' : '#fff';
          c.font = '11px system-ui, sans-serif';
          c.textBaseline = 'middle';
          c.fillText(String(i + 1), p.x + 4, p.y + 7.5);
        }
      });

      if (drag?.kind === 'draw') {
        const r = normalizeRect(drag.start, drag.cur);
        const p = vp.worldToScreen({ x: r.x, y: r.y });
        c.setLineDash([6, 4]);
        c.strokeStyle = '#4ade80';
        c.lineWidth = 2;
        c.strokeRect(p.x, p.y, r.w * vp.scale, r.h * vp.scale);
        c.setLineDash([]);
      }

      const sel = selected();
      if (sel && mode === 'pilih') {
        c.fillStyle = '#a78bfa';
        for (const pt of cornerPoints(sel)) {
          const s = vp.worldToScreen(pt.p);
          c.fillRect(s.x - 7, s.y - 7, 14, 14);
        }
      }
    },
    (w, hh) => {
      vp.fit({ x: 0, y: 0, w: W, h: H }, w, hh, 12);
    },
    (w, hh, pw, ph) => vp.panBy((w - pw) / 2, (hh - ph) / 2),
    vp,
  );
  ctx.onLeave(() => stage.dispose());

  function cornerPoints(r: Rect): Array<{ corner: Corner; p: Point }> {
    return [
      { corner: 'nw', p: { x: r.x, y: r.y } },
      { corner: 'ne', p: { x: r.x + r.w, y: r.y } },
      { corner: 'sw', p: { x: r.x, y: r.y + r.h } },
      { corner: 'se', p: { x: r.x + r.w, y: r.y + r.h } },
    ];
  }

  function hitCorner(screen: Point, r: Rect): Corner | null {
    let best: Corner | null = null;
    let bestDist = HANDLE_HIT_PX;
    for (const { corner, p } of cornerPoints(r)) {
      const s = vp.worldToScreen(p);
      const dist = Math.hypot(s.x - screen.x, s.y - screen.y);
      if (dist <= bestDist) {
        best = corner;
        bestDist = dist;
      }
    }
    return best;
  }

  /** Kotak terkecil yang memuat titik (agar bagian di dalam bagian lain tetap bisa dipilih). */
  function hitDraft(world: Point, exceptId?: string): Draft | null {
    let best: Draft | null = null;
    for (const d of drafts) {
      if (d.id === exceptId || !pointInRect(world, d)) continue;
      if (!best || d.w * d.h < best.w * best.h) best = d;
    }
    return best;
  }

  const patchDraft = (id: string, r: Rect) => {
    drafts = drafts.map((d) => (d.id === id ? { ...d, x: r.x, y: r.y, w: r.w, h: r.h } : d));
  };

  const detach = attachGestures(
    stage.canvas,
    vp,
    {
      onDragStart(screen) {
        const world = vp.screenToWorld(screen);
        if (mode === 'gambar') {
          drag = { kind: 'draw', start: world, cur: world };
          return true;
        }
        const sel = selected();
        if (mode === 'pilih' && sel) {
          const corner = hitCorner(screen, sel);
          if (corner) {
            drag = { kind: 'resize', id: sel.id, corner, orig: { x: sel.x, y: sel.y, w: sel.w, h: sel.h } };
            return true;
          }
          if (pointInRect(world, sel)) {
            drag = { kind: 'move', id: sel.id, startWorld: world, orig: { x: sel.x, y: sel.y, w: sel.w, h: sel.h } };
            return true;
          }
        }
        return false;
      },
      onDragMove(screen) {
        if (!drag) return;
        const world = vp.screenToWorld(screen);
        if (drag.kind === 'draw') {
          drag.cur = world;
        } else if (drag.kind === 'move') {
          const dx = world.x - drag.startWorld.x;
          const dy = world.y - drag.startWorld.y;
          const x = Math.min(W - drag.orig.w, Math.max(0, Math.round(drag.orig.x + dx)));
          const y = Math.min(H - drag.orig.h, Math.max(0, Math.round(drag.orig.y + dy)));
          patchDraft(drag.id, { ...drag.orig, x, y });
        } else {
          const raw = roundRect(resizeFromCorner(drag.orig, drag.corner, world, 1));
          const clamped = clampRect(raw, W, H);
          if (clamped) patchDraft(drag.id, clamped);
        }
        stage.invalidate();
      },
      onDragEnd() {
        const current = drag;
        drag = null;
        if (!current) return;
        if (current.kind === 'draw') {
          const r = clampRect(roundRect(normalizeRect(current.start, current.cur)), W, H);
          if (r && r.w >= 2 && r.h >= 2) {
            if (drafts.length >= MAX_PARTS_PER_ASSET) {
              say(`Batas ${MAX_PARTS_PER_ASSET} bagian per sprite sheet tercapai.`, 'err');
            } else {
              const d: Draft = {
                id: crypto.randomUUID(),
                name: defaultPartName(drafts.length),
                category: DEFAULT_CATEGORY,
                ...r,
              };
              selectedId = d.id;
              commit([...drafts, d]);
              say('Kotak ditambahkan. Atur nama dan kategori di panel Properti.');
            }
          }
        } else {
          commit(drafts); // posisi/ukuran final
        }
        stage.invalidate();
      },
      onDragCancel() {
        drag = null;
        drafts = history.current;
        stage.invalidate();
      },
      onTap(screen) {
        const world = vp.screenToWorld(screen);
        const sel = selected();
        if (mode === 'pilih') {
          selectedId = hitDraft(world)?.id ?? null;
          syncUI(true);
        } else if ((mode === 'pecah-x' || mode === 'pecah-y') && sel) {
          const parts = splitRect(sel, mode === 'pecah-x' ? 'x' : 'y', mode === 'pecah-x' ? world.x : world.y);
          if (!parts) {
            say('Garis potong harus berada di dalam kotak terpilih.', 'err');
            return;
          }
          const second: Draft = {
            ...sel,
            ...parts[1],
            id: crypto.randomUUID(),
            name: `${sel.name}-2`.slice(0, 80),
          };
          const next: Draft[] = [];
          for (const d of drafts) {
            if (d.id === sel.id) next.push({ ...d, ...parts[0] }, second);
            else next.push(d);
          }
          commit(next);
          say('Kotak dipecah menjadi dua.');
        } else if (mode === 'gabung' && sel) {
          const other = hitDraft(world, sel.id);
          if (!other) {
            say('Ketuk kotak lain untuk digabungkan dengan kotak terpilih.', 'err');
            return;
          }
          const u = unionRects(sel, other);
          commit(
            drafts
              .filter((d) => d.id !== other.id)
              .map((d) => (d.id === sel.id ? { ...d, ...u } : d)),
          );
          say('Dua kotak digabung.');
        } else if (mode !== 'gambar') {
          say('Pilih satu kotak terlebih dahulu dengan mode Pilih.', 'err');
        }
      },
    },
    () => stage.invalidate(),
  );
  ctx.onLeave(detach);

  // ---------- Aksi ----------
  async function runDetect() {
    if (busy) return;
    if (
      drafts.length > 0 &&
      !window.confirm(
        `Deteksi otomatis akan mengganti ${drafts.length} bagian yang ada. Layer rakitan yang memakainya akan ikut terhapus. Lanjutkan?`,
      )
    ) {
      return;
    }
    busy = true;
    syncUI();
    try {
      const found = await detectPartsStreaming(
        W,
        H,
        makeBandReader(bitmap),
        { alphaThreshold: optAlpha.get(), minArea: optMin.get(), mergeGap: optGap.get() },
        (f) => say(`Mendeteksi… ${Math.round(f * 100)}%`),
      );
      if (found.length > MAX_PARTS_PER_ASSET) {
        say(
          `Ditemukan ${found.length} area, melebihi batas ${MAX_PARTS_PER_ASSET}. Naikkan area minimum atau jarak gabung lalu coba lagi.`,
          'err',
        );
        return;
      }
      selectedId = null;
      commit(
        found.map((c, i) => ({
          id: crypto.randomUUID(),
          name: defaultPartName(i),
          category: DEFAULT_CATEGORY,
          x: c.x,
          y: c.y,
          w: c.w,
          h: c.h,
        })),
      );
      say(
        found.length === 0
          ? 'Tidak ada bagian solid ditemukan. Coba turunkan ambang alpha atau area minimum.'
          : `${found.length} bagian ditemukan. Periksa hasilnya; bagian yang menyatu dapat dipecah atau digambar manual.`,
      );
    } catch (err) {
      say(err instanceof Error ? err.message : 'Deteksi gagal.', 'err');
    } finally {
      busy = false;
      syncUI();
    }
  }

  function trimSelected() {
    const sel = selected();
    if (!sel) return;
    const data = readRegion(bitmap, sel);
    const b = opaqueBounds(data.data, sel.w, sel.h, optAlpha.get());
    if (!b) {
      say('Tidak ada piksel solid di dalam kotak ini.', 'err');
      return;
    }
    commit(drafts.map((d) => (d.id === sel.id ? { ...d, x: sel.x + b.x, y: sel.y + b.y, w: b.w, h: b.h } : d)));
    say('Kotak dirapatkan ke piksel solid.');
  }

  function deleteSelected() {
    const sel = selected();
    if (!sel) return;
    selectedId = null;
    commit(drafts.filter((d) => d.id !== sel.id));
    say('Bagian dihapus (dapat dibatalkan dengan Undo).');
  }

  function applyHistory(state: Draft[] | null) {
    if (!state) return;
    drafts = state;
    if (selectedId && !drafts.some((d) => d.id === selectedId)) selectedId = null;
    listDirty = true;
    scheduleSave();
    syncUI();
  }

  // ---------- Komponen UI ----------
  const btnUndo = ibtn('undo', 'Urungkan (Undo)', () => applyHistory(history.undo()));
  const btnRedo = ibtn('redo', 'Ulangi (Redo)', () => applyHistory(history.redo()));
  ws.setHeaderActions([btnUndo, btnRedo]);

  function fitView() {
    const s = stage.size();
    vp.fit({ x: 0, y: 0, w: W, h: H }, s.w, s.h, 12);
    stage.invalidate();
  }
  ws.setMenu([
    { icon: 'fit', label: 'Pas layar', onClick: fitView },
    { icon: 'list', label: 'Kelola semua bagian', href: '#/bagian' },
    { icon: 'layers', label: 'Rakit karakter', href: '#/rakit' },
    { icon: 'image', label: 'Pustaka', href: '#/pustaka' },
  ]);
  ws.setCanvasOverlay([ibtn('fit', 'Pas layar', fitView)]);
  ws.canvasHost.append(stage.wrap);

  const modes: Array<{ id: Mode; icon: IconName; text: string; label: string; hint: string }> = [
    { id: 'pilih', icon: 'cursor', text: 'Pilih', label: 'Pilih dan ubah kotak', hint: 'Ketuk kotak untuk memilih. Seret badan kotak terpilih untuk memindah, seret sudut untuk mengubah ukuran. Seret area kosong untuk menggeser kanvas; cubit untuk zoom.' },
    { id: 'gambar', icon: 'box-plus', text: 'Gambar', label: 'Gambar kotak baru', hint: 'Seret di atas sheet untuk menggambar kotak baru. Gunakan dua jari untuk menggeser dan zoom.' },
    { id: 'pecah-x', icon: 'split-v', text: 'Tegak', label: 'Pecah dengan garis tegak', hint: 'Ketuk di dalam kotak terpilih untuk membelahnya dengan garis tegak (kiri dan kanan).' },
    { id: 'pecah-y', icon: 'split-h', text: 'Datar', label: 'Pecah dengan garis datar', hint: 'Ketuk di dalam kotak terpilih untuk membelahnya dengan garis datar (atas dan bawah).' },
    { id: 'gabung', icon: 'merge', text: 'Gabung', label: 'Gabungkan dua kotak', hint: 'Pilih satu kotak, lalu ketuk kotak lain untuk digabungkan ke kotak terpilih.' },
  ];
  const modeBtns = new Map<Mode, HTMLButtonElement>();
  function setMode(m: Mode) {
    mode = m;
    const def = modes.find((x) => x.id === m)!;
    say(def.hint, 'info');
    syncUI();
  }
  for (const m of modes) {
    modeBtns.set(m.id, ibtn(m.icon, m.label, () => setMode(m.id), { cls: 'tool-btn', text: m.text, pressed: m.id === mode }));
  }
  ws.setTools([...modeBtns.values()]);

  // ---------- Panel Bagian ----------
  let query = '';
  let catFilter = ALL_CATEGORIES;
  let sortKey: PartSort = 'urut';

  const btnDetect = tbtn('wand', 'Deteksi otomatis', () => void runDetect(), 'primary');
  const catSelectFilter = h(
    'select',
    { 'aria-label': 'Filter kategori' },
    h('option', { value: ALL_CATEGORIES }, 'Semua kategori'),
    ...CATEGORIES.map((c) => h('option', { value: c.id }, c.label)),
  );
  const sortSelect = h(
    'select',
    { 'aria-label': 'Urutkan daftar' },
    h('option', { value: 'urut' }, 'Urutan baca'),
    h('option', { value: 'nama' }, 'Nama A-Z'),
    h('option', { value: 'ukuran' }, 'Ukuran terbesar'),
    h('option', { value: 'kategori' }, 'Kategori'),
  );
  const bar = listToolbar({
    placeholder: 'Cari bagian',
    onSearch: (v) => {
      query = v;
      listDirty = true;
      syncUI();
    },
    filters: [catSelectFilter, sortSelect],
    actions: [
      ibtn('wand', 'Deteksi otomatis', () => void runDetect(), { cls: 'detect-btn' }),
    ],
  });
  const updateFilterDot = () => bar.setFilterActive(catFilter !== ALL_CATEGORIES || sortKey !== 'urut');
  catSelectFilter.addEventListener('change', () => {
    catFilter = catSelectFilter.value;
    updateFilterDot();
    listDirty = true;
    syncUI();
  });
  sortSelect.addEventListener('change', () => {
    sortKey = sortSelect.value as SortKey;
    updateFilterDot();
    listDirty = true;
    syncUI();
  });
  const countEl = h('p', { class: 'list-meta', role: 'status' });
  const listEl = h('div', { class: 'panel-scroll', role: 'list', 'aria-label': 'Daftar bagian' });
  const rowEls = new Map<string, HTMLElement>();
  const settingsBox = h(
    'details',
    { class: 'card' },
    h('summary', {}, 'Pengaturan deteksi otomatis'),
    h('div', { class: 'stack' }, optAlpha.el, optMin.el, optGap.el, btnDetect),
  );

  const partsPanel = h('div', { class: 'panel' }, bar.el, listEl);

  function centerOn(d: Rect) {
    const s = stage.size();
    const a = vp.worldToScreen({ x: d.x, y: d.y });
    const b = vp.worldToScreen({ x: d.x + d.w, y: d.y + d.h });
    if (a.x >= 0 && a.y >= 0 && b.x <= s.w && b.y <= s.h) return;
    const c = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    vp.panBy(s.w / 2 - c.x, s.h / 2 - c.y);
    stage.invalidate();
  }

  function selectFromList(id: string) {
    selectedId = id;
    if (mode === 'gambar') mode = 'pilih';
    const d = selected();
    if (d) centerOn(d);
    syncUI();
  }

  function deleteById(id: string) {
    if (selectedId === id) selectedId = null;
    commit(drafts.filter((d) => d.id !== id));
    say('Bagian dihapus (dapat dibatalkan dengan Undo).');
  }

  function renameFromList(id: string) {
    selectFromList(id);
    ws.openPanel('properti');
    window.setTimeout(() => nameInput.focus(), 50);
  }

  function renderList() {
    listDirty = false;
    rowEls.clear();
    const order = new Map(drafts.map((d, i) => [d.id, i + 1]));
    const view = filterSort(drafts, { query, category: catFilter, sort: sortKey });
    countEl.textContent =
      view.length === drafts.length ? `${drafts.length} bagian` : `${view.length} dari ${drafts.length} bagian`;
    const head: Node[] = [countEl, settingsBox];
    if (drafts.length === 0) {
      replaceKeepScroll(listEl, [
        ...head,
        h('p', { class: 'empty-note' }, 'Belum ada bagian. Jalankan deteksi otomatis atau gambar kotak manual dengan alat Gambar.'),
        tbtn('wand', 'Deteksi otomatis', () => void runDetect(), 'primary'),
      ]);
      return;
    }
    if (view.length === 0) {
      replaceKeepScroll(listEl, [...head, h('p', { class: 'empty-note' }, 'Tidak ada bagian yang cocok dengan pencarian atau filter.')]);
      return;
    }
    replaceKeepScroll(listEl, [
      ...head,
      ...view.map((d) => {
        const thumb = h('div', { class: 'thumb tiny' });
        lazyThumb(thumb, () => partThumbnail(bitmap, d, 36), listEl);
        const row = h(
          'div',
          { class: 'item', role: 'listitem', 'data-id': d.id },
          thumb,
          h(
            'button',
            { type: 'button', class: 'main', 'aria-label': `Pilih ${d.name}`, onclick: () => selectFromList(d.id) },
            h('span', { class: 'name' }, d.name),
            h('span', { class: 'sub' }, `#${order.get(d.id)} · ${categoryLabel(d.category)} · ${d.w}×${d.h}`),
          ),
          ibtn('pencil', `Ubah nama ${d.name}`, () => renameFromList(d.id), { cls: 'sm' }),
          ibtn('trash', `Hapus ${d.name}`, () => deleteById(d.id), { cls: 'sm danger' }),
        );
        rowEls.set(d.id, row);
        return row;
      }),
    ]);
  }

  function markSelection(scroll: boolean) {
    for (const [id, row] of rowEls) {
      const on = id === selectedId;
      row.classList.toggle('on', on);
      if (on) row.setAttribute('aria-current', 'true');
      else row.removeAttribute('aria-current');
    }
    if (scroll && selectedId && ws.isPanelVisible('bagian')) {
      rowEls.get(selectedId)?.scrollIntoView({ block: 'nearest' });
    }
  }

  // ---------- Panel Properti ----------
  const nameInput = h('input', { type: 'text', maxlength: 80, 'aria-label': 'Nama bagian', autocomplete: 'off' });
  nameInput.addEventListener('change', () => {
    const sel = selected();
    if (!sel) return;
    const name = nameInput.value.trim().replace(/\s+/g, ' ');
    if (!name) {
      nameInput.value = sel.name;
      say('Nama bagian tidak boleh kosong.', 'err');
      return;
    }
    commit(drafts.map((d) => (d.id === sel.id ? { ...d, name } : d)));
  });
  const catSelect = h(
    'select',
    { 'aria-label': 'Kategori bagian' },
    ...CATEGORIES.map((c) => h('option', { value: c.id }, c.label)),
  );
  catSelect.addEventListener('change', () => {
    const sel = selected();
    if (!sel) return;
    commit(drafts.map((d) => (d.id === sel.id ? { ...d, category: catSelect.value } : d)));
  });

  const rectInputs = new Map<keyof Rect, HTMLInputElement>();
  function rectField(label: string, key: keyof Rect): HTMLElement {
    const input = h('input', { type: 'number', step: 1, inputmode: 'numeric', 'aria-label': label });
    input.addEventListener('change', () => {
      const sel = selected();
      if (!sel) return;
      const v = Math.round(parseFloat(input.value));
      const next = clampRect(roundRect({ x: sel.x, y: sel.y, w: sel.w, h: sel.h, [key]: v }), W, H);
      if (!Number.isFinite(v) || !next || next.w < 1 || next.h < 1) {
        say(`${label}: nilai tidak valid (harus di dalam sheet ${W}×${H}).`, 'err');
        syncUI();
        return;
      }
      commit(drafts.map((d) => (d.id === sel.id ? { ...d, ...next } : d)));
    });
    rectInputs.set(key, input);
    return h('label', { class: 'field' }, h('span', {}, label), input);
  }

  const selBox = h(
    'div',
    { class: 'insp' },
    h('label', { class: 'field' }, h('span', {}, 'Nama'), nameInput),
    h('label', { class: 'field' }, h('span', {}, 'Kategori (slot)'), catSelect),
    h('div', { class: 'fields' }, rectField('X', 'x'), rectField('Y', 'y'), rectField('Lebar', 'w'), rectField('Tinggi', 'h')),
    panelTitle('Aksi cepat'),
    h(
      'div',
      { class: 'btn-grid' },
      ibtn('crop', 'Rapatkan kotak ke piksel solid', trimSelected, { text: 'Rapatkan' }),
      ibtn('split-v', 'Pecah dengan garis tegak', () => setMode('pecah-x'), { text: 'Pecah tegak' }),
      ibtn('split-h', 'Pecah dengan garis datar', () => setMode('pecah-y'), { text: 'Pecah datar' }),
      ibtn('merge', 'Gabungkan dengan kotak lain', () => setMode('gabung'), { text: 'Gabung' }),
      ibtn('pencil', 'Fokus ke kolom nama', () => nameInput.focus(), { text: 'Ubah nama' }),
      ibtn('trash', 'Hapus bagian terpilih', deleteSelected, { text: 'Hapus', cls: 'danger' }),
    ),
  );
  const noneNote = h('p', { class: 'empty-note' }, 'Belum ada bagian terpilih. Ketuk kotak di kanvas atau pilih dari daftar Bagian.');
  const summary = h('p', { class: 'muted small' });
  const inspPanel = h(
    'div',
    { class: 'panel' },
    h('div', { class: 'panel-scroll' }, noneNote, selBox, summary, h(
      'div',
      { class: 'row wrap' },
      h('a', { class: 'btn', href: '#/bagian' }, 'Kelola bagian'),
      h('a', { class: 'btn primary', href: '#/rakit' }, 'Rakit karakter'),
    )),
  );

  function renderInspector() {
    const sel = selected();
    noneNote.hidden = !!sel;
    selBox.hidden = !sel;
    summary.textContent = `${sheetName} · ${W}×${H} px · ${drafts.length} bagian · sumber asli tidak diubah`;
    if (!sel) return;
    if (document.activeElement !== nameInput) nameInput.value = sel.name;
    catSelect.value = CATEGORIES.some((c) => c.id === sel.category) ? sel.category : DEFAULT_CATEGORY;
    for (const [key, input] of rectInputs) {
      if (document.activeElement !== input) input.value = String(sel[key]);
    }
  }

  function syncUI(scrollList = false) {
    btnUndo.disabled = !history.canUndo || busy;
    btnRedo.disabled = !history.canRedo || busy;
    btnDetect.disabled = busy;
    const label = btnDetect.querySelector('span');
    if (label) label.textContent = busy ? 'Mendeteksi…' : 'Deteksi otomatis';
    for (const b of document.querySelectorAll<HTMLButtonElement>('.detect-btn')) b.disabled = busy;
    for (const m of modes) setPressed(modeBtns.get(m.id)!, mode === m.id);
    if (listDirty) renderList();
    markSelection(scrollList);
    renderInspector();
    stage.invalidate();
  }

  ws.setPanels([
    { id: 'bagian', label: 'Bagian', icon: 'list', side: 'left', el: partsPanel },
    { id: 'properti', label: 'Properti', icon: 'sliders', side: 'right', el: inspPanel },
  ]);
  ws.onPanelShown((id) => {
    if (id === 'bagian') markSelection(true);
  });
  syncUI();
  if (drafts.length === 0) ws.openPanel('bagian');

  return ws.el;
};
