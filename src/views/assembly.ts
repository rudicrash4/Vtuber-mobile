import {
  alignLayers,
  clampScale,
  dropEmptyGroups,
  expandSelection,
  groupLayers,
  insertByZ,
  moveLayers,
  reorderLayer,
  repivot,
  setGroupVisible,
  transformOf,
  ungroupLayers,
} from '../assemblyOps';
import { CATEGORIES, categoryLabel, categoryZ } from '../categories';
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
} from '../geometry';
import { History } from '../history';
import { newLayerFromPart, type Layer, type LayerGroup, type Part } from '../model';
import { suggestPlacement } from '../placement';
import { alphaAt, loadSheet, partThumbnail, releaseSheets } from '../sheet';
import { Viewport, attachGestures } from '../viewport';

interface State {
  layers: Layer[];
  groups: LayerGroup[];
}
type Tool = 'pilih' | 'pivot';
type Tab = 'bagian' | 'layer' | 'transform';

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
  let tab: Tab = 'bagian';
  let drag: Drag = null;
  const vp = new Viewport();

  const msg = h('p', { class: 'msg', role: 'status', 'aria-live': 'polite' });
  const say = (text: string, kind: 'ok' | 'err' = 'ok') => {
    msg.textContent = text;
    msg.className = `msg ${kind}`;
  };
  const saveState = h('span', { class: 'muted small', role: 'status' }, 'Tersimpan ✓');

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
        if (!dirty) saveState.textContent = 'Tersimpan ✓';
      } catch (err) {
        saveState.textContent = 'Gagal menyimpan';
        say(err instanceof Error ? err.message : 'Gagal menyimpan rakitan.', 'err');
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

  function commit(next: State) {
    state = next;
    selected = new Set([...selected].filter((id) => state.layers.some((l) => l.id === id)));
    if (primary && !selected.has(primary)) primary = [...selected].pop() ?? null;
    if (history.push(next)) scheduleSave();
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
  );
  stage.wrap.classList.add('tall');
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
          selected = new Set([hit.id]);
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
        selected = hit ? new Set([hit.id]) : new Set();
        primary = hit?.id ?? null;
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
    scheduleSave();
    syncUI();
  }

  // ---------- Komponen UI ----------
  const btnUndo = h('button', { class: 'btn', type: 'button', onclick: () => applyHistory(history.undo()) }, '↶ Undo');
  const btnRedo = h('button', { class: 'btn', type: 'button', onclick: () => applyHistory(history.redo()) }, '↷ Redo');
  const btnFit = h('button', { class: 'btn', type: 'button', onclick: () => fitView() }, 'Pas layar');
  const btnAuto = h('button', { class: 'btn primary', type: 'button', onclick: autoArrange }, 'Susun otomatis');

  const toolRow = h('div', { class: 'seg', role: 'group', 'aria-label': 'Alat kanvas' });
  const toolBtns = new Map<Tool, HTMLButtonElement>();
  for (const [id, label] of [['pilih', 'Pilih/Geser'], ['pivot', 'Atur pivot']] as Array<[Tool, string]>) {
    const b = h('button', {
      class: 'seg-btn',
      type: 'button',
      onclick: () => {
        tool = id;
        syncUI();
      },
    }, label);
    toolBtns.set(id, b);
    toolRow.append(b);
  }
  const toolHint = h('p', { class: 'muted small' });

  const alignModes: Array<[AlignMode, string]> = [
    ['left', 'Kiri'], ['hcenter', 'Tengah H'], ['right', 'Kanan'],
    ['top', 'Atas'], ['vcenter', 'Tengah V'], ['bottom', 'Bawah'],
  ];
  const alignRow = h(
    'div',
    { class: 'row wrap', role: 'group', 'aria-label': 'Perataan' },
    ...alignModes.map(([m, label]) => h('button', { class: 'btn small', type: 'button', onclick: () => doAlign(m) }, label)),
  );

  const tabBar = h('div', { class: 'seg', role: 'tablist' });
  const tabBtns = new Map<Tab, HTMLButtonElement>();
  for (const [id, label] of [['bagian', 'Bagian'], ['layer', 'Layer'], ['transform', 'Transform']] as Array<[Tab, string]>) {
    const b = h('button', {
      class: 'seg-btn',
      type: 'button',
      role: 'tab',
      onclick: () => {
        tab = id;
        syncUI();
      },
    }, label);
    tabBtns.set(id, b);
    tabBar.append(b);
  }
  const panel = h('section', { class: 'card stack' });

  // --- tab Bagian ---
  function renderPartsTab(): HTMLElement {
    const root = h('div', { class: 'stack' });
    const inAsm = new Map<string, number>();
    for (const l of state.layers) inAsm.set(l.partId, (inAsm.get(l.partId) ?? 0) + 1);

    const known = new Set(CATEGORIES.map((c) => c.id as string));
    const groups: Array<{ id: string; label: string; items: Part[] }> = CATEGORIES.map((c) => ({
      id: c.id,
      label: c.label,
      items: parts.filter((p) => p.category === c.id),
    }));
    const unknownCats = [...new Set(parts.map((p) => p.category).filter((c) => !known.has(c)))];
    for (const cat of unknownCats) {
      groups.push({ id: cat, label: categoryLabel(cat), items: parts.filter((p) => p.category === cat) });
    }

    const emptySlots = CATEGORIES.filter(
      (c) => !['custom', 'accessory', 'hair_side'].includes(c.id) && !parts.some((p) => p.category === c.id),
    ).map((c) => c.label);
    root.append(
      h(
        'p',
        { class: 'muted small' },
        'Ketuk Tambah untuk menaruh bagian ke kanvas. Slot boleh kosong. Atur kategori di halaman Bagian.',
      ),
    );
    if (emptySlots.length) root.append(h('p', { class: 'muted small' }, `Slot tanpa bagian: ${emptySlots.join(', ')}.`));

    for (const g of groups) {
      if (g.items.length === 0) continue;
      root.append(h('h3', {}, g.label));
      for (const part of g.items) {
        const bmp = bitmaps.get(part.assetId);
        const count = inAsm.get(part.id) ?? 0;
        root.append(
          h(
            'div',
            { class: 'list-row static' },
            h('div', { class: 'thumb tiny' }, bmp ? partThumbnail(bmp, part, 36) : null),
            h('span', { class: 'grow' }, part.name),
            h('span', { class: 'muted small' }, count ? `di rakitan ×${count}` : ''),
            h('button', { class: 'btn small', type: 'button', onclick: () => addPart(part) }, 'Tambah'),
          ),
        );
      }
    }
    return root;
  }

  // --- tab Layer ---
  function renderLayersTab(): HTMLElement {
    const root = h('div', { class: 'stack' });
    if (state.layers.length === 0) {
      root.append(h('p', { class: 'muted' }, 'Rakitan masih kosong. Tambahkan bagian dari tab Bagian atau tekan Susun otomatis.'));
      return root;
    }
    const groupName = new Map(state.groups.map((g) => [g.id, g.name]));

    for (const g of state.groups) {
      const members = state.layers.filter((l) => l.groupId === g.id);
      const allVisible = members.every((l) => l.visible);
      root.append(
        h(
          'div',
          { class: 'list-row static group' },
          h('span', { class: 'grow' }, `Kelompok: ${g.name} (${members.length})`),
          h('button', {
            class: 'btn small',
            type: 'button',
            'aria-label': `Tampilkan/sembunyikan kelompok ${g.name}`,
            onclick: () => commit({ ...state, layers: setGroupVisible(state.layers, g.id, !allVisible) }),
          }, allVisible ? '👁 Sembunyikan' : '🚫 Tampilkan'),
        ),
      );
    }

    // Tampilkan dari depan ke belakang.
    for (const l of [...state.layers].reverse()) {
      const isSel = selected.has(l.id);
      const check = h('input', { type: 'checkbox', 'aria-label': `Pilih ${partName(l)}` });
      check.checked = isSel;
      check.addEventListener('change', () => {
        if (check.checked) {
          selected.add(l.id);
          primary = l.id;
        } else {
          selected.delete(l.id);
          if (primary === l.id) primary = [...selected].pop() ?? null;
        }
        syncUI();
      });
      root.append(
        h(
          'div',
          { class: `list-row static${isSel ? ' on' : ''}` },
          check,
          h('button', {
            class: 'link-btn grow',
            type: 'button',
            onclick: () => {
              selected = new Set([l.id]);
              primary = l.id;
              syncUI();
            },
          }, `${partName(l)}${l.groupId ? ` · ${groupName.get(l.groupId) ?? ''}` : ''}`),
          h('button', {
            class: 'icon-btn',
            type: 'button',
            'aria-label': l.visible ? `Sembunyikan ${partName(l)}` : `Tampilkan ${partName(l)}`,
            onclick: () => updateLayer(l.id, { visible: !l.visible }),
          }, l.visible ? '👁' : '🚫'),
          h('button', {
            class: 'icon-btn',
            type: 'button',
            'aria-label': l.locked ? `Buka kunci ${partName(l)}` : `Kunci ${partName(l)}`,
            onclick: () => updateLayer(l.id, { locked: !l.locked }),
          }, l.locked ? '🔒' : '🔓'),
          h('button', {
            class: 'icon-btn',
            type: 'button',
            'aria-label': `Maju satu lapis ${partName(l)}`,
            onclick: () => commit({ ...state, layers: reorderLayer(state.layers, l.id, 'maju') }),
          }, '▲'),
          h('button', {
            class: 'icon-btn',
            type: 'button',
            'aria-label': `Mundur satu lapis ${partName(l)}`,
            onclick: () => commit({ ...state, layers: reorderLayer(state.layers, l.id, 'mundur') }),
          }, '▼'),
        ),
      );
    }

    const canGroup = selected.size >= 2;
    const canUngroup = state.layers.some((l) => selected.has(l.id) && l.groupId);
    root.append(
      h(
        'div',
        { class: 'row wrap' },
        h('button', {
          class: 'btn',
          type: 'button',
          disabled: !canGroup,
          onclick: () => {
            const name = window.prompt('Nama kelompok:', `Grup ${state.groups.length + 1}`);
            if (name === null || !name.trim()) return;
            const out = groupLayers(state.layers, state.groups, selected, name.trim().slice(0, 40), crypto.randomUUID());
            commit(out);
            say('Layer dikelompokkan. Menggeser satu anggota menggeser seluruh kelompok.');
          },
        }, 'Kelompokkan terpilih'),
        h('button', {
          class: 'btn',
          type: 'button',
          disabled: !canUngroup,
          onclick: () => commit(ungroupLayers(state.layers, state.groups, selected)),
        }, 'Lepas kelompok'),
        h('button', { class: 'btn danger', type: 'button', disabled: selected.size === 0, onclick: deleteSelected }, 'Hapus layer terpilih'),
      ),
    );
    return root;
  }

  // --- tab Transform ---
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

  function renderTransformTab(): HTMLElement {
    const l = primaryLayer();
    const size = l && sizeOfLayer(l);
    if (!l || !size) {
      return h('p', { class: 'muted' }, 'Pilih satu layer di kanvas atau di tab Layer untuk mengatur transformnya.');
    }
    const lock = l.locked;
    const deg = (((l.rotation * 180) / Math.PI + 180) % 360 + 360) % 360 - 180;
    const root = h('div', { class: 'stack' }, h('h3', {}, partName(l)));
    if (lock) root.append(h('p', { class: 'msg err' }, 'Layer terkunci. Buka kunci di tab Layer untuk mengubah.'));
    root.append(
      h(
        'div',
        { class: 'fields' },
        numField('Posisi X', l.x, (v) => updateLayer(l.id, { x: v }), { disabled: lock }),
        numField('Posisi Y', l.y, (v) => updateLayer(l.id, { y: v }), { disabled: lock }),
        numField('Rotasi (°)', deg, (v) => updateLayer(l.id, { rotation: (v * Math.PI) / 180 }), { disabled: lock }),
        numField('Skala X', l.scaleX, (v) => updateLayer(l.id, { scaleX: clampScale(v) }), { step: 0.05, disabled: lock }),
        numField('Skala Y', l.scaleY, (v) => updateLayer(l.id, { scaleY: clampScale(v) }), { step: 0.05, disabled: lock }),
        numField('Opasitas (%)', l.opacity * 100, (v) => updateLayer(l.id, { opacity: Math.min(1, Math.max(0, v / 100)) }), {
          min: 0, max: 100, disabled: lock,
        }),
        numField('Pivot X (px)', l.pivotX, (v) => updateLayer(l.id, repivot(l, size, v, l.pivotY)), { disabled: lock }),
        numField('Pivot Y (px)', l.pivotY, (v) => updateLayer(l.id, repivot(l, size, l.pivotX, v)), { disabled: lock }),
      ),
      h(
        'div',
        { class: 'row wrap' },
        h('button', {
          class: 'btn', type: 'button', disabled: lock,
          onclick: () => updateLayer(l.id, repivot(l, size, size.w / 2, size.h / 2)),
        }, 'Pivot ke tengah'),
        h('button', {
          class: 'btn', type: 'button', disabled: lock,
          onclick: () => updateLayer(l.id, { rotation: 0, scaleX: 1, scaleY: 1 }),
        }, 'Reset rotasi & skala'),
        h('button', {
          class: 'btn', type: 'button', disabled: lock,
          onclick: () => updateLayer(l.id, { scaleX: -l.scaleX }),
        }, 'Cerminkan'),
      ),
      h(
        'div',
        { class: 'row wrap' },
        h('button', { class: 'btn', type: 'button', onclick: () => commit({ ...state, layers: reorderLayer(state.layers, l.id, 'depan') }) }, 'Ke paling depan'),
        h('button', { class: 'btn', type: 'button', onclick: () => commit({ ...state, layers: reorderLayer(state.layers, l.id, 'belakang') }) }, 'Ke paling belakang'),
      ),
    );
    return root;
  }

  function syncUI() {
    btnUndo.disabled = !history.canUndo;
    btnRedo.disabled = !history.canRedo;
    for (const [id, b] of toolBtns) {
      b.classList.toggle('on', tool === id);
      b.setAttribute('aria-pressed', String(tool === id));
    }
    toolHint.textContent =
      tool === 'pilih'
        ? 'Ketuk layer untuk memilih, seret untuk memindah. Seret bulatan ungu untuk memutar, kotak ungu untuk skala. Dua jari: geser dan zoom.'
        : 'Ketuk atau seret di kanvas untuk memindahkan pivot layer terpilih (tampilan layer tidak bergeser).';
    alignRow.hidden = selected.size < 2;
    for (const [id, b] of tabBtns) {
      b.classList.toggle('on', tab === id);
      b.setAttribute('aria-selected', String(tab === id));
    }
    panel.replaceChildren(tab === 'bagian' ? renderPartsTab() : tab === 'layer' ? renderLayersTab() : renderTransformTab());
    stage.invalidate();
  }

  syncUI();

  return h(
    'div',
    { class: 'stack' },
    h('h1', {}, 'Rakit karakter'),
    h('p', { class: 'muted' }, `Proyek: ${project.name} · ${state.layers.length} layer`),
    h('div', { class: 'row wrap' }, btnAuto, btnUndo, btnRedo, btnFit),
    toolRow,
    stage.wrap,
    h('div', { class: 'row between' }, toolHint, saveState),
    msg,
    alignRow,
    tabBar,
    panel,
  );
};
