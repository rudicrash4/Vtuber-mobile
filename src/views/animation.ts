// Animasi & Physics (Fase 5): workspace #/animasi. Memakai sprite, rakitan, dan rig proyek yang sama dengan
// Rakit/Tulang/Lacak. Avatar digerakkan oleh AvatarRuntime (animasi + physics + tracking opsional).

import { transformOf } from '../core/assemblyOps';
import { createStage } from '../canvasKit';
import type { View } from '../context';
import { emptyState, h } from '../dom';
import { layerBounds, unionRects, type Rect } from '../core/geometry';
import { icon } from '../icons';
import { describeTimings } from '../core/tracking/timings';
import { ibtn, panelTitle, setPressed, tbtn } from '../ui';
import type { Layer, Part } from '../core/model';
import { pruneBindings, ROLE_LABELS, type RigState } from '../core/rig';
import { loadSheet, releaseSheets } from '../sheet';
import { newCustomClip, MAX_CUSTOM, MAX_WAVES } from '../core/animation/clips';
import { AnimationEngine } from '../core/animation/engine';
import { hasExpressionSprite } from '../core/animation/blend';
import { HAIR_GROUPS, HAIR_GROUP_LABELS, eligibleBones, isBoneEnabled } from '../core/animation/physics';
import { AvatarRuntime, physicsParams } from '../core/animation/runtime';
import { FrameScheduler } from '../core/animation/scheduler';
import { browserSchedEnv, browserEngineEnv } from '../platform/web/env';
import { WebCameraSource } from '../platform/web/camera';
import { ANIM_PROFILES, type AnimSettings } from '../core/animation/settings';
import { loadAnimSettings, loadPresets, saveAnimSettings, savePresets } from '../storage/animationStore';
import { ANIM_CHANNELS, CHANNEL_LABELS, type Clip, type Wave } from '../core/animation/types';
import { CameraManager } from '../core/tracking/camera';
import { TrackingEngine } from '../core/tracking/engine';
import { appDetectors } from '../platform/web/detectors';
import type { LayerInfo } from '../core/tracking/mapper';
import { TrackingPipeline } from '../core/tracking/pipeline';
import { MicManager } from '../core/audio/mic';
import { WebMicSource } from '../platform/web/microphone';
import { loadLipSync, saveLipSync } from '../storage/lipSyncStore';
import { loadCalibration, loadSettings } from '../storage/trackingStore';
import { createMicPanel } from './micPanel';
import { EXPRESSIONS, EXPRESSION_LABELS, MOUTH_LABELS, MOUTH_MAIN, MOUTH_VOWELS, type Expression, type MouthShape } from '../core/tracking/types';
import { Viewport } from '../core/viewport';
import { createWorkspace } from '../workspace';
import { check, pct, sec, seg, selectField, slider, statRow } from './controls';

/** replaceChildren yang membuang null/false (agar tidak tertulis sebagai teks "null"). */
const put = (el: Element, ...nodes: Array<Node | string | null | false | undefined>) => el.replaceChildren(...nodes.filter((n): n is Node | string => n !== null && n !== false && n !== undefined));

const SOURCE_LABEL: Record<string, string> = { manual: 'kunci manual', tracking: 'tracking', preset: 'preset', none: 'tidak ada' };
const STATE_LABEL: Record<string, string> = { in: 'Masuk', play: 'Berjalan', out: 'Keluar' };
const SHAPE_OPTIONS = [
  { value: 'sine', text: 'Gelombang berulang' },
  { value: 'bump', text: 'Sekali naik-turun' },
  { value: 'noise', text: 'Acak halus' },
  { value: 'hold', text: 'Tahan' },
] as const;
const MODE_OPTIONS = [
  { value: 'add', text: 'Selalu (ditambahkan)' },
  { value: 'fill', text: 'Hanya jika tidak dilacak' },
] as const;

export const animationView: View = async (ctx) => {
  const projectId = ctx.getCurrentProjectId();
  const project = projectId ? await ctx.store.getProject(projectId) : undefined;
  const page = (body: HTMLElement) => h('div', { class: 'stack' }, h('h1', {}, 'Animasi dan physics'), body);
  if (!projectId || !project) {
    return page(emptyState('Belum ada proyek aktif', 'Pilih atau buat proyek terlebih dahulu.', h('a', { class: 'btn primary', href: '#/proyek' }, 'Ke halaman Proyek')));
  }
  const parts = await ctx.store.listParts(projectId);
  const model = await ctx.store.getActiveModel(projectId);
  const assembly = await ctx.store.getAssembly(model.id);
  const partById = new Map<string, Part>(parts.map((p) => [p.id, p]));
  const layers: Layer[] = (assembly?.layers ?? []).filter((l) => partById.has(l.partId));
  if (layers.length === 0) {
    return page(emptyState('Rakitan karakter masih kosong', 'Susun layer karakter di Rakit dan buat rig di Tulang, lalu kembali ke sini untuk menganimasikannya.', h('a', { class: 'btn primary', href: '#/rakit' }, 'Ke Rakit karakter')));
  }
  const spriteAssets = await ctx.store.listAssets(projectId);
  const bitmaps = new Map<string, ImageBitmap>();
  for (const a of spriteAssets) if (parts.some((p) => p.assetId === a.id)) bitmaps.set(a.id, await loadSheet(a));
  ctx.onLeave(() => releaseSheets());

  const layerIds = new Set(layers.map((l) => l.id));
  const savedRig = await ctx.store.getRig(model.id);
  const rig: RigState = { bones: savedRig?.bones ?? [], bindings: pruneBindings(savedRig?.bindings ?? [], layerIds) };
  const hasRig = rig.bones.length > 0;
  const infos: LayerInfo[] = layers.map((l) => {
    const part = partById.get(l.partId)!;
    const b = layerBounds(transformOf(l, part));
    return { id: l.id, category: part.category, name: part.name, x: b.x + b.w / 2, y: b.y + b.h / 2, w: b.w, h: b.h };
  });

  let settings: AnimSettings = await loadAnimSettings(ctx.store, projectId);
  let customClips: Clip[] = await loadPresets(ctx.store);
  const trackSettings = await loadSettings(ctx.store);
  let lipSync = await loadLipSync(ctx.store);
  const calibration = await loadCalibration(ctx.store);
  const pipeline = new TrackingPipeline(trackSettings, calibration);

  const ws = createWorkspace({
    compactPanels: true, title: `Animasi: ${project.name}`, backHref: '#/tulang', backLabel: 'Kembali ke Bone Editor' });
  ws.setSave('saved');
  const say = (t: string, k: 'ok' | 'err' | 'info' = 'info') => ws.toast(t, k);

  // ---------- kanvas ----------
  let shown: Layer[] = layers;
  const vp = new Viewport();
  const contentBounds = (): Rect => {
    let r: Rect | null = null;
    for (const l of layers) {
      if (!l.visible) continue;
      const b = layerBounds(transformOf(l, partById.get(l.partId)!));
      r = r ? unionRects(r, b) : b;
    }
    return r ?? { x: -300, y: -300, w: 600, h: 600 };
  };
  const fitView = (w?: number, hh?: number) => {
    const s = stage.size();
    const b = contentBounds();
    vp.fit({ x: b.x - b.w * 0.12, y: b.y - b.h * 0.06, w: b.w * 1.24, h: b.h * 1.12 }, w ?? s.w, hh ?? s.h, 12);
    stage.invalidate();
  };
  const stage = createStage(
    (c, w, hh) => {
      c.fillStyle = '#14131d';
      c.fillRect(0, 0, w, hh);
      for (const l of shown) {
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
    },
    (w, hh) => fitView(w, hh),
    // pratinjau tanpa gestur pan/zoom: selalu pas dengan area yang tersisa saat panel dibuka/ditutup
    (w, hh) => fitView(w, hh),
    vp,
  );
  const procVideo = h('video', { class: 'trk-proc', playsinline: true, muted: true, 'aria-hidden': 'true', tabindex: '-1' });
  ws.canvasHost.append(stage.wrap, procVideo);

  // ---------- runtime: animasi + physics (+ tracking opsional) ----------
  const camera = new CameraManager(new WebCameraSource());
  const track = new TrackingEngine(camera, pipeline, procVideo, appDetectors, browserEngineEnv());
  track.externalSettle = true;
  const anim = new AnimationEngine();
  anim.setCustom(customClips);
  const runtime = new AvatarRuntime({
    layers, infos, rig, pipeline, anim, settings, trackSettings,
    onFrame: (l) => { shown = l; stage.invalidate(); onFrameUi(); },
  });
  const sched = new FrameScheduler(browserSchedEnv(), (dt, now) => runtime.tick(dt, now), ANIM_PROFILES[settings.profile].targetFps, () => runtime.resync());
  runtime.wake = () => sched.wake();
  // mikrofon: tidak pernah menyala sendiri; dilepas saat halaman ditutup atau aplikasi pindah ke latar belakang
  const mic = new MicManager(new WebMicSource());
  runtime.setMic(mic);
  runtime.setLipSync(lipSync);
  mic.onChange(() => runtime.wake());
  let lipTimer: number | undefined;
  const micPanel = createMicPanel({
    mic,
    settings: lipSync,
    onSettings: (v) => {
      lipSync = v;
      runtime.setLipSync(v);
      window.clearTimeout(lipTimer);
      lipTimer = window.setTimeout(() => void saveLipSync(ctx.store, lipSync).catch(() => say('Gagal menyimpan pengaturan lip sync.', 'err')), 400);
    },
    read: () => runtime.micState,
    manualLocked: () => settings.mouth.manual !== 'auto',
  });
  const releaseMic = () => { if (document.hidden) mic.stop(); };
  document.addEventListener('visibilitychange', releaseMic);
  window.addEventListener('pagehide', () => mic.stop());
  track.onFrame(() => runtime.wake());

  // ---------- simpan otomatis (jarang; bukan setiap frame) ----------
  let saveTimer: number | undefined;
  let pendingSettings = false;
  let pendingPresets = false;
  const flush = async () => {
    if (saveTimer !== undefined) window.clearTimeout(saveTimer);
    saveTimer = undefined;
    const s = pendingSettings;
    const p = pendingPresets;
    pendingSettings = false;
    pendingPresets = false;
    try {
      if (s) await saveAnimSettings(ctx.store, projectId, settings);
      if (p) await savePresets(ctx.store, customClips);
      if (!pendingSettings && !pendingPresets) ws.setSave('saved');
    } catch (e) {
      ws.setSave('error');
      say(e instanceof Error ? e.message : 'Gagal menyimpan pengaturan animasi.', 'err');
    }
  };
  const schedule = () => {
    ws.setSave('saving');
    if (saveTimer !== undefined) window.clearTimeout(saveTimer);
    saveTimer = window.setTimeout(() => void flush(), 400);
  };
  /** Mengubah pengaturan secara tak-mutasi, menerapkannya ke runtime, dan menjadwalkan simpan. */
  const update = (fn: (draft: AnimSettings) => void, rerender = false) => {
    const draft = structuredClone(settings);
    fn(draft);
    settings = draft;
    runtime.setSettings(settings);
    sched.setTarget(ANIM_PROFILES[settings.profile].targetFps);
    pendingSettings = true;
    schedule();
    if (rerender) renderAll();
    else refreshStatuses();
  };
  const commitPresets = () => {
    anim.setCustom(customClips);
    pendingPresets = true;
    schedule();
  };

  // ---------- panel Preset ----------
  const presetScroll = h('div', { class: 'panel-scroll' });
  const presetPanel = h('div', { class: 'panel' }, presetScroll);
  const chips = new Map<string, HTMLElement>();
  const playBtns = new Map<string, HTMLButtonElement>();
  let editingId: string | null = null;

  const allClips = (): Clip[] => [...['senang', 'terkejut', 'sedih'].map((id) => anim.clipById(id)!), ...customClips];
  const prefsOf = (c: Clip) => settings.clips[c.id] ?? { intensity: c.intensity, duration: c.duration, loop: c.loop };

  function clipCard(c: Clip): HTMLElement {
    const pr = prefsOf(c);
    const chip = h('span', { class: 'trk-chip', 'data-clip-status': c.id }, 'Siap');
    chips.set(c.id, chip);
    const play = ibtn('play', `Putar ${c.name}`, () => togglePlay(c), { cls: 'tool-btn', text: 'Putar' });
    playBtns.set(c.id, play);
    const stop = ibtn('stop', `Hentikan ${c.name}`, () => anim.stop(c.id), { cls: 'tool-btn', text: 'Stop' });
    const setPref = (patch: Partial<typeof pr>) => {
      update((d) => { d.clips[c.id] = { ...prefsOf(c), ...patch }; });
      if ('intensity' in patch && patch.intensity !== undefined) anim.setInstanceIntensity(c.id, patch.intensity);
    };
    return h(
      'div',
      { class: 'card anim-card' },
      h('div', { class: 'row between' }, h('strong', {}, c.name), chip),
      h('div', { class: 'row gap' }, play, stop, c.builtin ? null : ibtn('pencil', `Ubah ${c.name}`, () => { editingId = editingId === c.id ? null : c.id; renderPresets(); }, { cls: 'tool-btn', text: 'Ubah' })),
      slider('Intensitas', pr.intensity, 0, 1.5, 0.05, (v) => setPref({ intensity: v }), pct),
      slider('Durasi', pr.duration, 0.5, 15, 0.1, (v) => setPref({ duration: v }), sec),
      check('Ulangi (loop)', pr.loop, (v) => setPref({ loop: v })),
    );
  }

  function togglePlay(c: Clip) {
    if (anim.isPlaying(c.id)) anim.stop(c.id);
    else {
      anim.play(c.id);
      if (anim.isPaused) { anim.resume(); syncTools(); }
    }
    runtime.wake();
    refreshStatuses();
  }

  function editor(c: Clip): HTMLElement {
    const mutate = (fn: (x: Clip) => void, rerender = false) => {
      customClips = customClips.map((x) => (x.id === c.id ? (() => { const y = structuredClone(x); fn(y); return y; })() : x));
      commitPresets();
      if (rerender) renderPresets();
    };
    const cur = () => customClips.find((x) => x.id === c.id) ?? c;
    const nameIn = h('input', { type: 'text', maxlength: 40, 'aria-label': 'Nama preset', value: c.name }) as HTMLInputElement;
    nameIn.addEventListener('change', () => mutate((x) => { x.name = nameIn.value.trim().slice(0, 40) || 'Preset kustom'; }, true));
    const waveRows = cur().waves.map((w, i) => {
      const setW = (patch: Partial<Wave>) => mutate((x) => { x.waves[i] = { ...x.waves[i], ...patch }; });
      return h(
        'div',
        { class: 'anim-wave' },
        selectField('Kanal gerak', ANIM_CHANNELS.map((k) => ({ value: k, text: CHANNEL_LABELS[k] })), w.channel, (v) => setW({ channel: v })),
        selectField('Bentuk', SHAPE_OPTIONS as unknown as Array<{ value: Wave['shape']; text: string }>, w.shape, (v) => setW({ shape: v })),
        selectField('Prioritas terhadap tracking', MODE_OPTIONS as unknown as Array<{ value: Wave['mode']; text: string }>, w.mode, (v) => setW({ mode: v })),
        slider('Jarak gerak', w.amp, -1, 1, 0.01, (v) => setW({ amp: v })),
        slider('Periode', w.period, 0.2, 10, 0.1, (v) => setW({ period: v }), sec),
        ibtn('trash', `Hapus gerakan ${i + 1}`, () => mutate((x) => { x.waves.splice(i, 1); }, true), { cls: 'tool-btn', text: 'Hapus gerakan' }),
      );
    });
    return h(
      'div',
      { class: 'card anim-editor' },
      panelTitle('Ubah preset kustom'),
      h('label', { class: 'field' }, h('span', {}, 'Nama'), nameIn),
      slider('Fade in', cur().fadeIn, 0, 3, 0.05, (v) => mutate((x) => { x.fadeIn = v; }), sec),
      slider('Fade out', cur().fadeOut, 0, 3, 0.05, (v) => mutate((x) => { x.fadeOut = v; }), sec),
      selectField('Ekspresi bersama gerakan', [{ value: 'auto', text: 'Tidak ada' }, ...EXPRESSIONS.map((e) => ({ value: e, text: EXPRESSION_LABELS[e] }))], cur().expression ?? 'auto', (v) => mutate((x) => { if (v === 'auto') delete x.expression; else x.expression = v as Expression; })),
      ...waveRows,
      cur().waves.length < MAX_WAVES ? tbtn('plus', 'Tambah gerakan', () => mutate((x) => { x.waves.push({ channel: 'roll', shape: 'sine', amp: 0.2, period: 1.5, phase: 0, mode: 'add' }); }, true)) : null,
      h('div', { class: 'row gap' }, tbtn('copy', 'Gandakan', () => duplicate(cur())), tbtn('trash', 'Hapus preset', () => removeClip(cur().id), 'danger')),
    );
  }
  const newId = () => `c-${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
  function addClip() {
    if (customClips.length >= MAX_CUSTOM) return say(`Batas ${MAX_CUSTOM} preset kustom tercapai.`, 'err');
    const c = newCustomClip(newId(), `Preset ${customClips.length + 1}`);
    customClips = [...customClips, c];
    editingId = c.id;
    commitPresets();
    renderPresets();
  }
  function duplicate(c: Clip) {
    if (customClips.length >= MAX_CUSTOM) return say(`Batas ${MAX_CUSTOM} preset kustom tercapai.`, 'err');
    const d = { ...structuredClone(c), id: newId(), name: `${c.name} (salinan)`.slice(0, 40) };
    customClips = [...customClips, d];
    editingId = d.id;
    commitPresets();
    renderPresets();
  }
  function removeClip(id: string) {
    anim.stop(id, true);
    customClips = customClips.filter((c) => c.id !== id);
    update((d) => { delete d.clips[id]; });
    if (editingId === id) editingId = null;
    commitPresets();
    renderPresets();
  }

  function renderPresets() {
    chips.clear();
    playBtns.clear();
    const S = settings;
    put(presetScroll, 
      panelTitle('Gerakan otomatis'),
      h(
        'div',
        { class: 'card anim-card' },
        check('Idle (gerakan kecil alami)', S.idle.enabled, (v) => update((d) => { d.idle.enabled = v; })),
        slider('Intensitas idle', S.idle.intensity, 0, 1, 0.05, (v) => update((d) => { d.idle.intensity = v; }), pct),
        h('p', { class: 'hint' }, 'Idle hanya mengisi bagian yang tidak sedang dilacak kamera.'),
      ),
      h(
        'div',
        { class: 'card anim-card' },
        check('Napas (dada dan perut)', S.breathing.enabled, (v) => update((d) => { d.breathing.enabled = v; })),
        slider('Intensitas napas', S.breathing.intensity, 0, 1.5, 0.05, (v) => update((d) => { d.breathing.intensity = v; }), pct),
        slider('Durasi satu napas', S.breathing.period, 2, 10, 0.1, (v) => update((d) => { d.breathing.period = v; }), sec),
        h('p', { class: 'hint' }, 'Napas tetap berjalan bersama tracking.'),
      ),
      h(
        'div',
        { class: 'card anim-card' },
        check('Kedip otomatis', S.blink.enabled, (v) => update((d) => { d.blink.enabled = v; })),
        slider('Interval terpendek', S.blink.intervalMin, 1, 10, 0.1, (v) => update((d) => { d.blink.intervalMin = v; if (d.blink.intervalMax < v) d.blink.intervalMax = v + 0.5; }), sec),
        slider('Interval terpanjang', S.blink.intervalMax, 1.5, 15, 0.1, (v) => update((d) => { d.blink.intervalMax = Math.max(v, d.blink.intervalMin + 0.5); }), sec),
        slider('Durasi kedip', S.blink.duration, 0.08, 0.5, 0.01, (v) => update((d) => { d.blink.duration = v; }), sec),
        slider('Kecepatan kedip', S.blink.speed, 0.5, 2, 0.05, (v) => update((d) => { d.blink.speed = v; }), (v) => `${v.toFixed(2)}x`),
        tbtn('eye', 'Pratinjau kedip', () => runtime.previewBlink()),
        h('p', { class: 'hint' }, 'Kedip otomatis dan kedip tracking (di halaman Lacak) terpisah; bila pengguna berkedip, kedip otomatis ditunda agar tidak dobel.'),
      ),
      panelTitle('Preset gerakan'),
      ...allClips().filter((c) => c.builtin).map(clipCard),
      panelTitle('Preset kustom'),
      customClips.length === 0 ? h('p', { class: 'hint' }, 'Belum ada preset kustom. Preset kustom adalah gerakan sederhana per kanal (bukan editor keyframe).') : null,
      ...customClips.flatMap((c) => [clipCard(c), editingId === c.id ? editor(c) : null]).filter((x): x is HTMLElement => !!x),
      tbtn('plus', 'Buat preset kustom', addClip),
    );
    refreshStatuses();
  }

  function refreshStatuses() {
    const st = new Map(anim.status().map((s) => [s.id, s]));
    for (const [id, chip] of chips) {
      const s = st.get(id);
      const text = s ? (anim.isPaused ? 'Dijeda' : STATE_LABEL[s.state]) : 'Siap';
      if (chip.textContent !== text) chip.textContent = text;
      chip.classList.toggle('ok', !!s && !anim.isPaused);
      const b = playBtns.get(id);
      if (b) setPressed(b, !!s);
    }
  }

  // ---------- panel Ekspresi ----------
  const exprScroll = h('div', { class: 'panel-scroll' });
  const exprPanel = h('div', { class: 'panel' }, exprScroll);
  function renderExpr() {
    const cur = settings.expression.manual;
    const missing = cur !== 'auto' && !hasExpressionSprite(infos, cur);
    put(exprScroll, 
      panelTitle('Ekspresi'),
      seg('Ekspresi', [{ value: 'auto' as Expression | 'auto', text: 'Otomatis' }, ...EXPRESSIONS.map((e) => ({ value: e as Expression | 'auto', text: EXPRESSION_LABELS[e] }))], cur, (v) => update((d) => { d.expression.manual = v; }, true)),
      h('p', { class: 'hint' }, cur === 'auto' ? 'Otomatis: mengikuti tracking atau preset yang sedang berjalan.' : 'Terkunci: ekspresi ini tidak diganti oleh tracking maupun preset.'),
      missing ? h('div', { class: 'card warn', role: 'status' }, h('p', {}, `Proyek belum punya sprite khusus untuk ekspresi "${EXPRESSION_LABELS[cur as Expression]}". Hanya gerakan alis, mulut, dan kepala yang dipakai. Beri nama layer, misalnya "${EXPRESSION_LABELS[cur as Expression].toLowerCase()}", agar sprite dapat ditampilkan otomatis.`)) : null,
      slider('Intensitas ekspresi', settings.expression.intensity, 0, 1, 0.05, (v) => update((d) => { d.expression.intensity = v; }), pct),
      slider('Lama transisi', settings.expression.transition, 0.05, 1.5, 0.05, (v) => update((d) => { d.expression.transition = v; }), sec),
      h('div', { class: 'trk-rows', 'data-expr-state': '' }),
    );
  }

  // ---------- panel Mulut ----------
  const mouthScroll = h('div', { class: 'panel-scroll' });
  const mouthPanel = h('div', { class: 'panel' }, mouthScroll);
  function renderMouth() {
    const mouthLayers = infos.filter((i) => i.category === 'mouth');
    put(mouthScroll, 
      panelTitle('Bentuk mulut'),
      seg('Bentuk mulut', [{ value: 'auto' as MouthShape | 'auto', text: 'Otomatis' }, ...MOUTH_MAIN.map((m) => ({ value: m as MouthShape | 'auto', text: MOUTH_LABELS[m] }))], settings.mouth.manual, (v) => update((d) => { d.mouth.manual = v; }, true)),
      h('details', { class: 'vowel-slots', open: MOUTH_VOWELS.includes(settings.mouth.manual as MouthShape) },
        h('summary', {}, 'Bentuk vokal (opsional)'),
        seg('Bentuk vokal', MOUTH_VOWELS.map((m) => ({ value: m as MouthShape | 'auto', text: MOUTH_LABELS[m] })), settings.mouth.manual, (v) => update((d) => { d.mouth.manual = v; }, true)),
        h('p', { class: 'hint' }, 'Slot A/I/U/E/O hanya dipakai bila dipilih manual; aplikasi tidak mengenali fonem. Tanpa sprite vokal, bentuk terdekat dipakai.')),
      h('p', { class: 'hint' }, settings.mouth.manual === 'auto' ? 'Otomatis: dari tracking, mikrofon, lalu preset. Bentuk berganti dengan jeda singkat dan memudar halus agar tidak berkedip.' : 'Terkunci: bentuk ini dipakai terus (mikrofon tidak dipakai).'),
      mouthLayers.length === 0
        ? h('div', { class: 'card warn', role: 'status' }, h('p', {}, 'Belum ada sprite mulut. Beri kategori Mulut pada bagian di Sprite Editor.'))
        : mouthLayers.length < 2
          ? h('div', { class: 'card warn', role: 'status' }, h('p', {}, 'Hanya ada satu sprite mulut, jadi bentuknya diperkirakan dengan skala. Untuk bentuk berbeda, tambahkan sprite bernama tutup, kecil, sedang, lebar, senyum, atau sedih.'))
          : h('p', { class: 'hint' }, `${mouthLayers.length} sprite mulut terdeteksi. Pemetaan nama ke bentuk diatur di Lacak > Atur.`),
      micPanel.el,
    );
  }

  // ---------- panel Physics ----------
  const physScroll = h('div', { class: 'panel-scroll' });
  const physPanel = h('div', { class: 'panel' }, physScroll);
  function renderPhysics() {
    const P = settings.physics;
    const eligible = eligibleBones(rig.bones);
    const params = physicsParams(settings);
    put(physScroll, 
      panelTitle('Physics rambut dan aksesori'),
      check('Aktifkan physics', P.enabled, (v) => update((d) => { d.physics.enabled = v; })),
      !hasRig
        ? h('div', { class: 'card warn', role: 'status' }, h('p', {}, 'Proyek belum punya rig. Buat bone di Tulang.'), h('a', { class: 'btn', href: '#/tulang' }, 'Ke Bone Editor'))
        : eligible.length === 0
          ? h('div', { class: 'card warn', role: 'status' }, h('p', {}, 'Rig belum punya bone rambut atau aksesori, jadi physics belum punya sasaran. Ubah peran bone menjadi Rambut/Aksesori di Tulang.'), h('a', { class: 'btn', href: '#/tulang' }, 'Ke Bone Editor'))
          : null,
      slider('Intensitas', P.intensity, 0, 1.5, 0.05, (v) => update((d) => { d.physics.intensity = v; }), pct),
      slider('Kekakuan (stiffness)', P.stiffness, 0, 1, 0.05, (v) => update((d) => { d.physics.stiffness = v; }), pct),
      slider('Peredam (kurang = lebih memantul)', P.damping, 0, 1, 0.05, (v) => update((d) => { d.physics.damping = v; }), pct),
      slider('Gravitasi', P.gravity, 0, 1, 0.05, (v) => update((d) => { d.physics.gravity = v; }), pct),
      slider('Inersia', P.inertia, 0, 2, 0.05, (v) => update((d) => { d.physics.inertia = v; }), pct),
      eligible.some((b) => b.role === 'hair')
        ? h('details', { class: 'vowel-slots' },
            h('summary', {}, 'Kekuatan per kelompok rambut'),
            h('p', { class: 'hint' }, 'Kelompok ditentukan dari nama bone: "depan/poni", "samping", "belakang/kuncir/ekor". Bone rambut lain masuk "Lainnya".'),
            ...HAIR_GROUPS.map((g) => slider(HAIR_GROUP_LABELS[g], P.groups[g], 0, 2, 0.05, (v) => update((d) => { d.physics.groups[g] = v; }), pct)))
        : null,
      eligible.length ? panelTitle('Bone yang disimulasikan') : null,
      ...eligible.map((b) => {
        const profOk = ANIM_PROFILES[settings.profile].physicsRoles.includes(b.role);
        return h(
          'div',
          { class: 'anim-bone' },
          check(`${b.name} (${ROLE_LABELS[b.role]})`, isBoneEnabled(b, { bones: P.bones, roles: ['hair', 'accessory', 'custom'] }), (v) => update((d) => { d.physics.bones[b.id] = v; })),
          profOk ? null : h('p', { class: 'hint' }, 'Dimatikan oleh profil performa saat ini.'),
        );
      }),
      h('p', { class: 'hint' }, `Bone badan utama (kepala, leher, dada, perut, pinggang) tidak pernah disimulasikan. Langkah simulasi ${Math.round(1 / params.step)} Hz, maksimum ${params.maxSubsteps} langkah per frame.`),
      tbtn('sync', 'Reset physics', () => { runtime.physics.reset(); runtime.wake(); say('Physics diset ulang.', 'ok'); }),
    );
  }

  // ---------- panel Performa ----------
  const perfScroll = h('div', { class: 'panel-scroll' });
  const perfPanel = h('div', { class: 'panel' }, perfScroll);
  const perfRows = h('div', { class: 'trk-rows', 'data-perf': '' });
  const camErr = h('div', { class: 'card err', role: 'alert', hidden: true });
  function renderPerf() {
    put(perfScroll, 
      panelTitle('Profil performa'),
      seg('Profil', (['performance', 'balanced', 'quality'] as const).map((p) => ({ value: p, text: ANIM_PROFILES[p].label })), settings.profile, (v) => update((d) => { d.profile = v; }, true)),
      h('p', { class: 'hint' }, ANIM_PROFILES[settings.profile].description),
      check('Interpolasi hasil tracking', settings.interpolate, (v) => update((d) => { d.interpolate = v; })),
      slider('Intensitas animasi (global)', settings.master, 0, 1.5, 0.05, (v) => update((d) => { d.master = v; }), pct),
      panelTitle('Pengukuran nyata'),
      perfRows,
      h('p', { class: 'hint' }, 'FPS tracking adalah jumlah inferensi kamera per detik yang sebenarnya, tidak dihitung dari frame interpolasi. Avatar tetap digambar pada kecepatan render sendiri.'),
      camErr,
      tbtn('sync', 'Reset semua gerakan', () => { runtime.resetAll(); syncTools(); say('Semua gerakan runtime diset ulang.', 'ok'); }),
    );
    refreshPerf();
  }
  function refreshPerf() {
    const m = sched.metrics();
    const rs = runtime.stats();
    const on = track.state === 'berjalan';
    put(perfRows, 
      statRow('FPS tracking (inferensi)', on ? `${track.stats.fps}` : '-'),
      statRow('Waktu inferensi', on ? `${track.stats.inferMs} ms` : '-'),
      statRow('FPS render', m.running ? `${m.renderFps}` : 'tidur (tidak ada gerakan)'),
      statRow('Update animasi/detik', m.running ? `${rs.animRate}` : '-'),
      statRow('Update physics/detik', m.running ? `${rs.physicsRate}` : '-'),
      statRow('Waktu frame', m.frameMs ? `${m.frameMs.toFixed(1)} ms` : '-'),
      statRow('Tracking wajah', on ? (runtime.state.faceLive ? 'Terdeteksi' : 'Hilang/mencari') : 'Nonaktif'),
      statRow('Tracking badan', on ? (runtime.state.bodyLive ? 'Terdeteksi' : 'Hilang/mencari') : 'Nonaktif'),
      ...(track.timings.previewMs !== undefined ? [panelTitle('Waktu startup kamera'), ...describeTimings(track.timings).map((r) => statRow(r.label, r.value))] : []),
    );
    const err = track.error;
    camErr.hidden = !err;
    put(camErr, ...(err ? [h('p', {}, err.message)] : []));
  }

  // ---------- HUD ----------
  const hud = h('div', { class: 'trk-hud', role: 'status', 'aria-live': 'polite' });
  const banner = h('div', { class: 'ws-banner', role: 'alert', hidden: true });
  function renderBanner() {
    const err = track.state === 'galat' ? track.error : null;
    banner.hidden = !err;
    put(banner, ...(err ? [h('p', {}, err.message), ibtn('sync', 'Coba lagi', () => void track.start(), { cls: 'tool-btn', text: 'Coba lagi' }), ibtn('x', 'Tutup pesan', () => { track.dismissError(); }, { cls: 'tool-btn', text: 'Tutup' })] : []));
  }
  ws.setCanvasOverlay([hud, banner]);
  let lastUi = 0;
  function renderHud() {
    const s = runtime.state;
    put(hud, 
      anim.isPaused ? h('span', { class: 'trk-chip warn' }, 'Animasi dijeda') : null,
      track.state === 'berjalan' ? h('span', { class: `trk-chip${s.faceLive ? ' ok' : ' warn'}` }, s.faceLive ? 'Terlacak' : 'Tracking hilang') : null,
      // ekspresi hanya ditampilkan bila bukan netral (HUD tetap sederhana)
      s.expression !== 'netral' ? h('span', { class: 'trk-chip' }, `${EXPRESSION_LABELS[s.expression]} (${SOURCE_LABEL[s.expressionSource]})`) : null,
    );
  }
  function onFrameUi() {
    micPanel.tick(performance.now());
    const now = performance.now();
    if (now - lastUi < 200) return;
    lastUi = now;
    renderHud();
    refreshStatuses();
    if (ws.isPanelVisible('performa')) refreshPerf();
    if (ws.isPanelVisible('ekspresi')) {
      const box = exprScroll.querySelector('[data-expr-state]');
      if (box) put(box, statRow('Ekspresi aktif', `${EXPRESSION_LABELS[runtime.state.expression]} (${SOURCE_LABEL[runtime.state.expressionSource]})`), statRow('Bentuk mulut', MOUTH_LABELS[runtime.state.mouth]));
    }
  }
  track.onState(() => { syncTools(); renderBanner(); if (ws.isPanelVisible('performa')) refreshPerf(); renderHud(); if (track.state === 'galat' && track.error) say(track.error.message, 'err'); });

  // ---------- toolbar ----------
  const btnPause = ibtn('pause', 'Jeda animasi', () => { if (anim.isPaused) anim.resume(); else anim.pause(); runtime.wake(); syncTools(); refreshStatuses(); }, { cls: 'tool-btn', text: 'Jeda' });
  const btnStop = ibtn('stop', 'Hentikan semua preset', () => { anim.stopAll(); runtime.wake(); }, { cls: 'tool-btn', text: 'Stop' });
  const btnCam = ibtn('camera', 'Mulai tracking kamera', () => { if (track.state === 'berjalan' || track.busy) track.stop(); else void track.start(); }, { cls: 'tool-btn', text: 'Kamera' });
  function syncTools() {
    const paused = anim.isPaused;
    btnPause.setAttribute('aria-label', paused ? 'Lanjutkan animasi' : 'Jeda animasi');
    btnPause.title = btnPause.getAttribute('aria-label') ?? '';
    const t = btnPause.querySelector('.ibtn-text');
    if (t) t.textContent = paused ? 'Lanjut' : 'Jeda';
    btnPause.querySelector('svg')?.replaceWith(icon(paused ? 'play' : 'pause'));
    setPressed(btnPause, paused);
    const on = track.state === 'berjalan' || track.busy;
    btnCam.setAttribute('aria-label', on ? 'Berhenti tracking kamera' : 'Mulai tracking kamera');
    btnCam.title = btnCam.getAttribute('aria-label') ?? '';
    const ct = btnCam.querySelector('.ibtn-text');
    if (ct) ct.textContent = on ? 'Berhenti' : 'Kamera';
    setPressed(btnCam, on);
  }
  ws.setTools([btnPause, btnStop, btnCam]);
  ws.setMenu([
    { icon: 'bone', label: 'Ke Bone Editor', href: '#/tulang' },
    { icon: 'camera', label: 'Ke Lacak wajah dan badan', href: '#/lacak' },
  ]);
  ws.setPanels([
    { id: 'preset', label: 'Preset', icon: 'play', side: 'left', el: presetPanel },
    { id: 'ekspresi', label: 'Ekspresi', icon: 'face', side: 'left', el: exprPanel },
    { id: 'mulut', label: 'Mulut', icon: 'user', side: 'left', el: mouthPanel },
    { id: 'physics', label: 'Physics', icon: 'bone', side: 'right', el: physPanel },
    { id: 'performa', label: 'Performa', icon: 'activity', side: 'right', el: perfPanel },
  ]);
  ws.onPanelShown((id) => { if (id === 'performa') refreshPerf(); if (id === 'ekspresi') renderExpr(); });
  const perfTimer = window.setInterval(() => { if (!document.hidden && ws.isPanelVisible('performa')) refreshPerf(); }, 500);

  function renderAll() {
    renderPresets();
    renderExpr();
    renderMouth();
    renderPhysics();
    renderPerf();
  }

  // ---------- pembersihan: tidak ada scheduler, timer, listener, atau kamera yang tertinggal ----------
  ctx.onLeave(() => {
    document.removeEventListener('visibilitychange', releaseMic);
    window.clearTimeout(lipTimer);
    void saveLipSync(ctx.store, lipSync).catch(() => {});
    micPanel.dispose();
    window.clearInterval(perfTimer);
    track.dispose();
    sched.dispose();
    runtime.dispose();
    stage.dispose();
    void flush();
    ws.dispose();
  });

  renderAll();
  renderHud();
  syncTools();
  sched.wake();
  return ws.el;
};
