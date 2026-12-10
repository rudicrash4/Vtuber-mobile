import { CATEGORIES, DEFAULT_CATEGORY, categoryLabel } from '../categories';
import { createStage } from '../canvasKit';
import type { View } from '../context';
import { MAX_PARTS_PER_ASSET } from '../db';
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
} from '../geometry';
import { History } from '../history';
import type { Part } from '../model';
import { checkerPattern, loadSheet, makeBandReader, readRegion, releaseSheets } from '../sheet';
import { DEFAULT_SLICE_OPTIONS, defaultPartName, detectPartsStreaming, opaqueBounds } from '../slicing';
import { Viewport, attachGestures } from '../viewport';

type Draft = Pick<Part, 'id' | 'name' | 'category' | 'x' | 'y' | 'w' | 'h'>;
type Mode = 'pilih' | 'gambar' | 'pecah-x' | 'pecah-y' | 'gabung';

type Drag =
  | { kind: 'move'; id: string; startWorld: Point; orig: Rect }
  | { kind: 'resize'; id: string; corner: Corner; orig: Rect }
  | { kind: 'draw'; start: Point; cur: Point }
  | null;

const HANDLE_HIT_PX = 22;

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
  const vp = new Viewport();
  let checker: CanvasPattern | null = null;

  // ---------- UI dasar ----------
  const msg = h('p', { class: 'msg', role: 'status', 'aria-live': 'polite' });
  const say = (text: string, kind: 'ok' | 'err' = 'ok') => {
    msg.textContent = text;
    msg.className = `msg ${kind}`;
  };
  const saveState = h('span', { class: 'muted small', role: 'status' }, 'Tersimpan ✓');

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
        if (!dirty) saveState.textContent = 'Tersimpan ✓';
      } catch (err) {
        saveState.textContent = 'Gagal menyimpan';
        say(err instanceof Error ? err.message : 'Gagal menyimpan bagian.', 'err');
      }
    });
    return saving;
  }

  function scheduleSave() {
    dirty = true;
    saveState.textContent = 'Menyimpan…';
    if (saveTimer !== undefined) window.clearTimeout(saveTimer);
    saveTimer = window.setTimeout(() => void flush(), 500);
  }
  ctx.onLeave(() => {
    void flush();
  });

  function commit(next: Draft[]) {
    drafts = next;
    // Tanpa perubahan nyata (mis. ketukan tanpa geser) tidak perlu riwayat/simpan.
    if (history.push(next)) scheduleSave();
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
  );
  stage.wrap.classList.add('tall');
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
              say('Kotak ditambahkan. Atur nama dan kategori di bawah.');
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
          syncUI();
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
    scheduleSave();
    syncUI();
  }

  // ---------- Komponen UI ----------
  const btnDetect = h('button', { class: 'btn primary', type: 'button', onclick: () => void runDetect() }, 'Deteksi otomatis');
  const btnUndo = h('button', { class: 'btn', type: 'button', 'aria-label': 'Urungkan', onclick: () => applyHistory(history.undo()) }, '↶ Undo');
  const btnRedo = h('button', { class: 'btn', type: 'button', 'aria-label': 'Ulangi', onclick: () => applyHistory(history.redo()) }, '↷ Redo');
  const btnFit = h('button', {
    class: 'btn',
    type: 'button',
    onclick: () => {
      const s = stage.size();
      vp.fit({ x: 0, y: 0, w: W, h: H }, s.w, s.h, 12);
      stage.invalidate();
    },
  }, 'Pas layar');

  const modes: Array<{ id: Mode; label: string; hint: string }> = [
    { id: 'pilih', label: 'Pilih', hint: 'Ketuk kotak untuk memilih. Seret badan kotak terpilih untuk memindah, seret sudut untuk mengubah ukuran. Seret area kosong untuk menggeser kanvas; cubit untuk zoom.' },
    { id: 'gambar', label: 'Gambar', hint: 'Seret di atas sheet untuk menggambar kotak baru. Gunakan dua jari untuk menggeser/zoom.' },
    { id: 'pecah-x', label: 'Pecah ┃', hint: 'Ketuk di dalam kotak terpilih untuk membelahnya dengan garis vertikal.' },
    { id: 'pecah-y', label: 'Pecah ━', hint: 'Ketuk di dalam kotak terpilih untuk membelahnya dengan garis horizontal.' },
    { id: 'gabung', label: 'Gabung', hint: 'Ketuk kotak lain untuk digabungkan ke kotak terpilih.' },
  ];
  const modeButtons = new Map<Mode, HTMLButtonElement>();
  const modeHint = h('p', { class: 'muted small' });
  const modeRow = h('div', { class: 'seg', role: 'group', 'aria-label': 'Mode alat' });
  for (const m of modes) {
    const b = h('button', {
      class: 'seg-btn',
      type: 'button',
      onclick: () => {
        mode = m.id;
        syncUI();
        stage.invalidate();
      },
    }, m.label);
    modeButtons.set(m.id, b);
    modeRow.append(b);
  }

  const btnTrim = h('button', { class: 'btn', type: 'button', onclick: trimSelected }, 'Rapatkan');
  const btnDelete = h('button', { class: 'btn danger', type: 'button', onclick: deleteSelected }, 'Hapus kotak');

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
  const selInfo = h('p', { class: 'muted small' });
  const selPanel = h(
    'section',
    { class: 'card stack' },
    h('h2', {}, 'Bagian terpilih'),
    h('label', { class: 'field' }, h('span', {}, 'Nama'), nameInput),
    h('label', { class: 'field' }, h('span', {}, 'Kategori'), catSelect),
    selInfo,
    h('div', { class: 'row wrap' }, btnTrim, btnDelete),
  );

  const listEl = h('div', { class: 'stack' });
  const countEl = h('h2', {});

  function syncUI() {
    btnUndo.disabled = !history.canUndo || busy;
    btnRedo.disabled = !history.canRedo || busy;
    btnDetect.disabled = busy;
    btnDetect.textContent = busy ? 'Mendeteksi…' : 'Deteksi otomatis';
    for (const m of modes) {
      const b = modeButtons.get(m.id)!;
      b.setAttribute('aria-pressed', String(mode === m.id));
      b.classList.toggle('on', mode === m.id);
    }
    modeHint.textContent = modes.find((m) => m.id === mode)!.hint;

    const sel = selected();
    selPanel.hidden = !sel;
    if (sel) {
      if (document.activeElement !== nameInput) nameInput.value = sel.name;
      catSelect.value = CATEGORIES.some((c) => c.id === sel.category) ? sel.category : DEFAULT_CATEGORY;
      selInfo.textContent = `Posisi ${sel.x},${sel.y} · ukuran ${sel.w}×${sel.h} px · kategori: ${categoryLabel(sel.category)}`;
    }

    countEl.textContent = `Daftar bagian (${drafts.length})`;
    if (drafts.length === 0) {
      listEl.replaceChildren(
        h('p', { class: 'muted' }, 'Belum ada bagian. Jalankan deteksi otomatis atau gambar kotak manual.'),
      );
    } else {
      listEl.replaceChildren(
        ...drafts.map((d, i) =>
          h(
            'button',
            {
              type: 'button',
              class: `list-row${d.id === selectedId ? ' on' : ''}`,
              onclick: () => {
                selectedId = d.id;
                mode = mode === 'gambar' ? 'pilih' : mode;
                syncUI();
              },
            },
            h('span', { class: 'idx' }, String(i + 1)),
            h('span', { class: 'grow' }, d.name),
            h('span', { class: 'muted small' }, `${categoryLabel(d.category)} · ${d.w}×${d.h}`),
          ),
        ),
      );
    }
    stage.invalidate();
  }

  syncUI();

  return h(
    'div',
    { class: 'stack' },
    h('a', { class: 'muted', href: '#/pustaka' }, '← Pustaka'),
    h('h1', {}, 'Slicer'),
    h('p', { class: 'muted' }, `${asset.name} · ${W}×${H} px · sumber asli tidak diubah`),
    h('div', { class: 'row wrap' }, btnDetect, btnUndo, btnRedo, btnFit),
    h(
      'details',
      { class: 'card' },
      h('summary', {}, 'Pengaturan deteksi'),
      h('div', { class: 'stack' }, optAlpha.el, optMin.el, optGap.el),
    ),
    modeRow,
    stage.wrap,
    h('div', { class: 'row between' }, modeHint, saveState),
    msg,
    selPanel,
    h('section', { class: 'card stack' }, countEl, listEl),
    h(
      'div',
      { class: 'row wrap' },
      h('a', { class: 'btn', href: '#/bagian' }, 'Kelola bagian'),
      h('a', { class: 'btn primary', href: '#/rakit' }, 'Rakit karakter'),
    ),
  );
};
