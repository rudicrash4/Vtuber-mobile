import {
  alignLayers,
  clampScale,
  dropEmptyGroups,
  expandSelection,
  groupLayers,
  insertByZ,
  moveLayerToIndex,
  moveLayers,
  reorderLayer,
  repivot,
  setGroupVisible,
  transformOf,
  ungroupLayers,
} from '../core/assemblyOps';
import { CATEGORIES, categoryLabel, categoryZ } from '../core/categories';
import { createStage } from '../canvasKit';
import type { View } from '../context';
import { emptyState, h } from '../dom';
import {
  hitTestLayer,
  layerBounds,
  layerCorners,
  localToWorld,
  unionRects,
  worldToLocal,
  type AlignMode,
  type Point,
  type Rect,
} from '../core/geometry';
import { History } from '../core/history';
import { icon, type IconName } from '../icons';
import { ALL_CATEGORIES, filterSort, matchesLayerFilter, matchesQuery, type LayerFilter, type PartSort } from '../listing';
import { newLayerFromPart, type Layer, type LayerGroup, type Part } from '../core/model';
import { suggestPlacement } from '../core/placement';
import { alphaAt, loadSheet, partThumbnail, releaseSheets } from '../sheet';
import { ibtn, lazyThumb, listToolbar, panelTitle, replaceKeepScroll, setPressed } from '../ui';
import { Viewport } from '../core/viewport';
import { attachGestures } from '../gestures';
import { createWorkspace } from '../workspace';

interface State {
  layers: Layer[];
  groups: LayerGroup[];
}
type Tool = 'pilih' | 'pivot';

type Drag =
  | { kind: 'move'; startWorld: Point; ids: Set<string>; orig: Layer[] }
  | { kind: 'rotate'; id: string; pivotS: Point }
  | { kind: 'scale'; id: string; pivotS: Point; startDist: number; sx: number; sy: number }
  | { kind: 'pivot'; id: string; orig: Layer }
  | null;

const HANDLE_HIT_PX = 24;
const ALPHA_HIT = 8;

export const assemblyView: View = async (ctx) => {
  const projectId = ctx.getCurrentProjectId();
  const project = projectId ? await ctx.store.getProject(projectId) : undefined;
  if (!projectId || !project) {
    return h(
      'div',
      { class: 'stack' },
      h('h1', {}, 'Rakit karakter'),
      emptyState(
        'Belum ada proyek aktif',
        'Pilih atau buat proyek terlebih dahulu.',
        h('a', { class: 'btn primary', href: '#/proyek' }, 'Ke halaman Proyek'),
      ),
    );
  }

  const parts = await ctx.store.listParts(projectId);
  if (parts.length === 0) {
    return h(
      'div',
      { class: 'stack' },
      h('h1', {}, 'Rakit karakter'),
      emptyState(
        'Belum ada bagian untuk dirakit',
        'Impor sprite sheet di Pustaka, lalu lakukan slicing untuk membuat bagian karakter.',
        h('a', { class: 'btn primary', href: '#/pustaka' }, 'Ke Pustaka'),
      ),
    );
  }

  const partById = new Map<string, Part>(parts.map((p) => [p.id, p]));
  const assets = await ctx.store.listAssets(projectId);
  const bitmaps = new Map<string, ImageBitmap>();
  for (const a of assets) {
    if (parts.some((p) => p.assetId === a.id)) bitmaps.set(a.id, await loadSheet(a));
  }
  ctx.onLeave(() => releaseSheets());

  const saved = await ctx.store.getAssembly(projectId);
  let state: State = {
    layers: (saved?.layers ?? []).filter((l) => partById.has(l.partId)),
    groups: saved?.groups ?? [],
  };
  const history = new History<State>(state);
  let selected = new Set<string>();
  let primary: string | null = null;
  let tool: Tool = 'pilih';
  let multi = false;
  let listDirty = true;
  let lastPrimary: string | null = null;
  let drag: Drag = null;
  const vp = new Viewport();

  const ws = createWorkspace({ title: `Rakit: ${project.name}`, backHref: '#/', backLabel: 'Kembali ke Beranda' });
  ctx.onLeave(() => ws.dispose());
  ws.setSave('saved');
  const say = (text: string, kind: 'ok' | 'err' | 'info' = 'ok') => ws.toast(text, kind);

  // ---------- Pembantu data ----------
  const sizeOfLayer = (l: Layer) => {
    const p = partById.get(l.partId);
    return p ? { w: p.w, h: p.h } : undefined;
  };
  const layerById = (id: string | null) => (id ? state.layers.find((l) => l.id === id) : undefined);
  const primaryLayer = () => layerById(primary);
  const partName = (l: Layer) => partById.get(l.partId)?.name ?? '(hilang)';

  // ---------- Simpan otomatis ----------
  let saveTimer: number | undefined;
  let saving: Promise<void> = Promise.resolve();
  let dirty = false;

  function flush(): Promise<void> {
    if (saveTimer !== undefined) window.clearTimeout(saveTimer);
    saveTimer = undefined;
    if (!dirty) return saving;
    dirty = false;
    const snapshot: State = JSON.parse(JSON.stringify(state));
    saving = saving.then(async () => {
      try {
        await ctx.store.saveAssembly({
          projectId: project!.id,
          layers: snapshot.layers,
          groups: snapshot.groups,
          updatedAt: Date.now(),
        });
        if (!dirty) ws.setSave('saved');
      } catch (err) {
        ws.setSave('error');
        say(err instanceof Error ? err.message : 'Gagal menyimpan rakitan.', 'err');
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

  function commit(next: State) {
    state = next;
    selected = new Set([...selected].filter((id) => state.layers.some((l) => l.id === id)));
    if (primary && !selected.has(primary)) primary = [...selected].pop() ?? null;
    if (history.push(next)) {
      listDirty = true;
      scheduleSave();
    }
    syncUI();
  }

  const updateLayer = (id: string, patch: Partial<Layer>) =>
    commit({ ...state, layers: state.layers.map((l) => (l.id === id ? { ...l, ...patch } : l)) });

  // ---------- Kanvas ----------
  function geometryFor(layer: Layer) {
    const size = sizeOfLayer(layer)!;
    const t = transformOf(layer, size);
    const toS = (lx: number, ly: number) => vp.worldToScreen(localToWorld(t, lx, ly));
    const topS = toS(size.w / 2, 0);
    const centerS = toS(size.w / 2, size.h / 2);
    let dx = topS.x - centerS.x;
    let dy = topS.y - centerS.y;
    const len = Math.hypot(dx, dy) || 1;
    dx /= len;
    dy /= len;
    return {
      t,
      pivotS: vp.worldToScreen({ x: layer.x, y: layer.y }),
      rotateS: { x: topS.x + dx * 34, y: topS.y + dy * 34 },
      topS,
      scaleS: toS(size.w, size.h),
      corners: layerCorners(t).map((p) => vp.worldToScreen(p)),
    };
  }

  const stage = createStage(
    (c, w, hh) => {
      c.fillStyle = '#14131d';
      c.fillRect(0, 0, w, hh);
      const o = vp.worldToScreen({ x: 0, y: 0 });
      c.strokeStyle = 'rgba(255,255,255,.12)';
      c.lineWidth = 1;
      c.beginPath();
      c.moveTo(0, Math.round(o.y) + 0.5);
      c.lineTo(w, Math.round(o.y) + 0.5);
      c.moveTo(Math.round(o.x) + 0.5, 0);
      c.lineTo(Math.round(o.x) + 0.5, hh);
      c.stroke();

      for (const l of state.layers) {
        if (!l.visible) continue;
        const part = partById.get(l.partId);
        const bmp = part && bitmaps.get(part.assetId);
        if (!part || !bmp) continue;
        c.save();
        c.globalAlpha = l.opacity;
        c.translate(vp.tx + l.x * vp.scale, vp.ty + l.y * vp.scale);
        c.rotate(l.rotation);
        c.scale(vp.scale * l.scaleX, vp.scale * l.scaleY);
        c.imageSmoothingEnabled = true;
        c.drawImage(bmp, part.x, part.y, part.w, part.h, -l.pivotX, -l.pivotY, part.w, part.h);
        c.restore();
      }

      for (const id of selected) {
        const l = layerById(id);
        if (!l || !sizeOfLayer(l)) continue;
        const g = geometryFor(l);
        c.beginPath();
        g.corners.forEach((p, i) => (i === 0 ? c.moveTo(p.x, p.y) : c.lineTo(p.x, p.y)));
        c.closePath();
        c.lineWidth = id === primary ? 2 : 1.5;
        c.setLineDash(id === primary ? [] : [5, 4]);
        c.strokeStyle = l.locked ? '#fbbf24' : '#a78bfa';
        c.stroke();
        c.setLineDash([]);
      }

      const pl = primaryLayer();
      if (pl && sizeOfLayer(pl)) {
        const g = geometryFor(pl);
        // pivot
        c.strokeStyle = '#4ade80';
        c.lineWidth = 2;
        c.beginPath();
        c.arc(g.pivotS.x, g.pivotS.y, 7, 0, Math.PI * 2);
        c.moveTo(g.pivotS.x - 12, g.pivotS.y);
        c.lineTo(g.pivotS.x + 12, g.pivotS.y);
        c.moveTo(g.pivotS.x, g.pivotS.y - 12);
        c.lineTo(g.pivotS.x, g.pivotS.y + 12);
        c.stroke();
        if (tool === 'pilih' && !pl.locked) {
          c.strokeStyle = '#a78bfa';
          c.lineWidth = 1.5;
          c.beginPath();
          c.moveTo(g.topS.x, g.topS.y);
          c.lineTo(g.rotateS.x, g.rotateS.y);
          c.stroke();
          c.fillStyle = '#a78bfa';
          c.beginPath();
          c.arc(g.rotateS.x, g.rotateS.y, 9, 0, Math.PI * 2);
          c.fill();
          c.fillRect(g.scaleS.x - 8, g.scaleS.y - 8, 16, 16);
        }
      }
    },
    (w, hh) => fitView(w, hh),
    (w, hh, pw, ph) => vp.panBy((w - pw) / 2, (hh - ph) / 2),
    vp,
  );
  ctx.onLeave(() => stage.dispose());

  function contentBounds(): Rect {
    let r: Rect | null = null;
    for (const l of state.layers) {
      const size = sizeOfLayer(l);
      if (!l.visible || !size) continue;
      const b = layerBounds(transformOf(l, size));
      r = r ? unionRects(r, b) : b;
    }
    return r ?? { x: -300, y: -300, w: 600, h: 600 };
  }
  function fitView(w?: number, hh?: number) {
    const s = stage.size();
    vp.fit(contentBounds(), w ?? s.w, hh ?? s.h, 24);
    stage.invalidate();
  }

  /** Layer teratas di titik dunia: utamakan piksel tidak transparan, cadangan kotak pembatas. */
  function hitLayer(world: Point): Layer | null {
    const boxHits: Layer[] = [];
    for (let i = state.layers.length - 1; i >= 0; i--) {
      const l = state.layers[i];
      const part = partById.get(l.partId);
      if (!l.visible || !part) continue;
      const t = transformOf(l, part);
      if (!hitTestLayer(t, world)) continue;
      boxHits.push(l);
      const local = worldToLocal(t, world.x, world.y);
      const bmp = bitmaps.get(part.assetId);
      if (local && bmp && alphaAt(bmp, part.x + local.x, part.y + local.y) > ALPHA_HIT) return l;
    }
    return boxHits[0] ?? null;
  }

  const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

  const detach = attachGestures(
    stage.canvas,
    vp,
    {
      onDragStart(screen) {
        const world = vp.screenToWorld(screen);
        const pl = primaryLayer();
        if (pl && sizeOfLayer(pl) && !pl.locked) {
          if (tool === 'pivot') {
            drag = { kind: 'pivot', id: pl.id, orig: pl };
            return true;
          }
          const g = geometryFor(pl);
          if (dist(screen, g.rotateS) <= HANDLE_HIT_PX) {
            drag = { kind: 'rotate', id: pl.id, pivotS: g.pivotS };
            return true;
          }
          if (dist(screen, g.scaleS) <= HANDLE_HIT_PX) {
            drag = {
              kind: 'scale',
              id: pl.id,
              pivotS: g.pivotS,
              startDist: Math.max(1, dist(screen, g.pivotS)),
              sx: pl.scaleX,
              sy: pl.scaleY,
            };
            return true;
          }
        }
        if (tool !== 'pilih') return false;
        const hit = hitLayer(world);
        if (!hit || hit.locked) return false;
        if (!selected.has(hit.id)) {
          selected = multi ? new Set([...selected, hit.id]) : new Set([hit.id]);
          primary = hit.id;
          syncUI();
        } else {
          primary = hit.id;
        }
        drag = {
          kind: 'move',
          startWorld: world,
          ids: expandSelection(state.layers, selected),
          orig: state.layers,
        };
        return true;
      },
      onDragMove(screen) {
        if (!drag) return;
        const world = vp.screenToWorld(screen);
        if (drag.kind === 'move') {
          state = {
            ...state,
            layers: moveLayers(drag.orig, drag.ids, world.x - drag.startWorld.x, world.y - drag.startWorld.y),
          };
        } else if (drag.kind === 'rotate') {
          const angle = Math.atan2(screen.y - drag.pivotS.y, screen.x - drag.pivotS.x) + Math.PI / 2;
          const id = drag.id;
          state = { ...state, layers: state.layers.map((l) => (l.id === id ? { ...l, rotation: angle } : l)) };
        } else if (drag.kind === 'scale') {
          const f = dist(screen, drag.pivotS) / drag.startDist;
          const { id, sx, sy } = drag;
          state = {
            ...state,
            layers: state.layers.map((l) =>
              l.id === id ? { ...l, scaleX: clampScale(sx * f), scaleY: clampScale(sy * f) } : l,
            ),
          };
        } else {
          const size = sizeOfLayer(drag.orig)!;
          const local = worldToLocal(transformOf(drag.orig, size), world.x, world.y);
          if (local) {
            const next = repivot(drag.orig, size, local.x, local.y);
            const id = drag.id;
            state = { ...state, layers: state.layers.map((l) => (l.id === id ? next : l)) };
          }
        }
        stage.invalidate();
      },
      onDragEnd() {
        const was = drag;
        drag = null;
        if (was) commit(state);
      },
      onDragCancel() {
        drag = null;
        state = history.current;
        stage.invalidate();
      },
      onTap(screen) {
        const world = vp.screenToWorld(screen);
        const pl = primaryLayer();
        if (tool === 'pivot') {
          if (pl && !pl.locked && sizeOfLayer(pl)) {
            const size = sizeOfLayer(pl)!;
            const local = worldToLocal(transformOf(pl, size), world.x, world.y);
            if (local) updateLayer(pl.id, repivot(pl, size, local.x, local.y));
          } else {
            say('Pilih layer yang tidak terkunci untuk mengatur pivot.', 'err');
          }
          return;
        }
        const hit = hitLayer(world);
        if (multi) {
          if (hit) {
            if (selected.has(hit.id)) {
              selected.delete(hit.id);
              if (primary === hit.id) primary = [...selected].pop() ?? null;
            } else {
              selected.add(hit.id);
              primary = hit.id;
            }
          }
        } else {
          selected = hit ? new Set([hit.id]) : new Set();
          primary = hit?.id ?? null;
        }
        syncUI();
      },
    },
    () => stage.invalidate(),
  );
  ctx.onLeave(detach);

  // ---------- Aksi ----------
  function addPart(part: Part) {
    const s = stage.size();
    const center = vp.screenToWorld({ x: s.w / 2, y: s.h / 2 });
    const layer = newLayerFromPart(crypto.randomUUID(), part, Math.round(center.x), Math.round(center.y));
    const z = categoryZ(part.category);
    const layers = insertByZ(state.layers, layer, z, (l) => categoryZ(partById.get(l.partId)?.category ?? 'custom'));
    selected = new Set([layer.id]);
    primary = layer.id;
    commit({ ...state, layers });
    say(`"${part.name}" ditambahkan ke rakitan.`);
  }

  function autoArrange() {
    const present = new Set(state.layers.map((l) => l.partId));
    const missing = parts.filter((p) => !present.has(p.id));
    if (missing.length === 0) {
      say('Semua bagian sudah ada di rakitan.');
      return;
    }
    const headLayer = state.layers.find((l) => partById.get(l.partId)?.category === 'head');
    const ox = headLayer?.x ?? 0;
    const oy = headLayer?.y ?? 0;
    const placements = new Map(
      suggestPlacement(missing.map((p) => ({ id: p.id, category: p.category, w: p.w, h: p.h }))).map((r) => [r.partId, r]),
    );
    let layers = state.layers;
    const ordered = [...missing].sort((a, b) => categoryZ(a.category) - categoryZ(b.category));
    let lastId: string | null = null;
    for (const part of ordered) {
      const pl = placements.get(part.id)!;
      const layer = newLayerFromPart(crypto.randomUUID(), part, Math.round(pl.x + ox), Math.round(pl.y + oy));
      layers = insertByZ(layers, layer, categoryZ(part.category), (l) =>
        categoryZ(partById.get(l.partId)?.category ?? 'custom'),
      );
      lastId = layer.id;
    }
    selected = lastId ? new Set([lastId]) : new Set();
    primary = lastId;
    state = { ...state, layers };
    commit(state);
    fitView();
    say(`${missing.length} bagian disusun otomatis. Ini hanya saran awal; atur ulang sesuai karakter Anda.`);
  }

  function doAlign(mode: AlignMode) {
    const next = alignLayers(state.layers, selected, mode, sizeOfLayer);
    if (next === state.layers) {
      say('Pilih minimal dua layer untuk meratakan.', 'err');
      return;
    }
    commit({ ...state, layers: next });
  }

  function deleteSelected() {
    const removable = state.layers.filter((l) => selected.has(l.id) && !l.locked);
    if (removable.length === 0) {
      say('Tidak ada layer yang bisa dihapus (terkunci atau belum dipilih).', 'err');
      return;
    }
    const ids = new Set(removable.map((l) => l.id));
    const layers = state.layers.filter((l) => !ids.has(l.id));
    commit({ layers, groups: dropEmptyGroups(layers, state.groups) });
    say(`${removable.length} layer dihapus dari rakitan (bagian aslinya tetap ada).`);
  }

  function applyHistory(next: State | null) {
    if (!next) return;
    state = next;
    selected = new Set([...selected].filter((id) => state.layers.some((l) => l.id === id)));
    if (primary && !selected.has(primary)) primary = [...selected].pop() ?? null;
    listDirty = true;
    scheduleSave();
    syncUI();
  }

  // ---------- Komponen UI ----------
  const btnUndo = ibtn('undo', 'Urungkan (Undo)', () => applyHistory(history.undo()));
  const btnRedo = ibtn('redo', 'Ulangi (Redo)', () => applyHistory(history.redo()));
  ws.setHeaderActions([btnUndo, btnRedo]);
  ws.setMenu([
    { icon: 'fit', label: 'Pas layar', onClick: () => fitView() },
    { icon: 'wand', label: 'Susun otomatis bagian yang belum ada', onClick: autoArrange },
    { icon: 'bone', label: 'Bone Editor (rig)', href: '#/tulang' },
    { icon: 'scissors', label: 'Slicer di Pustaka', href: '#/pustaka' },
    { icon: 'list', label: 'Kelola semua bagian', href: '#/bagian' },
    { icon: 'home', label: 'Beranda', href: '#/' },
  ]);
  ws.setCanvasOverlay([ibtn('fit', 'Pas layar', () => fitView())]);
  ws.canvasHost.append(stage.wrap);

  const TOOL_HINT: Record<Tool, string> = {
    pilih: 'Ketuk layer untuk memilih, seret untuk memindah. Seret bulatan ungu untuk memutar, kotak ungu untuk skala. Dua jari: geser dan zoom.',
    pivot: 'Ketuk atau seret di kanvas untuk memindahkan pivot layer terpilih (tampilan layer tidak bergeser).',
  };
  const toolBtns = new Map<Tool, HTMLButtonElement>();
  const toolDefs: Array<[Tool, IconName, string, string]> = [
    ['pilih', 'cursor', 'Pilih', 'Pilih dan geser layer'],
    ['pivot', 'pivot', 'Pivot', 'Atur pivot layer'],
  ];
  for (const [id, ic, text, label] of toolDefs) {
    toolBtns.set(id, ibtn(ic, label, () => {
      tool = id;
      say(TOOL_HINT[id], 'info');
      syncUI();
    }, { cls: 'tool-btn', text, pressed: id === tool }));
  }
  const btnMulti = ibtn('check-square', 'Pilih banyak layer (ketuk untuk menambah atau mengurangi)', () => {
    multi = !multi;
    say(multi ? 'Mode pilih banyak: ketuk layer di kanvas atau daftar untuk menambah/mengurangi pilihan.' : 'Mode pilih satu.', 'info');
    syncUI();
  }, { cls: 'tool-btn', text: 'Banyak', pressed: false });
  ws.setTools([...toolBtns.values(), btnMulti]);

  // ---------- Panel Bagian ----------
  let pQuery = '';
  let pCat = ALL_CATEGORIES;
  let pSort: PartSort = 'urut';

  const pCatSel = h(
    'select',
    { 'aria-label': 'Filter kategori bagian' },
    h('option', { value: ALL_CATEGORIES }, 'Semua kategori'),
    ...CATEGORIES.map((c) => h('option', { value: c.id }, c.label)),
  );
  const pSortSel = h(
    'select',
    { 'aria-label': 'Urutkan bagian' },
    h('option', { value: 'urut' }, 'Urutan baca'),
    h('option', { value: 'nama' }, 'Nama A-Z'),
    h('option', { value: 'ukuran' }, 'Ukuran terbesar'),
    h('option', { value: 'kategori' }, 'Kategori'),
  );
  const pBar = listToolbar({
    placeholder: 'Cari bagian',
    onSearch: (v) => {
      pQuery = v;
      renderParts();
    },
    filters: [pCatSel, pSortSel],
    actions: [ibtn('wand', 'Susun otomatis bagian yang belum ada', autoArrange)],
  });
  pCatSel.addEventListener('change', () => {
    pCat = pCatSel.value;
    pBar.setFilterActive(pCat !== ALL_CATEGORIES || pSort !== 'urut');
    renderParts();
  });
  pSortSel.addEventListener('change', () => {
    pSort = pSortSel.value as PartSort;
    pBar.setFilterActive(pCat !== ALL_CATEGORIES || pSort !== 'urut');
    renderParts();
  });
  const pCount = h('p', { class: 'list-meta', role: 'status' });
  const pList = h('div', { class: 'panel-scroll', role: 'list', 'aria-label': 'Daftar bagian' });

  const partsPanel = h('div', { class: 'panel' }, pBar.el, pList);

  function renderParts() {
    const counts = new Map<string, number>();
    for (const l of state.layers) counts.set(l.partId, (counts.get(l.partId) ?? 0) + 1);
    const view = filterSort(parts, { query: pQuery, category: pCat, sort: pSort });
    pCount.textContent = view.length === parts.length ? `${parts.length} bagian` : `${view.length} dari ${parts.length} bagian`;
    if (view.length === 0) {
      replaceKeepScroll(pList, [pCount, h('p', { class: 'empty-note' }, 'Tidak ada bagian yang cocok dengan pencarian atau filter.')]);
      return;
    }
    replaceKeepScroll(pList, [
      pCount,
      ...view.map((part) => {
        const bmp = bitmaps.get(part.assetId);
        const n = counts.get(part.id) ?? 0;
        const thumb = h('div', { class: 'thumb tiny' });
        if (bmp) lazyThumb(thumb, () => partThumbnail(bmp, part, 36), pList);
        return h(
          'div',
          { class: 'item', role: 'listitem' },
          thumb,
          h(
            'div',
            { class: 'main' },
            h('span', { class: 'name' }, part.name),
            h('span', { class: 'sub' }, `${categoryLabel(part.category)}${n ? ` · di rakitan ×${n}` : ''}`),
          ),
          ibtn('plus', `Tambah ${part.name} ke kanvas`, () => addPart(part), { cls: 'sm' }),
        );
      }),
    ]);
  }

  // ---------- Panel Layer ----------
  let lQuery = '';
  let lStatus: LayerFilter = 'semua';
  let lCat = ALL_CATEGORIES;
  const layerRows = new Map<string, HTMLElement>();

  const lStatusSel = h(
    'select',
    { 'aria-label': 'Filter status layer' },
    h('option', { value: 'semua' }, 'Semua layer'),
    h('option', { value: 'terlihat' }, 'Terlihat'),
    h('option', { value: 'tersembunyi' }, 'Tersembunyi'),
    h('option', { value: 'terkunci' }, 'Terkunci'),
    h('option', { value: 'berkelompok' }, 'Berkelompok'),
  );
  const lCatSel = h(
    'select',
    { 'aria-label': 'Filter kategori layer' },
    h('option', { value: ALL_CATEGORIES }, 'Semua kategori'),
    ...CATEGORIES.map((c) => h('option', { value: c.id }, c.label)),
  );
  const lBar = listToolbar({
    placeholder: 'Cari layer',
    onSearch: (v) => {
      lQuery = v;
      lBar.setFilterActive(lStatus !== 'semua' || lCat !== ALL_CATEGORIES);
      renderLayers();
      markSelection(false);
    },
    filters: [lStatusSel, lCatSel],
  });
  lStatusSel.addEventListener('change', () => {
    lStatus = lStatusSel.value as LayerFilter;
    lBar.setFilterActive(lStatus !== 'semua' || lCat !== ALL_CATEGORIES);
    renderLayers();
    markSelection(false);
  });
  lCatSel.addEventListener('change', () => {
    lCat = lCatSel.value;
    lBar.setFilterActive(lStatus !== 'semua' || lCat !== ALL_CATEGORIES);
    renderLayers();
    markSelection(false);
  });
  const lCount = h('p', { class: 'list-meta', role: 'status' });
  const lList = h('div', { class: 'panel-scroll', role: 'list', 'aria-label': 'Daftar layer, dari depan ke belakang' });
  const layersPanel = h('div', { class: 'panel' }, lBar.el, lList);

  function selectLayerFromList(id: string) {
    if (multi) {
      if (selected.has(id)) {
        selected.delete(id);
        if (primary === id) primary = [...selected].pop() ?? null;
      } else {
        selected.add(id);
        primary = id;
      }
    } else {
      selected = new Set([id]);
      primary = id;
    }
    const l = layerById(id);
    const size = l && sizeOfLayer(l);
    if (l && size && selected.has(id)) {
      const b = layerBounds(transformOf(l, size));
      const s = stage.size();
      const a = vp.worldToScreen({ x: b.x, y: b.y });
      const e = vp.worldToScreen({ x: b.x + b.w, y: b.y + b.h });
      if (a.x < 0 || a.y < 0 || e.x > s.w || e.y > s.h) {
        vp.panBy(s.w / 2 - (a.x + e.x) / 2, s.h / 2 - (a.y + e.y) / 2);
      }
    }
    syncUI();
  }

  /** Reorder dengan seret pegangan: mengubah urutan layer (daftar ditampilkan dari depan ke belakang). */
  function startReorder(e: PointerEvent, grip: HTMLElement, id: string) {
    e.preventDefault();
    grip.setPointerCapture(e.pointerId);
    const ids = [...layerRows.keys()];
    const rows = ids.map((i) => layerRows.get(i)!);
    const dragRow = layerRows.get(id)!;
    dragRow.classList.add('dragging');
    let slot = ids.indexOf(id);
    const clear = () => rows.forEach((r) => r.classList.remove('drop-before', 'drop-after'));
    const move = (ev: PointerEvent) => {
      const box = lList.getBoundingClientRect();
      if (ev.clientY < box.top + 36) lList.scrollTop -= 12;
      else if (ev.clientY > box.bottom - 36) lList.scrollTop += 12;
      slot = rows.length;
      for (let i = 0; i < rows.length; i++) {
        const rr = rows[i].getBoundingClientRect();
        if (ev.clientY < rr.top + rr.height / 2) {
          slot = i;
          break;
        }
      }
      clear();
      if (slot < rows.length) rows[slot].classList.add('drop-before');
      else rows[rows.length - 1].classList.add('drop-after');
    };
    const finish = (ev: PointerEvent, cancel: boolean) => {
      grip.removeEventListener('pointermove', move);
      grip.removeEventListener('pointerup', up);
      grip.removeEventListener('pointercancel', cancelFn);
      if (grip.hasPointerCapture(ev.pointerId)) grip.releasePointerCapture(ev.pointerId);
      clear();
      dragRow.classList.remove('dragging');
      if (cancel) return;
      const from = ids.indexOf(id);
      let to = slot;
      if (to > from) to -= 1;
      if (to === from) return;
      commit({ ...state, layers: moveLayerToIndex(state.layers, id, state.layers.length - 1 - to) });
    };
    const up = (ev: PointerEvent) => finish(ev, false);
    const cancelFn = (ev: PointerEvent) => finish(ev, true);
    grip.addEventListener('pointermove', move);
    grip.addEventListener('pointerup', up);
    grip.addEventListener('pointercancel', cancelFn);
  }

  function renderLayers() {
    layerRows.clear();
    const groupName = new Map(state.groups.map((g) => [g.id, g.name]));
    const filtered = lStatus !== 'semua' || lQuery.trim() !== '' || lCat !== ALL_CATEGORIES;
    const view = [...state.layers].reverse().filter((l) => {
      const p = partById.get(l.partId);
      return (
        matchesLayerFilter(l, lStatus) &&
        matchesQuery(p?.name ?? '', lQuery) &&
        (lCat === ALL_CATEGORIES || p?.category === lCat)
      );
    });
    lCount.textContent = filtered
      ? `${view.length} dari ${state.layers.length} layer. Urutan hanya bisa diubah tanpa filter.`
      : `${state.layers.length} layer, dari depan ke belakang`;
    if (state.layers.length === 0) {
      replaceKeepScroll(lList, [
        h('p', { class: 'empty-note' }, 'Rakitan masih kosong. Tambahkan bagian dari panel Bagian atau tekan Susun otomatis.'),
      ]);
      return;
    }
    if (view.length === 0) {
      replaceKeepScroll(lList, [lCount, h('p', { class: 'empty-note' }, 'Tidak ada layer yang cocok dengan pencarian atau filter.')]);
      return;
    }
    replaceKeepScroll(lList, [
      lCount,
      ...view.map((l) => {
        const part = partById.get(l.partId);
        const bmp = part && bitmaps.get(part.assetId);
        const thumb = h('div', { class: 'thumb tiny' });
        if (part && bmp) lazyThumb(thumb, () => partThumbnail(bmp, part, 36), lList);
        const name = partName(l);
        const grip = ibtn('grip', filtered ? 'Urutan tidak bisa diubah saat filter aktif' : `Seret untuk mengubah urutan ${name}`, undefined, {
          cls: 'sm grip',
          disabled: filtered,
        });
        if (!filtered) grip.addEventListener('pointerdown', (e) => startReorder(e, grip, l.id));
        const gname = l.groupId ? groupName.get(l.groupId) ?? 'kelompok' : '';
        const row = h(
          'div',
          { class: `item${l.visible ? '' : ' dim'}`, role: 'listitem', 'data-id': l.id },
          grip,
          thumb,
          h(
            'button',
            { type: 'button', class: 'main', 'aria-label': `Pilih ${name}`, onclick: () => selectLayerFromList(l.id) },
            h('span', { class: 'name' }, name),
            h(
              'span',
              { class: 'sub' },
              part ? categoryLabel(part.category) : '',
              l.groupId ? h('span', { class: 'badge-sm' }, ' · ', icon('group', { size: 12 }), ` ${gname}`) : null,
            ),
          ),
          ibtn(l.visible ? 'eye' : 'eye-off', l.visible ? `Sembunyikan ${name}` : `Tampilkan ${name}`, () => updateLayer(l.id, { visible: !l.visible }), { cls: 'sm' }),
          ibtn(l.locked ? 'lock' : 'unlock', l.locked ? `Buka kunci ${name}` : `Kunci ${name}`, () => updateLayer(l.id, { locked: !l.locked }), { cls: 'sm' }),
        );
        layerRows.set(l.id, row);
        return row;
      }),
    ]);
  }

  function markSelection(scroll: boolean) {
    for (const [id, row] of layerRows) {
      row.classList.toggle('on', selected.has(id));
      if (id === primary) row.setAttribute('aria-current', 'true');
      else row.removeAttribute('aria-current');
    }
    if (scroll && primary && ws.isPanelVisible('layer')) {
      layerRows.get(primary)?.scrollIntoView({ block: 'nearest' });
    }
  }

  // ---------- Panel Properti ----------
  function numField(
    label: string,
    value: number,
    onSet: (v: number) => void,
    opts: { step?: number; min?: number; max?: number; disabled?: boolean } = {},
  ): HTMLElement {
    const input = h('input', {
      type: 'number',
      step: opts.step ?? 1,
      min: opts.min,
      max: opts.max,
      inputmode: 'decimal',
      'aria-label': label,
      disabled: opts.disabled,
    });
    input.value = String(Math.round(value * 1000) / 1000);
    input.addEventListener('change', () => {
      const v = parseFloat(input.value);
      if (!Number.isFinite(v)) {
        input.value = String(Math.round(value * 1000) / 1000);
        say(`${label}: nilai tidak valid.`, 'err');
        return;
      }
      onSet(v);
    });
    return h('label', { class: 'field' }, h('span', {}, label), input);
  }

  const inspScroll = h('div', { class: 'panel-scroll' });
  const inspPanel = h('div', { class: 'panel' }, inspScroll);
  const order = (id: string, m: 'maju' | 'mundur' | 'depan' | 'belakang') =>
    commit({ ...state, layers: reorderLayer(state.layers, id, m) });

  function renderInspector() {
    const l = primaryLayer();
    const size = l && sizeOfLayer(l);
    if (selected.size === 0 || !l || !size) {
      replaceKeepScroll(inspScroll, [
        h('p', { class: 'empty-note' }, 'Belum ada layer terpilih. Ketuk layer di kanvas atau pilih dari panel Layer. Aktifkan "Banyak" untuk memilih lebih dari satu.'),
      ]);
      return;
    }
    const lock = l.locked;
    const deg = ((((l.rotation * 180) / Math.PI + 180) % 360) + 360) % 360 - 180;
    const many = selected.size > 1;
    const canUngroup = state.layers.some((x) => selected.has(x.id) && x.groupId);
    const group = l.groupId ? state.groups.find((g) => g.id === l.groupId) : undefined;
    const nodes: Node[] = [
      h('h3', {}, many ? `${selected.size} layer dipilih (utama: ${partName(l)})` : partName(l)),
      h(
        'div',
        { class: 'btn-grid' },
        ibtn(l.visible ? 'eye' : 'eye-off', l.visible ? 'Sembunyikan layer' : 'Tampilkan layer', () => updateLayer(l.id, { visible: !l.visible }), { text: l.visible ? 'Terlihat' : 'Tersembunyi' }),
        ibtn(lock ? 'lock' : 'unlock', lock ? 'Buka kunci layer' : 'Kunci layer', () => updateLayer(l.id, { locked: !lock }), { text: lock ? 'Terkunci' : 'Kunci' }),
        ibtn('trash', 'Hapus layer terpilih dari rakitan', deleteSelected, { text: 'Hapus', cls: 'danger' }),
      ),
    ];
    if (lock) nodes.push(h('p', { class: 'msg err' }, 'Layer terkunci. Buka kunci untuk mengubah transform.'));
    if (many) {
      nodes.push(
        panelTitle('Ratakan'),
        h(
          'div',
          { class: 'btn-grid six', role: 'group', 'aria-label': 'Perataan' },
          ...([
            ['left', 'align-left', 'Rata kiri'], ['hcenter', 'align-hcenter', 'Tengah horizontal'], ['right', 'align-right', 'Rata kanan'],
            ['top', 'align-top', 'Rata atas'], ['vcenter', 'align-vcenter', 'Tengah vertikal'], ['bottom', 'align-bottom', 'Rata bawah'],
          ] as Array<[AlignMode, IconName, string]>).map(([m, ic, label]) => ibtn(ic, label, () => doAlign(m))),
        ),
      );
    }
    nodes.push(
      panelTitle('Transform'),
      h(
        'div',
        { class: 'fields' },
        numField('Posisi X', l.x, (v) => updateLayer(l.id, { x: v }), { disabled: lock }),
        numField('Posisi Y', l.y, (v) => updateLayer(l.id, { y: v }), { disabled: lock }),
        numField('Rotasi (°)', deg, (v) => updateLayer(l.id, { rotation: (v * Math.PI) / 180 }), { disabled: lock }),
        numField('Opasitas (%)', l.opacity * 100, (v) => updateLayer(l.id, { opacity: Math.min(1, Math.max(0, v / 100)) }), { min: 0, max: 100, disabled: lock }),
        numField('Skala X', l.scaleX, (v) => updateLayer(l.id, { scaleX: clampScale(v) }), { step: 0.05, disabled: lock }),
        numField('Skala Y', l.scaleY, (v) => updateLayer(l.id, { scaleY: clampScale(v) }), { step: 0.05, disabled: lock }),
        numField('Pivot X (px)', l.pivotX, (v) => updateLayer(l.id, repivot(l, size, v, l.pivotY)), { disabled: lock }),
        numField('Pivot Y (px)', l.pivotY, (v) => updateLayer(l.id, repivot(l, size, l.pivotX, v)), { disabled: lock }),
      ),
      h(
        'div',
        { class: 'btn-grid' },
        ibtn('pivot', 'Pivot ke tengah bagian', () => updateLayer(l.id, repivot(l, size, size.w / 2, size.h / 2)), { text: 'Pivot tengah', disabled: lock }),
        ibtn('rotate', 'Reset rotasi dan skala', () => updateLayer(l.id, { rotation: 0, scaleX: 1, scaleY: 1 }), { text: 'Reset', disabled: lock }),
        ibtn('flip', 'Cerminkan horizontal', () => updateLayer(l.id, { scaleX: -l.scaleX }), { text: 'Cermin', disabled: lock }),
      ),
      panelTitle('Urutan lapisan'),
      h(
        'div',
        { class: 'btn-grid four' },
        ibtn('arrow-up', 'Maju satu lapis', () => order(l.id, 'maju'), { text: 'Maju' }),
        ibtn('arrow-down', 'Mundur satu lapis', () => order(l.id, 'mundur'), { text: 'Mundur' }),
        ibtn('chevron-up', 'Ke paling depan', () => order(l.id, 'depan'), { text: 'Depan' }),
        ibtn('chevron-down', 'Ke paling belakang', () => order(l.id, 'belakang'), { text: 'Belakang' }),
      ),
      panelTitle('Kelompok'),
      h(
        'div',
        { class: 'btn-grid' },
        ibtn('group', 'Kelompokkan layer terpilih', groupSelected, { text: 'Kelompokkan', disabled: !many }),
        ibtn('ungroup', 'Lepas dari kelompok', () => commit(ungroupLayers(state.layers, state.groups, selected)), { text: 'Lepas', disabled: !canUngroup }),
        group
          ? ibtn('eye', `Tampilkan atau sembunyikan kelompok ${group.name}`, () => {
              const members = state.layers.filter((x) => x.groupId === group.id);
              commit({ ...state, layers: setGroupVisible(state.layers, group.id, !members.every((x) => x.visible)) });
            }, { text: 'Tampil/sembunyi' })
          : null,
      ),
    );
    if (group) nodes.push(h('p', { class: 'muted small' }, `Kelompok: ${group.name}. Menggeser satu anggota menggeser seluruh kelompok.`));
    replaceKeepScroll(inspScroll, nodes);
  }

  function groupSelected() {
    const name = window.prompt('Nama kelompok:', `Grup ${state.groups.length + 1}`);
    if (name === null || !name.trim()) return;
    commit(groupLayers(state.layers, state.groups, selected, name.trim().slice(0, 40), crypto.randomUUID()));
    say('Layer dikelompokkan. Menggeser satu anggota menggeser seluruh kelompok.');
  }

  function syncUI() {
    btnUndo.disabled = !history.canUndo;
    btnRedo.disabled = !history.canRedo;
    for (const [id, b] of toolBtns) setPressed(b, tool === id);
    setPressed(btnMulti, multi);
    if (listDirty) {
      listDirty = false;
      renderParts();
      renderLayers();
    }
    const scroll = primary !== lastPrimary;
    lastPrimary = primary;
    markSelection(scroll);
    renderInspector();
    stage.invalidate();
  }

  ws.setPanels([
    { id: 'bagian', label: 'Bagian', icon: 'image', side: 'left', el: partsPanel },
    { id: 'layer', label: 'Layer', icon: 'layers', side: 'left', el: layersPanel },
    { id: 'properti', label: 'Properti', icon: 'sliders', side: 'right', el: inspPanel },
  ]);
  ws.onPanelShown((id) => {
    if (id === 'layer') markSelection(true);
  });
  syncUI();
  if (state.layers.length === 0) ws.openPanel('bagian');

  return ws.el;
};
