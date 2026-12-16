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
import { groupPartsBySheet, partUsageCount } from '../core/models';
import { cycleNext, snapAngle, snapValue, SNAP } from '../core/selection';
import { modelBar } from './modelBar';
import { alphaAt, loadSheet, partThumbnail, releaseSheets } from '../sheet';
import { ibtn, tbtn, lazyThumb, listToolbar, panelTitle, replaceKeepScroll, setPressed } from '../ui';
import { Viewport } from '../core/viewport';
import { attachGestures } from '../gestures';
import { createWorkspace } from '../workspace';

interface State {
  layers: Layer[];
  groups: LayerGroup[];
}
type Tool = 'pilih' | 'pindah' | 'putar' | 'skala' | 'pivot' | 'tembus';

type Drag =
  | { kind: 'move'; startWorld: Point; ids: Set<string>; orig: Layer[] }
  | { kind: 'rotate'; id: string; pivotS: Point; base: number | null; startAngle: number }
  | { kind: 'scale'; id: string; pivotS: Point; startDist: number; sx: number; sy: number }
  | { kind: 'pivot'; id: string; orig: Layer }
  | null;

function tbtnSmall(name: IconName, text: string, onclick: () => void): HTMLButtonElement {
  const b = tbtn(name, text, onclick, 'small');
  return b;
}

const HANDLE_HIT_PX = 28;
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

  const model = await ctx.store.getActiveModel(projectId);
  const allModels = await ctx.store.listModels(projectId);
  const saved = await ctx.store.getAssembly(model.id);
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
        await ctx.store.saveAssembly(model.id, {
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
        if (!pl.locked) {
          c.strokeStyle = '#a78bfa';
          c.fillStyle = '#a78bfa';
          c.lineWidth = 1.5;
          if (tool === 'pilih' || tool === 'putar') {
            c.beginPath();
            c.moveTo(g.topS.x, g.topS.y);
            c.lineTo(g.rotateS.x, g.rotateS.y);
            c.stroke();
            c.beginPath();
            c.arc(g.rotateS.x, g.rotateS.y, 11, 0, Math.PI * 2);
            c.fill();
          }
          if (tool === 'pilih' || tool === 'skala') c.fillRect(g.scaleS.x - 10, g.scaleS.y - 10, 20, 20);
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

  /** Semua layer di titik dunia, dari depan ke belakang (piksel tidak transparan; cadangan kotak pembatas). */
  function hitLayers(world: Point): Layer[] {
    const solid: Layer[] = [];
    const boxOnly: Layer[] = [];
    for (let i = state.layers.length - 1; i >= 0; i--) {
      const l = state.layers[i];
      const part = partById.get(l.partId);
      if (!l.visible || !part) continue;
      const t = transformOf(l, part);
      if (!hitTestLayer(t, world)) continue;
      const local = worldToLocal(t, world.x, world.y);
      const bmp = bitmaps.get(part.assetId);
      if (local && bmp && alphaAt(bmp, part.x + local.x, part.y + local.y) > ALPHA_HIT) solid.push(l);
      else boxOnly.push(l);
    }
    return solid.length ? solid : boxOnly;
  }

  const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

  let lastTap: { screen: Point; at: number } | null = null;
  let snapOn = false;
  let picker: HTMLElement | null = null;
  function hidePicker() {
    picker?.remove();
    picker = null;
  }
  /** Daftar layer di bawah titik ketuk (Pilih Tembus): memilih yang tersembunyi di balik layer lain. */
  function showPicker(screen: Point, under: Layer[]) {
    hidePicker();
    if (under.length === 0) {
      say('Tidak ada layer di titik ini.', 'info');
      return;
    }
    const pick = (l: Layer) => {
      selected = multi ? new Set([...selected, l.id]) : new Set([l.id]);
      primary = l.id;
      hidePicker();
      syncUI();
    };
    picker = h(
      'div',
      { class: 'picker', role: 'listbox', 'aria-label': 'Layer di titik ini' },
      ...under.map((l, i) =>
        h(
          'button',
          { type: 'button', class: `picker-item${l.id === primary ? ' on' : ''}`, role: 'option', onclick: () => pick(l) },
          h('span', { class: 'name' }, partName(l)),
          h('span', { class: 'sub' }, i === 0 ? 'paling depan' : `di belakang ${i}`),
        ),
      ),
    );
    const s = stage.size();
    picker.style.left = `${Math.min(Math.max(8, screen.x), Math.max(8, s.w - 190))}px`;
    picker.style.top = `${Math.min(Math.max(8, screen.y), Math.max(8, s.h - 60 - under.length * 44))}px`;
    stage.wrap.append(picker);
  }
  ctx.onLeave(hidePicker);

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
          const showRot = tool === 'pilih' || tool === 'putar';
          const showScale = tool === 'pilih' || tool === 'skala';
          if (showRot && dist(screen, g.rotateS) <= HANDLE_HIT_PX) {
            drag = { kind: 'rotate', id: pl.id, pivotS: g.pivotS, base: null, startAngle: 0 };
            return true;
          }
          if (tool === 'putar') {
            drag = {
              kind: 'rotate',
              id: pl.id,
              pivotS: g.pivotS,
              base: pl.rotation,
              startAngle: Math.atan2(screen.y - g.pivotS.y, screen.x - g.pivotS.x),
            };
            return true;
          }
          if (tool === 'skala' && dist(screen, g.pivotS) > 8) {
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
          if (showScale && dist(screen, g.scaleS) <= HANDLE_HIT_PX) {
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
        if (tool !== 'pilih' && tool !== 'pindah') return false;
        const under = hitLayers(world);
        // Bila layer terpilih berada di bawah jari (mis. hasil pilih-bergilir), seret yang itu, bukan yang paling depan.
        const hit = (primary && under.find((l) => l.id === primary)) || under[0];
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
            layers: moveLayers(
              drag.orig,
              drag.ids,
              snapOn ? snapValue(world.x - drag.startWorld.x, SNAP.move) : world.x - drag.startWorld.x,
              snapOn ? snapValue(world.y - drag.startWorld.y, SNAP.move) : world.y - drag.startWorld.y,
            ),
          };
        } else if (drag.kind === 'rotate') {
          const cur = Math.atan2(screen.y - drag.pivotS.y, screen.x - drag.pivotS.x);
          let angle = drag.base === null ? cur + Math.PI / 2 : drag.base + (cur - drag.startAngle);
          if (snapOn) angle = snapAngle(angle, SNAP.angleDeg);
          const id = drag.id;
          state = { ...state, layers: state.layers.map((l) => (l.id === id ? { ...l, rotation: angle } : l)) };
        } else if (drag.kind === 'scale') {
          const f = dist(screen, drag.pivotS) / drag.startDist;
          const { id, sx, sy } = drag;
          state = {
            ...state,
            layers: state.layers.map((l) =>
              l.id === id ? { ...l, scaleX: clampScale(snapOn ? snapValue(sx * f, SNAP.scale) : sx * f), scaleY: clampScale(snapOn ? snapValue(sy * f, SNAP.scale) : sy * f) } : l,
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
        const under = hitLayers(world);
        if (tool === 'tembus') {
          showPicker(screen, under);
          return;
        }
        hidePicker();
        // Ketuk berulang di titik yang sama memilih layer di belakangnya (tanpa mengubah urutan layer).
        const sameSpot = lastTap && dist(lastTap.screen, screen) <= 14 && Date.now() - lastTap.at < 4000;
        const nextId = sameSpot && under.length > 1 ? cycleNext(under.map((l) => l.id), primary) : (under[0]?.id ?? null);
        lastTap = { screen, at: Date.now() };
        const hit = nextId ? under.find((l) => l.id === nextId) : undefined;
        if (hit && under.length > 1) say(`Dipilih: ${partName(hit)} (${under.indexOf(hit) + 1} dari ${under.length} yang bertumpuk). Ketuk lagi untuk layer di belakangnya.`, 'info');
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
  function addParts(list: Part[]) {
    const s = stage.size();
    const center = vp.screenToWorld({ x: s.w / 2, y: s.h / 2 });
    let layers = state.layers;
    const ids: string[] = [];
    list.forEach((part, i) => {
      const layer = newLayerFromPart(crypto.randomUUID(), part, Math.round(center.x + i * 12), Math.round(center.y + i * 12));
      layers = insertByZ(layers, layer, categoryZ(part.category), (l) => categoryZ(partById.get(l.partId)?.category ?? 'custom'));
      ids.push(layer.id);
    });
    selected = new Set(ids);
    primary = ids[ids.length - 1] ?? null;
    commit({ ...state, layers });
    say(`${list.length} bagian ditambahkan ke model "${model.name}".`);
  }

  function addPart(part: Part, at?: Point) {
    const s = stage.size();
    const center = at ?? vp.screenToWorld({ x: s.w / 2, y: s.h / 2 });
    const layer = newLayerFromPart(crypto.randomUUID(), part, Math.round(center.x), Math.round(center.y));
    const z = categoryZ(part.category);
    const layers = insertByZ(state.layers, layer, z, (l) => categoryZ(partById.get(l.partId)?.category ?? 'custom'));
    selected = new Set([layer.id]);
    primary = layer.id;
    commit({ ...state, layers });
    say(`"${part.name}" ditambahkan ke model "${model.name}".`);
  }

  function autoArrange() {
    const present = new Set(state.layers.map((l) => l.partId));
    const missing = parts.filter((p) => !present.has(p.id));
    if (missing.length === 0) {
      say('Semua bagian sudah ada di rakitan.');
      return;
    }
    // Layer dari satu dokumen PSD harus mempertahankan koordinat dan urutan PSD,
    // bukan disusun ulang berdasarkan kategori seperti sprite hasil slicing biasa.
    const psdGroups = new Map<string, Part[]>();
    const ordinary: Part[] = [];
    for (const part of missing) {
      if (part.source?.kind === 'psd') {
        const key = part.source.file;
        const group = psdGroups.get(key) ?? [];
        group.push(part);
        psdGroups.set(key, group);
      } else ordinary.push(part);
    }

    let layers = state.layers;
    const added: Layer[] = [];
    for (const group of psdGroups.values()) {
      const first = group[0].source!;
      const orderedPsd = [...group].sort((a, b) => a.source!.stack - b.source!.stack);
      for (const part of orderedPsd) {
        const src = part.source!;
        // Pusat dokumen PSD menjadi (0,0); tiap pivot tetap di pusat layer.
        const x = src.left + part.w / 2 - src.docW / 2;
        const y = src.top + part.h / 2 - src.docH / 2;
        const layer = newLayerFromPart(crypto.randomUUID(), part, Math.round(x), Math.round(y));
        layer.opacity = Math.max(0, Math.min(1, src.opacity));
        added.push(layer);
      }
      // Urutan global PSD dipertahankan dari belakang ke depan.
      void first;
    }
    if (ordinary.length) {
      const headLayer = state.layers.find((l) => partById.get(l.partId)?.category === 'head');
      const ox = headLayer?.x ?? 0;
      const oy = headLayer?.y ?? 0;
      const placements = new Map(
        suggestPlacement(ordinary.map((p) => ({ id: p.id, category: p.category, w: p.w, h: p.h }))).map((r) => [r.partId, r]),
      );
      for (const part of [...ordinary].sort((a, b) => categoryZ(a.category) - categoryZ(b.category))) {
        const pl = placements.get(part.id)!;
        const layer = newLayerFromPart(crypto.randomUUID(), part, Math.round(pl.x + ox), Math.round(pl.y + oy));
        layers = insertByZ(layers, layer, categoryZ(part.category), (l) =>
          categoryZ(partById.get(l.partId)?.category ?? 'custom'),
        );
        added.push(layer);
      }
    }
    if (psdGroups.size) {
      // PSD ditambahkan sebagai satu tumpukan; part yang bukan PSD tetap memakai aturan kategori.
      layers = [...layers, ...added.filter((l) => partById.get(l.partId)?.source?.kind === 'psd')];
    }
    const lastId = added[added.length - 1]?.id ?? null;
    selected = new Set(added.map((l) => l.id));
    primary = lastId;
    state = { ...state, layers };
    commit(state);
    fitView();
    say(`${added.length} bagian ditambahkan; posisi layer PSD dipertahankan dari dokumen sumber.`);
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
    pilih: 'Ketuk layer untuk memilih (ketuk lagi di titik yang sama untuk layer di belakangnya). Seret untuk memindah; bulatan ungu memutar, kotak ungu menskala. Dua jari: geser dan zoom.',
    pindah: 'Seret layer terpilih untuk memindah. Dua jari: geser dan zoom kanvas.',
    putar: 'Seret di mana saja untuk memutar layer terpilih mengelilingi pivot. Dua jari: geser dan zoom.',
    skala: 'Seret menjauh atau mendekati pivot untuk menskala layer terpilih. Dua jari: geser dan zoom.',
    pivot: 'Ketuk atau seret di kanvas untuk memindahkan pivot layer terpilih (tampilan layer tidak bergeser).',
    tembus: 'Ketuk kanvas untuk melihat semua layer di titik itu, lalu pilih salah satu (layer penutup tidak disembunyikan).',
  };
  const toolBtns = new Map<Tool, HTMLButtonElement>();
  const toolDefs: Array<[Tool, IconName, string, string]> = [
    ['pilih', 'cursor', 'Pilih', 'Pilih, geser, putar, dan skala layer'],
    ['pindah', 'move', 'Pindah', 'Mode pindah'],
    ['putar', 'rotate', 'Putar', 'Mode putar'],
    ['skala', 'fit', 'Skala', 'Mode skala'],
    ['pivot', 'pivot', 'Pivot', 'Atur pivot layer'],
    ['tembus', 'layers', 'Tembus', 'Pilih tembus: pilih layer yang tertutup'],
  ];
  for (const [id, ic, text, label] of toolDefs) {
    toolBtns.set(id, ibtn(ic, label, () => {
      tool = id;
      hidePicker();
      say(TOOL_HINT[id], 'info');
      syncUI();
    }, { cls: 'tool-btn', text, pressed: id === tool }));
  }
  const btnSnap = ibtn('sort', 'Tempel ke kelipatan (snap): sudut 15 derajat, skala 0,05, geser 4 px', () => {
    snapOn = !snapOn;
    say(snapOn ? 'Snap aktif: sudut 15 derajat, skala 0,05, geser 4 px.' : 'Snap mati.', 'info');
    syncUI();
  }, { cls: 'tool-btn', text: 'Snap', pressed: false });
  const btnMulti = ibtn('check-square', 'Pilih banyak layer (ketuk untuk menambah atau mengurangi)', () => {
    multi = !multi;
    say(multi ? 'Mode pilih banyak: ketuk layer di kanvas atau daftar untuk menambah/mengurangi pilihan.' : 'Mode pilih satu.', 'info');
    syncUI();
  }, { cls: 'tool-btn', text: 'Banyak', pressed: false });
  ws.setTools([...toolBtns.values(), btnSnap, btnMulti]);

  // ---------- Pustaka Aset (dikelompokkan per sprite sheet) ----------
  // Pustaka adalah sumber bersama proyek: tidak terikat satu model. Menambah bagian ke kanvas hanya
  // membuat layer di model aktif yang merujuk bagian yang sama (tanpa menyalin gambar).
  let pQuery = '';
  let pCat = ALL_CATEGORIES;
  let pSheet = ALL_CATEGORIES;
  let pSort: PartSort = 'urut';
  const collapsed = new Set<string>();
  let pMulti = false;
  const pPicked = new Set<string>();

  const pCatSel = h(
    'select',
    { 'aria-label': 'Filter kategori bagian' },
    h('option', { value: ALL_CATEGORIES }, 'Semua kategori'),
    ...CATEGORIES.map((c) => h('option', { value: c.id }, c.label)),
  );
  const sheetsWithParts = assets.filter((a) => parts.some((p) => p.assetId === a.id));
  const pSheetSel = h(
    'select',
    { 'aria-label': 'Filter sprite sheet' },
    h('option', { value: ALL_CATEGORIES }, 'Semua sprite sheet'),
    ...sheetsWithParts.map((a) => h('option', { value: a.id }, a.name)),
  );
  const pSortSel = h(
    'select',
    { 'aria-label': 'Urutkan bagian' },
    h('option', { value: 'urut' }, 'Urutan baca'),
    h('option', { value: 'nama' }, 'Nama A-Z'),
    h('option', { value: 'ukuran' }, 'Ukuran terbesar'),
    h('option', { value: 'kategori' }, 'Kategori'),
  );
  const filterActive = () => pCat !== ALL_CATEGORIES || pSheet !== ALL_CATEGORIES || pSort !== 'urut';
  const pBar = listToolbar({
    placeholder: 'Cari bagian',
    onSearch: (v) => {
      pQuery = v;
      renderParts();
    },
    filters: [pSheetSel, pCatSel, pSortSel],
    actions: [ibtn('wand', 'Susun otomatis bagian yang belum ada', autoArrange)],
  });
  pSheetSel.addEventListener('change', () => {
    pSheet = pSheetSel.value;
    pBar.setFilterActive(filterActive());
    renderParts();
  });
  pCatSel.addEventListener('change', () => {
    pCat = pCatSel.value;
    pBar.setFilterActive(filterActive());
    renderParts();
  });
  pSortSel.addEventListener('change', () => {
    pSort = pSortSel.value as PartSort;
    pBar.setFilterActive(filterActive());
    renderParts();
  });
  const pCount = h('p', { class: 'list-meta', role: 'status' });
  const pList = h('div', { class: 'panel-scroll', role: 'list', 'aria-label': 'Pustaka aset per sprite sheet' });

  const btnPickMode = tbtnSmall('check-square', 'Pilih banyak', () => {
    pMulti = !pMulti;
    if (!pMulti) pPicked.clear();
    renderParts();
  });
  const btnAddPicked = tbtnSmall('plus', 'Tambahkan terpilih', () => {
    const list = parts.filter((p) => pPicked.has(p.id));
    if (list.length === 0) return;
    addParts(list);
    pPicked.clear();
    renderParts();
  });
  const pTools = h('div', { class: 'row wrap lib-tools' }, btnPickMode, btnAddPicked);

  const modelBarHost = modelBar({
    ctx,
    projectId,
    models: allModels,
    active: model,
    beforeChange: () => flush(),
    onError: (m) => say(m, 'err'),
  });
  const modelDetails = h('details', { class: 'model-details' }, h('summary', {}, `Model: ${model.name}`), modelBarHost);
  const partsPanel = h('div', { class: 'panel' }, modelDetails, pBar.el, pTools, pList);

  /** Seret sebuah bagian dari pustaka ke kanvas (pointer, bekerja di layar sentuh). */
  function startLibraryDrag(part: Part, ev: PointerEvent) {
    const handle = ev.currentTarget as HTMLElement;
    ev.preventDefault();
    handle.setPointerCapture(ev.pointerId);
    let ghost: HTMLElement | null = null;
    const move = (e: PointerEvent) => {
      if (!ghost) {
        ghost = h('div', { class: 'drag-ghost' }, part.name);
        document.body.append(ghost);
      }
      ghost.style.left = `${e.clientX}px`;
      ghost.style.top = `${e.clientY}px`;
    };
    const end = (e: PointerEvent) => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', end);
      handle.removeEventListener('pointercancel', end);
      ghost?.remove();
      if (!ghost || e.type === 'pointercancel') return;
      const rect = stage.canvas.getBoundingClientRect();
      if (e.clientX >= rect.left && e.clientX <= rect.right && e.clientY >= rect.top && e.clientY <= rect.bottom) {
        addPart(part, vp.screenToWorld({ x: e.clientX - rect.left, y: e.clientY - rect.top }));
      } else {
        say('Lepaskan di atas kanvas untuk menambahkan bagian.', 'info');
      }
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', end);
    handle.addEventListener('pointercancel', end);
  }

  function partRow(part: Part, n: number, sheetName: string): HTMLElement {
    const bmp = bitmaps.get(part.assetId);
    const thumb = h('div', { class: 'thumb tiny' });
    if (bmp) lazyThumb(thumb, () => partThumbnail(bmp, part, 36), pList);
    const grip = h(
      'button',
      {
        type: 'button',
        class: 'ibtn sm grip',
        'aria-label': `Seret ${part.name} ke kanvas`,
        title: 'Seret ke kanvas',
        onpointerdown: (e: PointerEvent) => startLibraryDrag(part, e),
      },
      icon('move'),
    );
    const lead = pMulti
      ? h('input', {
          type: 'checkbox',
          class: 'pick',
          'aria-label': `Pilih ${part.name}`,
          checked: pPicked.has(part.id),
          onchange: (e: Event) => {
            if ((e.target as HTMLInputElement).checked) pPicked.add(part.id);
            else pPicked.delete(part.id);
          },
        })
      : null;
    return h(
      'div',
      { class: `item${n ? ' used' : ''}`, role: 'listitem' },
      lead,
      thumb,
      h(
        'div',
        { class: 'main' },
        h('span', { class: 'name' }, part.name),
        h('span', { class: 'sub' }, `${categoryLabel(part.category)} · ${sheetName}`),
      ),
      n ? h('span', { class: 'chip used-chip', title: 'Dipakai di model aktif' }, `\u00d7${n}`) : null,
      grip,
      ibtn('plus', `Tambah ${part.name} ke kanvas`, () => addPart(part), { cls: 'sm' }),
    );
  }

  function renderParts() {
    const counts = partUsageCount(state);
    const sorted = filterSort(parts, { query: pQuery, category: pCat, sort: pSort });
    const groups = groupPartsBySheet(sorted, assets.map((a) => a.id), { assetId: pSheet === ALL_CATEGORIES ? null : pSheet });
    const total = groups.reduce((n, g) => n + g.parts.length, 0);
    pCount.textContent = total === parts.length ? `${parts.length} bagian dari ${groups.length} sprite sheet` : `${total} dari ${parts.length} bagian`;
    btnPickMode.classList.toggle('on', pMulti);
    btnAddPicked.hidden = !pMulti;
    if (groups.length === 0) {
      replaceKeepScroll(pList, [pCount, h('p', { class: 'empty-note' }, 'Tidak ada bagian yang cocok dengan pencarian atau filter.')]);
      return;
    }
    const searching = pQuery.trim() !== '' || pCat !== ALL_CATEGORIES;
    const nodes: Node[] = [pCount];
    for (const g of groups) {
      const asset = assets.find((a) => a.id === g.assetId);
      const name = asset?.name ?? 'Sprite sheet';
      const open = searching || !collapsed.has(g.assetId);
      const usedHere = g.parts.filter((p) => counts.has(p.id)).length;
      nodes.push(
        h(
          'div',
          { class: 'sheet-group', role: 'group', 'aria-label': name },
          h(
            'button',
            {
              type: 'button',
              class: 'sheet-head',
              'aria-expanded': String(open),
              onclick: () => {
                if (collapsed.has(g.assetId)) collapsed.delete(g.assetId);
                else collapsed.add(g.assetId);
                renderParts();
              },
            },
            icon(open ? 'chevron-down' : 'chevron-up', { size: 18 }),
            h('span', { class: 'name' }, name),
            h('span', { class: 'sub' }, `${g.parts.length} bagian${usedHere ? ` · ${usedHere} dipakai` : ''}`),
          ),
          open ? h('div', { class: 'sheet-body' }, ...g.parts.map((part) => partRow(part, counts.get(part.id) ?? 0, name))) : null,
        ),
      );
    }
    replaceKeepScroll(pList, nodes);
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
    setPressed(btnSnap, snapOn);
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
