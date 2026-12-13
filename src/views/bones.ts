import { autoRig, bindByCategory, type AutoLayer } from '../core/autoRig';
import { transformOf } from '../core/assemblyOps';
import { CATEGORIES, categoryLabel } from '../core/categories';
import { createStage } from '../canvasKit';
import type { View } from '../context';
import { emptyState, h } from '../dom';
import { layerBounds, unionRects, type Point, type Rect } from '../core/geometry';
import { History } from '../core/history';
import { icon, type IconName } from '../icons';
import { ALL_CATEGORIES, matchesQuery } from '../listing';
import type { Layer, Part } from '../core/model';
import {
  BONE_ROLES,
  DEG,
  MIN_LENGTH,
  ROLE_LABELS,
  RigError,
  addBone,
  applyPose,
  bindLayer,
  boundLayerIds,
  clampDelta,
  computeWorld,
  descendantsOf,
  localFromWorld,
  makeBone,
  normAngle,
  orderedTree,
  pruneBindings,
  removeBone,
  canReparent,
  reparentBone,
  setBoneHeadWorld,
  setBoneTipWorld,
  uniqueBoneName,
  updateBone,
  type Bone,
  type BoneRole,
  type BoneWorld,
  type Pose,
  type RigState,
} from '../core/rig';
import { DEFAULT_FRAME, TEMPLATES, templateById, type Frame } from '../core/rigTemplates';
import { loadSheet, partThumbnail, releaseSheets } from '../sheet';
import { ibtn, lazyThumb, listToolbar, numberField, panelTitle, replaceKeepScroll, setPressed, tbtn } from '../ui';
import { Viewport } from '../core/viewport';
import { attachGestures } from '../gestures';
import { createWorkspace } from '../workspace';

type Tool = 'pilih' | 'tambah' | 'pose';
type Drag =
  | { kind: 'head'; id: string; orig: RigState; grab: Point }
  | { kind: 'tip'; id: string; orig: RigState }
  | { kind: 'draw'; start: Point; cur: Point; parent: string | null }
  | { kind: 'pose'; id: string }
  | null;

const HIT_PX = 22;
const SNAP_PX = 28;
const NEXT_ROLE: Partial<Record<BoneRole, BoneRole>> = { waist: 'abdomen', abdomen: 'chest', chest: 'neck', neck: 'head' };

export const bonesView: View = async (ctx) => {
  const projectId = ctx.getCurrentProjectId();
  const project = projectId ? await ctx.store.getProject(projectId) : undefined;
  if (!projectId || !project) {
    return h(
      'div',
      { class: 'stack' },
      h('h1', {}, 'Bone Editor'),
      emptyState(
        'Belum ada proyek aktif',
        'Pilih atau buat proyek terlebih dahulu.',
        h('a', { class: 'btn primary', href: '#/proyek' }, 'Ke halaman Proyek'),
      ),
    );
  }
  const parts = await ctx.store.listParts(projectId);
  const model = await ctx.store.getActiveModel(projectId);
  const assembly = await ctx.store.getAssembly(model.id);
  const partById = new Map<string, Part>(parts.map((p) => [p.id, p]));
  const layers: Layer[] = (assembly?.layers ?? []).filter((l) => partById.has(l.partId));
  if (layers.length === 0) {
    return h(
      'div',
      { class: 'stack' },
      h('h1', {}, 'Bone Editor'),
      emptyState(
        'Rakitan karakter masih kosong',
        'Susun layer karakter di halaman Rakit terlebih dahulu; rig mengikat layer ke bone.',
        h('a', { class: 'btn primary', href: '#/rakit' }, 'Ke Rakit karakter'),
      ),
    );
  }

  const assets = await ctx.store.listAssets(projectId);
  const bitmaps = new Map<string, ImageBitmap>();
  for (const a of assets) {
    if (parts.some((p) => p.assetId === a.id)) bitmaps.set(a.id, await loadSheet(a));
  }
  ctx.onLeave(() => releaseSheets());

  const layerIds = new Set(layers.map((l) => l.id));
  const layerName = (l: Layer) => partById.get(l.partId)?.name ?? '(hilang)';
  const layerCategory = (l: Layer) => partById.get(l.partId)?.category ?? 'custom';
  const layerById = new Map(layers.map((l) => [l.id, l]));

  const saved = await ctx.store.getRig(model.id);
  let state: RigState = {
    bones: saved?.bones ?? [],
    bindings: pruneBindings(saved?.bindings ?? [], layerIds),
  };
  let templateId: string | null = saved?.template ?? null;
  const history = new History<RigState>(state);

  let sel: string | null = null;
  let tool: Tool = 'pilih';
  let pose: Pose = {};
  let playing = false;
  let drag: Drag = null;
  let listDirty = true;
  const vp = new Viewport();

  const ws = createWorkspace({ title: `Rig: ${project.name}`, backHref: '#/rakit', backLabel: 'Kembali ke Rakit karakter' });
  ctx.onLeave(() => ws.dispose());
  ws.setSave('saved');
  const say = (text: string, kind: 'ok' | 'err' | 'info' = 'ok') => ws.toast(text, kind);

  // ---------- Simpan otomatis ----------
  let saveTimer: number | undefined;
  let saving: Promise<void> = Promise.resolve();
  let dirty = false;

  function flush(): Promise<void> {
    if (saveTimer !== undefined) window.clearTimeout(saveTimer);
    saveTimer = undefined;
    if (!dirty) return saving;
    dirty = false;
    const snapshot: RigState = JSON.parse(JSON.stringify(state));
    const tpl = templateId;
    saving = saving.then(async () => {
      try {
        await ctx.store.saveRig(model.id, { projectId: project!.id, bones: snapshot.bones, bindings: snapshot.bindings, template: tpl, updatedAt: Date.now() });
        if (!dirty) ws.setSave('saved');
      } catch (err) {
        ws.setSave('error');
        say(err instanceof Error ? err.message : 'Gagal menyimpan rig.', 'err');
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

  function commit(next: RigState) {
    state = next;
    if (sel && !state.bones.some((b) => b.id === sel)) sel = null;
    if (history.push(next)) {
      listDirty = true;
      scheduleSave();
    }
    syncUI();
  }

  /** Menjalankan operasi rig; galat validasi ditampilkan sebagai pesan, bukan merusak data. */
  function run(fn: (s: RigState) => RigState, okMsg?: string) {
    try {
      commit(fn(state));
      if (okMsg) say(okMsg);
    } catch (err) {
      say(err instanceof RigError || err instanceof Error ? err.message : 'Operasi gagal.', 'err');
      syncUI();
    }
  }

  function applyHistory(next: RigState | null) {
    if (!next) return;
    state = next;
    if (sel && !state.bones.some((b) => b.id === sel)) sel = null;
    listDirty = true;
    scheduleSave();
    syncUI();
  }

  const boneOf = (id: string | null) => (id ? state.bones.find((b) => b.id === id) : undefined);
  const selBone = () => boneOf(sel);

  // ---------- Geometri dunia ----------
  const sizeOf = (l: Layer) => partById.get(l.partId)!;
  function contentBounds(): Rect {
    let r: Rect | null = null;
    for (const l of layers) {
      if (!l.visible) continue;
      const b = layerBounds(transformOf(l, sizeOf(l)));
      r = r ? unionRects(r, b) : b;
    }
    return r ?? { x: -300, y: -300, w: 600, h: 600 };
  }
  function frame(): Frame {
    if (layers.length === 0) return DEFAULT_FRAME;
    const b = contentBounds();
    return { cx: b.x + b.w / 2, top: b.y, bottom: b.y + b.h };
  }
  function autoLayers(): AutoLayer[] {
    return layers.map((l) => ({
      id: l.id,
      name: layerName(l),
      category: layerCategory(l),
      bounds: layerBounds(transformOf(l, sizeOf(l))),
    }));
  }

  // ---------- Kanvas ----------
  let restWorld = computeWorld(state.bones);
  let shownWorld: Map<string, BoneWorld> = restWorld;
  let shownLayers: Layer[] = layers;
  function refreshWorld() {
    try {
      restWorld = computeWorld(state.bones);
      const posed = tool === 'pose' || playing;
      shownWorld = posed ? computeWorld(state.bones, pose) : restWorld;
      shownLayers = posed ? applyPose(layers, state, pose) : layers;
    } catch {
      restWorld = new Map();
      shownWorld = restWorld;
      shownLayers = layers;
    }
  }
  refreshWorld();

  const stage = createStage(
    (c, w, hh) => {
      refreshWorld();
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

      const posed = tool === 'pose' || playing;
      for (const l of shownLayers) {
        if (!l.visible) continue;
        const part = partById.get(l.partId);
        const bmp = part && bitmaps.get(part.assetId);
        if (!part || !bmp) continue;
        c.save();
        c.globalAlpha = l.opacity * (posed ? 1 : 0.55);
        c.translate(vp.tx + l.x * vp.scale, vp.ty + l.y * vp.scale);
        c.rotate(l.rotation);
        c.scale(vp.scale * l.scaleX, vp.scale * l.scaleY);
        c.imageSmoothingEnabled = true;
        c.drawImage(bmp, part.x, part.y, part.w, part.h, -l.pivotX, -l.pivotY, part.w, part.h);
        c.restore();
      }

      // layer terikat ke bone terpilih
      if (sel) {
        c.setLineDash([5, 4]);
        c.strokeStyle = '#4ade80';
        c.lineWidth = 1.5;
        for (const id of boundLayerIds(state.bindings, sel)) {
          const l = shownLayers.find((x) => x.id === id);
          if (!l || !partById.get(l.partId)) continue;
          const b = layerBounds(transformOf(l, sizeOf(l)));
          const a = vp.worldToScreen({ x: b.x, y: b.y });
          c.strokeRect(a.x, a.y, b.w * vp.scale, b.h * vp.scale);
        }
        c.setLineDash([]);
      }

      // bone
      for (const b of state.bones) {
        const bw = shownWorld.get(b.id);
        if (!bw) continue;
        const isSel = b.id === sel;
        const p0 = vp.worldToScreen({ x: bw.x, y: bw.y });
        const p1 = vp.worldToScreen({ x: bw.tipX, y: bw.tipY });
        const dx = p1.x - p0.x;
        const dy = p1.y - p0.y;
        const len = Math.hypot(dx, dy);
        const ux = len > 0 ? dx / len : 1;
        const uy = len > 0 ? dy / len : 0;
        const wd = Math.min(9, Math.max(3, len * 0.12));
        const mx = p0.x + ux * Math.min(len * 0.2, 18);
        const my = p0.y + uy * Math.min(len * 0.2, 18);
        c.beginPath();
        c.moveTo(p0.x, p0.y);
        c.lineTo(mx - uy * wd, my + ux * wd);
        c.lineTo(p1.x, p1.y);
        c.lineTo(mx + uy * wd, my - ux * wd);
        c.closePath();
        c.fillStyle = isSel ? 'rgba(167,139,250,.75)' : 'rgba(251,191,36,.35)';
        c.fill();
        c.lineWidth = isSel ? 2 : 1.25;
        c.strokeStyle = isSel ? '#a78bfa' : 'rgba(251,191,36,.9)';
        c.stroke();
        c.fillStyle = isSel ? '#ede9fe' : '#fde68a';
        c.beginPath();
        c.arc(p0.x, p0.y, isSel ? 7 : 4.5, 0, Math.PI * 2);
        c.fill();
        if (isSel && tool !== 'pose') {
          c.fillStyle = '#4ade80';
          c.fillRect(p1.x - 8, p1.y - 8, 16, 16);
        }
        if (isSel) {
          c.fillStyle = '#fff';
          c.font = '12px system-ui, sans-serif';
          c.textBaseline = 'bottom';
          c.fillText(b.name, p0.x + 10, p0.y - 8);
        }
      }

      if (drag?.kind === 'draw') {
        const a = vp.worldToScreen(drag.start);
        const e = vp.worldToScreen(drag.cur);
        c.setLineDash([6, 4]);
        c.strokeStyle = '#4ade80';
        c.lineWidth = 2.5;
        c.beginPath();
        c.moveTo(a.x, a.y);
        c.lineTo(e.x, e.y);
        c.stroke();
        c.setLineDash([]);
      }
    },
    (w, hh) => fitView(w, hh),
    (w, hh, pw, ph) => vp.panBy((w - pw) / 2, (hh - ph) / 2),
    vp,
  );
  ctx.onLeave(() => stage.dispose());

  function fitView(w?: number, hh?: number) {
    const s = stage.size();
    let r = contentBounds();
    for (const bw of restWorld.values()) {
      r = unionRects(r, { x: Math.min(bw.x, bw.tipX), y: Math.min(bw.y, bw.tipY), w: Math.abs(bw.tipX - bw.x), h: Math.abs(bw.tipY - bw.y) });
    }
    vp.fit(r, w ?? s.w, hh ?? s.h, 24);
    stage.invalidate();
  }

  const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

  /** Jarak titik layar ke segmen bone yang sedang ditampilkan. */
  function distToBone(screen: Point, bw: BoneWorld): number {
    const a = vp.worldToScreen({ x: bw.x, y: bw.y });
    const b = vp.worldToScreen({ x: bw.tipX, y: bw.tipY });
    const vx = b.x - a.x;
    const vy = b.y - a.y;
    const l2 = vx * vx + vy * vy;
    const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((screen.x - a.x) * vx + (screen.y - a.y) * vy) / l2));
    return Math.hypot(screen.x - (a.x + t * vx), screen.y - (a.y + t * vy));
  }

  function hitBone(screen: Point): Bone | null {
    let best: Bone | null = null;
    let bestD = HIT_PX;
    for (const b of state.bones) {
      const bw = shownWorld.get(b.id);
      if (!bw) continue;
      const d = distToBone(screen, bw);
      if (d <= bestD) {
        best = b;
        bestD = d;
      }
    }
    return best;
  }

  /** Bone yang ujungnya dekat titik layar (untuk menyambung bone baru). Bone terpilih diutamakan. */
  function snapParent(screen: Point): { bone: Bone; at: Point } | null {
    let best: { bone: Bone; at: Point; d: number } | null = null;
    for (const b of state.bones) {
      const bw = restWorld.get(b.id);
      if (!bw) continue;
      const d = dist(screen, vp.worldToScreen({ x: bw.tipX, y: bw.tipY })) - (b.id === sel ? 8 : 0);
      if (d <= SNAP_PX && (!best || d < best.d)) best = { bone: b, at: { x: bw.tipX, y: bw.tipY }, d };
    }
    return best;
  }

  const detach = attachGestures(
    stage.canvas,
    vp,
    {
      onDragStart(screen) {
        const world = vp.screenToWorld(screen);
        if (tool === 'tambah') {
          const snap = snapParent(screen);
          const start = snap ? snap.at : world;
          drag = { kind: 'draw', start, cur: world, parent: snap ? snap.bone.id : null };
          return true;
        }
        if (tool === 'pose') {
          const hit = hitBone(screen);
          if (!hit) return false;
          sel = hit.id;
          drag = { kind: 'pose', id: hit.id };
          syncUI();
          return true;
        }
        const b = selBone();
        const bw = b && restWorld.get(b.id);
        if (b && bw) {
          if (dist(screen, vp.worldToScreen({ x: bw.tipX, y: bw.tipY })) <= HIT_PX + 4) {
            drag = { kind: 'tip', id: b.id, orig: state };
            return true;
          }
          if (distToBone(screen, bw) <= HIT_PX || dist(screen, vp.worldToScreen({ x: bw.x, y: bw.y })) <= HIT_PX) {
            drag = { kind: 'head', id: b.id, orig: state, grab: { x: world.x - bw.x, y: world.y - bw.y } };
            return true;
          }
        }
        return false;
      },
      onDragMove(screen) {
        if (!drag) return;
        const world = vp.screenToWorld(screen);
        try {
          if (drag.kind === 'draw') {
            drag.cur = world;
          } else if (drag.kind === 'head') {
            state = setBoneHeadWorld(drag.orig, drag.id, world.x - drag.grab.x, world.y - drag.grab.y);
          } else if (drag.kind === 'tip') {
            state = setBoneTipWorld(drag.orig, drag.id, world.x, world.y);
          } else {
            const b = boneOf(drag.id);
            const pw = b && b.parentId ? shownWorld.get(b.parentId) : undefined;
            const own = b && shownWorld.get(b.id);
            if (b && own) {
              const target = Math.atan2(world.y - own.y, world.x - own.x);
              const base = (pw ? pw.rot : 0) + b.rotation;
              pose = { ...pose, [b.id]: clampDelta(b, normAngle(target - base)) };
              refreshPoseSlider();
            }
          }
        } catch {
          /* geometri tidak valid selama seret: abaikan frame ini */
        }
        stage.invalidate();
      },
      onDragEnd() {
        const was = drag;
        drag = null;
        if (!was) return;
        if (was.kind === 'draw') {
          finishDraw(was);
        } else if (was.kind === 'head' || was.kind === 'tip') {
          commit(state);
        }
        stage.invalidate();
      },
      onDragCancel() {
        drag = null;
        state = history.current;
        stage.invalidate();
      },
      onTap(screen) {
        if (tool === 'tambah') {
          say('Seret di kanvas dari titik awal ke titik ujung untuk membuat bone. Mulai dari ujung bone lain untuk menyambungnya sebagai anak.', 'info');
          return;
        }
        const hit = hitBone(screen);
        sel = hit ? hit.id : null;
        syncUI();
      },
    },
    () => stage.invalidate(),
  );
  ctx.onLeave(detach);

  // ---------- Aksi ----------
  function suggestRole(parent: Bone | undefined): BoneRole {
    const next = parent ? NEXT_ROLE[parent.role] : undefined;
    if (next && !state.bones.some((b) => b.role === next)) return next;
    return 'custom';
  }

  function finishDraw(d: Extract<Drag, { kind: 'draw' }>) {
    const length = Math.hypot(d.cur.x - d.start.x, d.cur.y - d.start.y);
    if (length * vp.scale < 12) return;
    const parent = boneOf(d.parent);
    const role = suggestRole(parent);
    const rot = Math.atan2(d.cur.y - d.start.y, d.cur.x - d.start.x);
    const pw = parent ? restWorld.get(parent.id) ?? null : null;
    const local = localFromWorld(pw, d.start.x, d.start.y, rot);
    const bone = makeBone({
      id: crypto.randomUUID(),
      name: uniqueBoneName(state.bones, role === 'custom' ? 'Bone' : ROLE_LABELS[role]),
      parentId: parent ? parent.id : null,
      role,
      x: Math.round(local.x * 10) / 10,
      y: Math.round(local.y * 10) / 10,
      rotation: local.rotation,
      length: Math.max(MIN_LENGTH, Math.round(length)),
    });
    sel = bone.id;
    run((s) => addBone(s, bone), `Bone "${bone.name}" ditambahkan.`);
  }

  function addChildOfSelected() {
    const p = selBone();
    if (!p) {
      say('Pilih bone induk terlebih dahulu, atau gunakan alat Tambah untuk membuat bone akar.', 'err');
      return;
    }
    const role = suggestRole(p);
    const bone = makeBone({
      id: crypto.randomUUID(),
      name: uniqueBoneName(state.bones, role === 'custom' ? 'Bone' : ROLE_LABELS[role]),
      parentId: p.id,
      role,
      x: p.length,
      y: 0,
      rotation: 0,
      length: Math.max(20, Math.round(p.length * 0.8)),
    });
    sel = bone.id;
    run((s) => addBone(s, bone), `Bone "${bone.name}" ditambahkan sebagai anak "${p.name}".`);
  }

  function replaceRig(bones: Bone[], bindings: RigState['bindings'], tpl: string | null, msg: string) {
    if (state.bones.length > 0 && !window.confirm('Rig yang ada akan diganti. Perubahan dapat dibatalkan dengan Undo. Lanjutkan?')) return;
    templateId = tpl;
    sel = bones[0]?.id ?? null;
    run(() => ({ bones, bindings }), msg);
    fitView();
  }

  function applyTemplate(id: string) {
    const t = templateById(id);
    if (!t) return;
    const bones = t.build(frame(), () => crypto.randomUUID());
    const bindings = bindByCategory(autoLayers(), bones);
    replaceRig(bones, bindings, id, `Template "${t.label}" diterapkan. ${bindings.length} layer terikat otomatis; periksa di panel Mapping.`);
  }

  function runAutoRig() {
    const res = autoRig(autoLayers(), () => crypto.randomUUID());
    if (res.bones.length === 0) {
      say('Auto-rig tidak menemukan bagian badan. Atur kategori bagian (kepala, dada, dst.) di Slicer atau Kelola bagian, atau gunakan template.', 'err');
      return;
    }
    const r = res.report;
    const parts: string[] = [`${res.bones.length} bone dibuat`, `${res.bindings.length} layer terikat`];
    if (r.missingRoles.length) parts.push(`slot kosong: ${r.missingRoles.map((x) => ROLE_LABELS[x]).join(', ')}`);
    if (r.unbound.length) parts.push(`${r.unbound.length} layer belum terikat`);
    replaceRig(res.bones, res.bindings, null, `Draft auto-rig: ${parts.join('; ')}. Ini hanya draft; perbaiki secara manual.`);
  }

  function clearRig() {
    if (state.bones.length === 0) return;
    if (!window.confirm('Hapus semua bone dan ikatan layer? Dapat dibatalkan dengan Undo.')) return;
    templateId = null;
    sel = null;
    run(() => ({ bones: [], bindings: [] }), 'Semua bone dihapus.');
  }

  // ---------- Uji gerak ----------
  let raf = 0;
  let t0 = 0;
  function loop(ts: number) {
    if (!playing) return;
    if (!t0) t0 = ts;
    const t = (ts - t0) / 1000;
    const depth = new Map(orderedTree(state.bones).map((x) => [x.bone.id, x.depth]));
    const next: Pose = {};
    for (const b of state.bones) {
      const amp = b.limitOn ? Math.min(Math.abs(b.limitMin), Math.abs(b.limitMax)) * 0.7 : 15 * DEG;
      next[b.id] = amp * Math.sin(t * Math.PI + (depth.get(b.id) ?? 0) * 0.7);
    }
    pose = next;
    stage.invalidate();
    raf = requestAnimationFrame(loop);
  }
  function setPlaying(on: boolean) {
    playing = on;
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    t0 = 0;
    if (on) {
      if (state.bones.length === 0) {
        playing = false;
        say('Buat rig terlebih dahulu sebelum menguji gerakan.', 'err');
      } else {
        tool = 'pose';
        say('Animasi uji: setiap bone berayun dalam batas rotasinya. Hanya pratinjau, tidak disimpan.', 'info');
        raf = requestAnimationFrame(loop);
      }
    } else {
      pose = {};
    }
    syncUI();
  }
  ctx.onLeave(() => {
    playing = false;
    if (raf) cancelAnimationFrame(raf);
  });

  function setTool(t: Tool) {
    if (t !== 'pose' && playing) {
      playing = false;
      if (raf) cancelAnimationFrame(raf);
    }
    if (t !== 'pose') pose = {};
    tool = t;
    say(TOOL_HINT[t], 'info');
    syncUI();
  }

  // ---------- Toolbar dan menu ----------
  const btnUndo = ibtn('undo', 'Urungkan (Undo)', () => applyHistory(history.undo()));
  const btnRedo = ibtn('redo', 'Ulangi (Redo)', () => applyHistory(history.redo()));
  ws.setHeaderActions([btnUndo, btnRedo]);
  ws.setMenu([
    { icon: 'fit', label: 'Pas layar', onClick: () => fitView() },
    { icon: 'trash', label: 'Hapus semua bone', onClick: clearRig },
    { icon: 'layers', label: 'Rakit karakter', href: '#/rakit' },
    { icon: 'scissors', label: 'Pustaka dan Slicer', href: '#/pustaka' },
    { icon: 'home', label: 'Beranda', href: '#/' },
  ]);
  ws.setCanvasOverlay([ibtn('fit', 'Pas layar', () => fitView())]);
  ws.canvasHost.append(stage.wrap);

  const TOOL_HINT: Record<Tool, string> = {
    pilih: 'Ketuk bone untuk memilih. Seret pivot (bulatan) atau badan bone terpilih untuk memindah; seret kotak hijau di ujung untuk mengubah rotasi dan panjang.',
    tambah: 'Seret dari titik awal ke titik ujung untuk membuat bone. Mulai dari ujung bone lain agar tersambung sebagai anak.',
    pose: 'Seret bone untuk menguji pose. Gerakan dibatasi batas rotasi dan hanya pratinjau (tidak disimpan).',
  };
  const toolBtns = new Map<Tool, HTMLButtonElement>();
  const toolDefs: Array<[Tool, IconName, string, string]> = [
    ['pilih', 'cursor', 'Pilih', 'Pilih dan ubah bone'],
    ['tambah', 'plus', 'Tambah', 'Tambah bone dengan menyeret'],
    ['pose', 'move', 'Pose', 'Uji pose dengan menyeret bone'],
  ];
  for (const [id, ic, text, label] of toolDefs) {
    toolBtns.set(id, ibtn(ic, label, () => setTool(id), { cls: 'tool-btn', text, pressed: id === tool }));
  }
  const btnPlay = ibtn('play', 'Jalankan animasi uji', () => setPlaying(!playing), { cls: 'tool-btn', text: 'Uji', pressed: false });
  ws.setTools([...toolBtns.values(), btnPlay]);

  // ---------- Panel Tulang (hierarki) ----------
  const treeList = h('div', { class: 'panel-scroll', role: 'tree', 'aria-label': 'Hierarki bone' });
  const treeBar = h('div', { class: 'panel-fixed' });
  const treePanel = h('div', { class: 'panel' }, treeBar, h('p', { class: 'list-meta' }, 'Seret ikon pindah ke bone lain untuk mengganti induk (lepas di area kosong = bone akar), atau pakai kolom Induk di Properti.'), treeList);
  const rowEls = new Map<string, HTMLElement>();

  function renderTreeBar() {
    treeBar.replaceChildren(
      ...(state.bones.length > 0
        ? [
            h(
              'div',
              { class: 'btn-grid' },
              ibtn('plus', 'Tambah bone anak dari bone terpilih', addChildOfSelected, { text: 'Anak' }),
              ibtn('wand', 'Buat draft auto-rig dari kategori sprite', runAutoRig, { text: 'Auto-rig' }),
              ibtn('trash', 'Hapus semua bone', clearRig, { text: 'Kosongkan', cls: 'danger' }),
            ),
          ]
        : []),
    );
  }

  function startNodes(): Node[] {
    const nodes: Node[] = [
      h('p', { class: 'muted small' }, 'Belum ada bone. Mulai dari template, draft auto-rig, atau buat dari nol dengan alat Tambah (template tidak mengunci proporsi; semua dapat diubah).'),
      panelTitle('Template kerangka'),
      ...TEMPLATES.map((t) =>
        h(
          'button',
          { type: 'button', class: 'item', style: 'text-align:left;cursor:pointer;color:inherit;font:inherit', onclick: () => applyTemplate(t.id) },
          icon('tree', { size: 22 }),
          h('span', { class: 'main' }, h('span', { class: 'name' }, t.label), h('span', { class: 'sub' }, t.description)),
        ),
      ),
      tbtn('wand', 'Auto-rig (draft dari kategori sprite)', runAutoRig, 'primary'),
      tbtn('bone', 'Buat dari nol (alat Tambah)', () => setTool('tambah')),
    ];
    return nodes;
  }

  function renderTree() {
    rowEls.clear();
    renderTreeBar();
    if (state.bones.length === 0) {
      replaceKeepScroll(treeList, startNodes());
      return;
    }
    const counts = new Map<string, number>();
    for (const b of state.bindings) counts.set(b.boneId, (counts.get(b.boneId) ?? 0) + 1);
    const tplSelect = h(
      'select',
      { 'aria-label': 'Ganti dengan template' },
      h('option', { value: '' }, 'Ganti dengan template...'),
      ...TEMPLATES.map((t) => h('option', { value: t.id }, t.label)),
    );
    tplSelect.addEventListener('change', () => {
      const v = tplSelect.value;
      tplSelect.value = '';
      if (v) applyTemplate(v);
    });
    const all = orderedTree(state.bones);
    const hasKids = new Set(state.bones.map((b) => b.parentId).filter((p): p is string => p !== null));
    // Cabang yang diciutkan menyembunyikan seluruh keturunannya.
    const hiddenBy: string[] = [];
    const tree = all.filter(({ bone, depth }) => {
      while (hiddenBy.length && all.find((x) => x.bone.id === hiddenBy[hiddenBy.length - 1])!.depth >= depth) hiddenBy.pop();
      const hidden = hiddenBy.length > 0;
      if (!hidden && collapsedBones.has(bone.id) && hasKids.has(bone.id)) hiddenBy.push(bone.id);
      return !hidden;
    });
    replaceKeepScroll(treeList, [
      ...tree.map(({ bone, depth }) => {
        const row = h(
          'div',
          { class: 'item', role: 'treeitem', 'data-id': bone.id, 'aria-expanded': hasKids.has(bone.id) ? String(!collapsedBones.has(bone.id)) : undefined, style: `margin-left:${Math.min(depth, 8) * 14}px` },
          hasKids.has(bone.id)
            ? ibtn(collapsedBones.has(bone.id) ? 'chevron-up' : 'chevron-down', collapsedBones.has(bone.id) ? `Buka cabang ${bone.name}` : `Ciutkan cabang ${bone.name}`, () => {
                if (collapsedBones.has(bone.id)) collapsedBones.delete(bone.id);
                else collapsedBones.add(bone.id);
                renderTree();
                syncUI();
              }, { cls: 'sm' })
            : null,
          icon('bone', { size: 20 }),
          h(
            'button',
            { type: 'button', class: 'main', 'aria-label': `Pilih bone ${bone.name}`, onclick: () => selectBone(bone.id) },
            h('span', { class: 'name' }, bone.name),
            h('span', { class: 'sub' }, `${ROLE_LABELS[bone.role]} · ${counts.get(bone.id) ?? 0} layer · panjang ${Math.round(bone.length)}`),
          ),
          h(
            'button',
            {
              type: 'button',
              class: 'ibtn sm grip',
              'aria-label': `Seret ${bone.name} ke induk baru`,
              title: 'Seret ke bone induk baru (atau pakai Induk di Properti)',
              onpointerdown: (e: PointerEvent) => startBoneDrag(bone, e),
            },
            icon('move'),
          ),
          ibtn('plus', `Tambah anak untuk ${bone.name}`, () => {
            sel = bone.id;
            addChildOfSelected();
          }, { cls: 'sm' }),
          ibtn('trash', `Hapus bone ${bone.name}`, () => {
            run((s) => removeBone(s, bone.id), `Bone "${bone.name}" dihapus; anaknya dipindah ke induk.`);
          }, { cls: 'sm danger' }),
        );
        rowEls.set(bone.id, row);
        return row;
      }),
      tplSelect,
    ]);
  }

  const collapsedBones = new Set<string>();

  /** Seret bone ke bone lain di hierarki untuk mengganti induk; pose dunia dipertahankan dan siklus ditolak. */
  function startBoneDrag(bone: Bone, ev: PointerEvent) {
    const handle = ev.currentTarget as HTMLElement;
    ev.preventDefault();
    handle.setPointerCapture(ev.pointerId);
    let moved = false;
    const clear = () => {
      [treeList, ...treeList.querySelectorAll('.drop-ok,.drop-bad,.dragging')].forEach((el) => el.classList.remove('drop-ok', 'drop-bad', 'dragging'));
    };
    const target = (e: PointerEvent): { id: string | null; el: Element } | null => {
      const at = document.elementFromPoint(e.clientX, e.clientY);
      if (!at || !treeList.contains(at)) return null;
      const row = at.closest('[data-id]');
      // Area kosong di daftar = jadikan bone akar (tanpa induk).
      return row && treeList.contains(row) ? { id: row.getAttribute('data-id'), el: row } : { id: null, el: treeList };
    };
    const move = (e: PointerEvent) => {
      moved = true;
      clear();
      rowEls.get(bone.id)?.classList.add('dragging');
      const t = target(e);
      if (t) t.el.classList.add(canReparent(state.bones, bone.id, t.id).ok ? 'drop-ok' : 'drop-bad');
    };
    const end = (e: PointerEvent) => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', end);
      handle.removeEventListener('pointercancel', end);
      const t = moved && e.type === 'pointerup' ? target(e) : null;
      clear();
      if (!t) return;
      const check = canReparent(state.bones, bone.id, t.id);
      if (!check.ok) {
        say(check.reason, 'err');
        return;
      }
      run((s) => reparentBone(s, bone.id, t.id), 'Induk diganti; posisi bone dipertahankan.');
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', end);
    handle.addEventListener('pointercancel', end);
  }

  function selectBone(id: string) {
    sel = id;
    const bw = restWorld.get(id);
    if (bw) {
      const s = stage.size();
      const a = vp.worldToScreen({ x: bw.x, y: bw.y });
      const b = vp.worldToScreen({ x: bw.tipX, y: bw.tipY });
      if (Math.min(a.x, b.x) < 0 || Math.max(a.x, b.x) > s.w || Math.min(a.y, b.y) < 0 || Math.max(a.y, b.y) > s.h) {
        vp.panBy(s.w / 2 - (a.x + b.x) / 2, s.h / 2 - (a.y + b.y) / 2);
      }
    }
    syncUI();
  }

  // ---------- Panel Mapping (sprite ke bone) ----------
  let mQuery = '';
  let mFilter: 'semua' | 'terikat' | 'belum' = 'semua';
  let mCat = ALL_CATEGORIES;
  const mFilterSel = h(
    'select',
    { 'aria-label': 'Filter ikatan' },
    h('option', { value: 'semua' }, 'Semua layer'),
    h('option', { value: 'terikat' }, 'Sudah terikat'),
    h('option', { value: 'belum' }, 'Belum terikat'),
  );
  const mCatSel = h(
    'select',
    { 'aria-label': 'Filter kategori layer' },
    h('option', { value: ALL_CATEGORIES }, 'Semua kategori'),
    ...CATEGORIES.map((c) => h('option', { value: c.id }, c.label)),
  );
  const mBar = listToolbar({
    placeholder: 'Cari layer',
    onSearch: (v) => {
      mQuery = v;
      renderMapping();
    },
    filters: [mFilterSel, mCatSel],
    actions: [
      ibtn('link', 'Ikat ulang semua layer dari kategori', () => {
        run((s) => ({ ...s, bindings: bindByCategory(autoLayers(), s.bones) }), 'Ikatan disusun ulang dari kategori. Periksa hasilnya.');
      }),
    ],
  });
  mFilterSel.addEventListener('change', () => {
    mFilter = mFilterSel.value as typeof mFilter;
    mBar.setFilterActive(mFilter !== 'semua' || mCat !== ALL_CATEGORIES);
    renderMapping();
  });
  mCatSel.addEventListener('change', () => {
    mCat = mCatSel.value;
    mBar.setFilterActive(mFilter !== 'semua' || mCat !== ALL_CATEGORIES);
    renderMapping();
  });
  const mCount = h('p', { class: 'list-meta', role: 'status' });
  const mList = h('div', { class: 'panel-scroll', role: 'list', 'aria-label': 'Daftar layer dan bone-nya' });
  const mappingPanel = h('div', { class: 'panel' }, mBar.el, mList);

  function renderMapping() {
    const boneFor = new Map(state.bindings.map((b) => [b.layerId, b.boneId]));
    const view = [...layers].reverse().filter((l) => {
      const bound = boneFor.has(l.id);
      return (
        (mFilter === 'semua' || (mFilter === 'terikat' ? bound : !bound)) &&
        matchesQuery(layerName(l), mQuery) &&
        (mCat === ALL_CATEGORIES || layerCategory(l) === mCat)
      );
    });
    const unbound = layers.filter((l) => !boneFor.has(l.id)).length;
    mCount.textContent = `${view.length} dari ${layers.length} layer · ${unbound} belum terikat`;
    if (view.length === 0) {
      replaceKeepScroll(mList, [mCount, h('p', { class: 'empty-note' }, 'Tidak ada layer yang cocok dengan pencarian atau filter.')]);
      return;
    }
    const options = orderedTree(state.bones);
    replaceKeepScroll(mList, [
      mCount,
      h('p', { class: 'muted small' }, 'Setiap layer mengikuti satu bone (rigid). Ubah pilihan bone untuk memperbaiki draft.'),
      ...view.map((l) => {
        const part = partById.get(l.partId);
        const bmp = part && bitmaps.get(part.assetId);
        const thumb = h('div', { class: 'thumb tiny' });
        if (part && bmp) lazyThumb(thumb, () => partThumbnail(bmp, part, 36), mList);
        const select = h(
          'select',
          { 'aria-label': `Bone untuk ${layerName(l)}`, style: 'min-width:0;flex:1 1 40%' },
          h('option', { value: '' }, 'Tidak terikat'),
          ...options.map(({ bone, depth }) => h('option', { value: bone.id }, `${'  '.repeat(Math.min(depth, 6))}${bone.name}`)),
        );
        select.value = boneFor.get(l.id) ?? '';
        select.addEventListener('change', () => {
          run((s) => bindLayer(s, l.id, select.value || null));
        });
        return h(
          'div',
          { class: `item${boneFor.has(l.id) ? '' : ' dim'}`, role: 'listitem', style: 'flex-wrap:wrap' },
          thumb,
          h(
            'div',
            { class: 'main', style: 'min-height:40px' },
            h('span', { class: 'name' }, layerName(l)),
            h('span', { class: 'sub' }, categoryLabel(layerCategory(l))),
          ),
          select,
        );
      }),
    ]);
  }

  // ---------- Panel Properti ----------
  const inspScroll = h('div', { class: 'panel-scroll' });
  const inspPanel = h('div', { class: 'panel' }, inspScroll);
  let poseSlider: HTMLInputElement | null = null;
  let poseOut: HTMLOutputElement | null = null;

  function refreshPoseSlider() {
    if (!poseSlider || !poseOut || !sel) return;
    const v = Math.round(((pose[sel] ?? 0) / DEG) * 10) / 10;
    poseSlider.value = String(v);
    poseOut.textContent = `${v}°`;
  }

  function renderInspector() {
    const b = selBone();
    poseSlider = null;
    poseOut = null;
    if (!b) {
      replaceKeepScroll(inspScroll, [
        h('p', { class: 'empty-note' }, 'Belum ada bone terpilih. Ketuk bone di kanvas atau pilih dari panel Tulang.'),
      ]);
      return;
    }
    const rw = restWorld.get(b.id);
    const err = (m: string) => say(m, 'err');
    const set = (patch: Partial<Omit<Bone, 'id'>>) => run((s) => updateBone(s, b.id, patch));
    const banned = new Set([b.id, ...descendantsOf(state.bones, b.id)]);
    const parentSel = h(
      'select',
      { 'aria-label': 'Induk bone' },
      h('option', { value: '' }, 'Tanpa induk (akar)'),
      ...orderedTree(state.bones)
        .filter(({ bone }) => !banned.has(bone.id))
        .map(({ bone, depth }) => h('option', { value: bone.id }, `${'  '.repeat(Math.min(depth, 6))}${bone.name}`)),
    );
    parentSel.value = b.parentId ?? '';
    parentSel.addEventListener('change', () => run((s) => reparentBone(s, b.id, parentSel.value || null), 'Induk diganti; posisi bone dipertahankan.'));

    const roleSel = h('select', { 'aria-label': 'Peran bone' }, ...BONE_ROLES.map((r) => h('option', { value: r }, ROLE_LABELS[r])));
    roleSel.value = b.role;
    roleSel.addEventListener('change', () => set({ role: roleSel.value as BoneRole }));

    const nameInput = h('input', { type: 'text', maxlength: 60, 'aria-label': 'Nama bone', autocomplete: 'off' });
    nameInput.value = b.name;
    nameInput.addEventListener('change', () => {
      const name = nameInput.value.trim().replace(/\s+/g, ' ');
      if (!name) {
        nameInput.value = b.name;
        err('Nama bone tidak boleh kosong.');
        return;
      }
      set({ name });
    });

    const limitCheck = h('input', { type: 'checkbox', 'aria-label': 'Aktifkan batas rotasi' });
    limitCheck.checked = b.limitOn;
    limitCheck.addEventListener('change', () => set({ limitOn: limitCheck.checked }));

    const limitMinDeg = Math.round((b.limitMin / DEG) * 10) / 10;
    const limitMaxDeg = Math.round((b.limitMax / DEG) * 10) / 10;
    poseSlider = h('input', {
      type: 'range',
      min: b.limitOn ? limitMinDeg : -90,
      max: b.limitOn ? limitMaxDeg : 90,
      step: 1,
      value: 0,
      'aria-label': 'Pose pratinjau (derajat)',
    });
    poseOut = h('output', {}, '0°');
    const slider = poseSlider;
    slider.addEventListener('input', () => {
      if (tool !== 'pose') {
        if (playing) setPlaying(false);
        tool = 'pose';
        syncUI();
        return;
      }
      pose = { ...pose, [b.id]: Number(slider.value) * DEG };
      refreshPoseSlider();
      stage.invalidate();
    });

    const bound = boundLayerIds(state.bindings, b.id)
      .map((id) => layerById.get(id))
      .filter((l): l is Layer => !!l);

    replaceKeepScroll(inspScroll, [
      h('label', { class: 'field' }, h('span', {}, 'Nama'), nameInput),
      h('div', { class: 'fields' }, h('label', { class: 'field' }, h('span', {}, 'Peran'), roleSel), h('label', { class: 'field' }, h('span', {}, 'Induk'), parentSel)),
      panelTitle('Pivot dan endpoint (koordinat dunia)'),
      h(
        'div',
        { class: 'fields' },
        numberField('Pivot X', rw?.x ?? 0, (v) => run((s) => setBoneHeadWorld(s, b.id, v, restWorld.get(b.id)?.y ?? 0)), err),
        numberField('Pivot Y', rw?.y ?? 0, (v) => run((s) => setBoneHeadWorld(s, b.id, restWorld.get(b.id)?.x ?? 0, v)), err),
        numberField('Endpoint X', rw?.tipX ?? 0, (v) => run((s) => setBoneTipWorld(s, b.id, v, restWorld.get(b.id)?.tipY ?? 0)), err),
        numberField('Endpoint Y', rw?.tipY ?? 0, (v) => run((s) => setBoneTipWorld(s, b.id, restWorld.get(b.id)?.tipX ?? 0, v)), err),
      ),
      panelTitle('Transform bone'),
      h(
        'div',
        { class: 'fields' },
        numberField('Panjang', b.length, (v) => (v < MIN_LENGTH ? err(`Panjang minimal ${MIN_LENGTH}.`) : set({ length: v })), err),
        numberField('Rotasi rest (°)', b.rotation / DEG, (v) => set({ rotation: normAngle(v * DEG) }), err),
        numberField('Posisi lokal X', b.x, (v) => set({ x: v }), err),
        numberField('Posisi lokal Y', b.y, (v) => set({ y: v }), err),
      ),
      panelTitle('Batas rotasi (relatif terhadap rest)'),
      h('label', { class: 'row' }, limitCheck, h('span', {}, 'Aktifkan batas rotasi')),
      h(
        'div',
        { class: 'fields' },
        numberField('Minimum (°)', limitMinDeg, (v) => (v > limitMaxDeg ? err('Minimum tidak boleh lebih besar dari maksimum.') : set({ limitMin: v * DEG })), err, { disabled: !b.limitOn }),
        numberField('Maksimum (°)', limitMaxDeg, (v) => (v < limitMinDeg ? err('Maksimum tidak boleh lebih kecil dari minimum.') : set({ limitMax: v * DEG })), err, { disabled: !b.limitOn }),
      ),
      panelTitle('Uji pose (pratinjau)'),
      h('div', { class: 'range-row' }, h('span', {}, 'Rotasi'), slider, poseOut),
      h(
        'div',
        { class: 'btn-grid two' },
        ibtn('rotate', 'Reset semua pose', () => {
          pose = {};
          refreshPoseSlider();
          stage.invalidate();
        }, { text: 'Reset pose' }),
        ibtn(playing ? 'pause' : 'play', playing ? 'Hentikan animasi uji' : 'Jalankan animasi uji', () => setPlaying(!playing), { text: playing ? 'Hentikan' : 'Animasi uji' }),
      ),
      panelTitle(`Layer terikat (${bound.length})`),
      bound.length
        ? h('p', { class: 'muted small' }, bound.map(layerName).join(', '))
        : h('p', { class: 'muted small' }, 'Belum ada layer terikat. Atur di panel Mapping.'),
      h(
        'div',
        { class: 'btn-grid' },
        ibtn('plus', 'Tambah bone anak', addChildOfSelected, { text: 'Anak' }),
        ibtn('trash', 'Hapus bone ini (anak dipindah ke induk)', () => run((s) => removeBone(s, b.id), `Bone "${b.name}" dihapus.`), { text: 'Hapus', cls: 'danger' }),
        ibtn('trash', 'Hapus bone beserta semua anaknya', () => run((s) => removeBone(s, b.id, true), `Bone "${b.name}" dan anaknya dihapus.`), { text: 'Hapus + anak', cls: 'danger' }),
      ),
    ]);
    refreshPoseSlider();
  }

  // ---------- Sinkron UI ----------
  function markSelection(scroll: boolean) {
    for (const [id, row] of rowEls) {
      row.classList.toggle('on', id === sel);
      if (id === sel) row.setAttribute('aria-selected', 'true');
      else row.removeAttribute('aria-selected');
    }
    if (scroll && sel && ws.isPanelVisible('tulang')) rowEls.get(sel)?.scrollIntoView({ block: 'nearest' });
  }

  let lastSel: string | null = null;
  function syncUI() {
    btnUndo.disabled = !history.canUndo;
    btnRedo.disabled = !history.canRedo;
    for (const [id, b] of toolBtns) setPressed(b, tool === id);
    setPressed(btnPlay, playing);
    btnPlay.setAttribute('aria-label', playing ? 'Hentikan animasi uji' : 'Jalankan animasi uji');
    if (listDirty) {
      listDirty = false;
      renderTree();
      renderMapping();
    }
    const scroll = sel !== lastSel;
    lastSel = sel;
    markSelection(scroll);
    renderInspector();
    refreshWorld();
    stage.invalidate();
  }

  ws.setPanels([
    { id: 'tulang', label: 'Tulang', icon: 'tree', side: 'left', el: treePanel },
    { id: 'mapping', label: 'Mapping', icon: 'link', side: 'left', el: mappingPanel },
    { id: 'properti', label: 'Properti', icon: 'sliders', side: 'right', el: inspPanel },
  ]);
  ws.onPanelShown((id) => {
    if (id === 'tulang') markSelection(true);
  });
  syncUI();
  if (state.bones.length === 0) ws.openPanel('tulang');

  return ws.el;
};
