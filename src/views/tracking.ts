// Lacak (Fase 4): workspace uji tracking wajah dan badan. Avatar memakai layer, sprite, dan rig
// proyek yang sama dengan Rakit/Tulang; tracking hanya menghasilkan pose sementara (runtime).

import { transformOf } from '../core/assemblyOps';
import { categoryLabel } from '../core/categories';
import { createStage } from '../canvasKit';
import type { View } from '../context';
import { emptyState, h } from '../dom';
import { layerBounds, unionRects, type Rect } from '../core/geometry';
import { ibtn, panelTitle, setPressed, tbtn } from '../ui';
import { icon, type IconName } from '../icons';
import type { Layer, Part } from '../core/model';
import { pruneBindings, type RigState } from '../core/rig';
import { loadSheet, releaseSheets } from '../sheet';
import { assetStatus, prefetchAll, type AssetStatus } from '../platform/web/assets';
import { CameraManager } from '../core/tracking/camera';
import { STEPS, isCalibrated, type Calibration } from '../core/tracking/calibration';
import { TrackingEngine } from '../core/tracking/engine';
import { appDetectors } from '../platform/web/detectors';
import { describeTimings } from '../core/tracking/timings';
import { resolveMouthMap, type LayerInfo } from '../core/tracking/mapper';
import { AnimationEngine } from '../core/animation/engine';
import { AvatarRuntime } from '../core/animation/runtime';
import { FrameScheduler } from '../core/animation/scheduler';
import { browserSchedEnv, browserEngineEnv } from '../platform/web/env';
import { WebCameraSource } from '../platform/web/camera';
import { ANIM_PROFILES } from '../core/animation/settings';
import { loadAnimSettings, loadPresets } from '../storage/animationStore';
import { TrackingPipeline, type PipelineState } from '../core/tracking/pipeline';
import {
  MODE_SMOOTHING,
  PART_KEYS,
  PART_LABELS,
  PROFILES,
  defaultSettings,
  type PartKey,
  type ProfileId,
  type TrackingSettings,
} from '../core/tracking/settings';
import { loadCalibration, loadSettings, resetCalibration, saveCalibration, saveSettings } from '../storage/trackingStore';
import { EXPRESSIONS, EXPRESSION_LABELS, MOUTH_LABELS, MOUTH_MAIN, MOUTH_VOWELS, type Expression, type MouthShape } from '../core/tracking/types';
import { Viewport } from '../core/viewport';
import { createWorkspace } from '../workspace';

const PRIVACY = [
  'Kamera hanya menyala setelah Anda menekan Mulai dan memberi izin; tidak pernah otomatis.',
  'Video diproses di perangkat ini saja. Tidak ada video, foto, atau data wajah yang dikirim ke server atau disimpan.',
  'Yang disimpan di IndexedDB hanya angka pengaturan dan hasil kalibrasi.',
  'Kamera dimatikan saat Anda menekan Berhenti, berpindah halaman, atau menutup/menyembunyikan tab.',
];

const STATUS_LABEL: Record<string, string> = { idle: 'Nonaktif', searching: 'Mencari...', tracking: 'Terdeteksi', lost: 'Hilang' };
const PERM_LABEL: Record<string, string> = {
  unknown: 'Belum diketahui',
  prompt: 'Belum diminta',
  granted: 'Diizinkan',
  denied: 'Ditolak',
  unsupported: 'Tidak didukung',
};
const CAM_LABEL: Record<string, string> = { mati: 'Mati', meminta: 'Meminta izin...', aktif: 'Aktif', galat: 'Galat' };
const ENGINE_LABEL: Record<string, string> = {
  berhenti: 'Berhenti',
  memulai: 'Menyiapkan kamera dan model...',
  berjalan: 'Berjalan',
  galat: 'Galat',
};

const mb = (b: number) => `${(b / 1048576).toFixed(1)} MB`;

export const trackingView: View = async (ctx) => {
  const projectId = ctx.getCurrentProjectId();
  const project = projectId ? await ctx.store.getProject(projectId) : undefined;
  const page = (body: HTMLElement) => h('div', { class: 'stack' }, h('h1', {}, 'Lacak wajah dan badan'), body);
  if (!projectId || !project) {
    return page(emptyState('Belum ada proyek aktif', 'Pilih atau buat proyek terlebih dahulu.', h('a', { class: 'btn primary', href: '#/proyek' }, 'Ke halaman Proyek')));
  }
  const parts = await ctx.store.listParts(projectId);
  const model = await ctx.store.getActiveModel(projectId);
  const assembly = await ctx.store.getAssembly(model.id);
  const partById = new Map<string, Part>(parts.map((p) => [p.id, p]));
  const layers: Layer[] = (assembly?.layers ?? []).filter((l) => partById.has(l.partId));
  if (layers.length === 0) {
    return page(emptyState('Rakitan karakter masih kosong', 'Susun layer karakter di Rakit dan buat rig di Tulang, lalu kembali ke sini untuk menguji tracking.', h('a', { class: 'btn primary', href: '#/rakit' }, 'Ke Rakit karakter')));
  }

  const spriteAssets = await ctx.store.listAssets(projectId);
  const bitmaps = new Map<string, ImageBitmap>();
  for (const a of spriteAssets) if (parts.some((p) => p.assetId === a.id)) bitmaps.set(a.id, await loadSheet(a));
  ctx.onLeave(() => releaseSheets());

  const layerIds = new Set(layers.map((l) => l.id));
  const savedRig = await ctx.store.getRig(model.id);
  const rig: RigState = { bones: savedRig?.bones ?? [], bindings: pruneBindings(savedRig?.bindings ?? [], layerIds) };
  const hasRig = rig.bones.length > 0;

  let settings: TrackingSettings = await loadSettings(ctx.store);
  let calibration: Calibration = await loadCalibration(ctx.store);
  const pipeline = new TrackingPipeline(settings, calibration);

  // ---------- info layer untuk mapper ----------
  const infos: LayerInfo[] = layers.map((l) => {
    const part = partById.get(l.partId)!;
    const b = layerBounds(transformOf(l, part));
    return { id: l.id, category: part.category, name: part.name, x: b.x + b.w / 2, y: b.y + b.h / 2, w: b.w, h: b.h };
  });
  const mouthLayers = infos.filter((i) => i.category === 'mouth');

  // ---------- workspace ----------
  const ws = createWorkspace({ title: `Lacak: ${project.name}`, backHref: '#/tulang', backLabel: 'Kembali ke Bone Editor' });
  ws.setSave('saved');
  const say = (t: string, k: 'ok' | 'err' | 'info' = 'info') => ws.toast(t, k);

  // video pemrosesan: dirender (opacity 0) agar dekode/callback frame tetap berjalan di semua browser
  const procVideo = h('video', { class: 'trk-proc', playsinline: true, muted: true, 'aria-hidden': 'true', tabindex: '-1' });
  const camera = new CameraManager(new WebCameraSource());
  const engine = new TrackingEngine(camera, pipeline, procVideo, appDetectors, browserEngineEnv());
  engine.externalSettle = true; // scheduler avatar (Fase 5) yang mengembalikan pipeline ke netral

  // ---------- simpan otomatis (pengaturan) ----------
  let saveTimer: number | undefined;
  let pendingSave = false;
  const flushSettings = async () => {
    if (saveTimer !== undefined) window.clearTimeout(saveTimer);
    saveTimer = undefined;
    if (!pendingSave) return;
    pendingSave = false;
    try {
      await saveSettings(ctx.store, settings);
      if (!pendingSave) ws.setSave('saved');
    } catch (e) {
      ws.setSave('error');
      say(e instanceof Error ? e.message : 'Gagal menyimpan pengaturan.', 'err');
    }
  };
  const changed = () => {
    pipeline.setSettings(settings);
    runtime.setTrackingSettings(settings);
    pendingSave = true;
    ws.setSave('saving');
    if (saveTimer !== undefined) window.clearTimeout(saveTimer);
    saveTimer = window.setTimeout(() => void flushSettings(), 400);
    refreshStatus();
    stage.invalidate();
  };

  // ---------- kanvas avatar ----------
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
    // ruang ekstra agar gerakan kepala/badan tidak keluar kanvas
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
    (w, hh, pw, ph) => vp.panBy((w - pw) / 2, (hh - ph) / 2),
    vp,
  );
  ws.canvasHost.append(stage.wrap, procVideo);

  // ---------- avatar runtime (Fase 5): render terpisah dari inferensi tracking ----------
  const animSettings = await loadAnimSettings(ctx.store, projectId);
  const animEngine = new AnimationEngine();
  animEngine.setCustom(await loadPresets(ctx.store));
  const runtime = new AvatarRuntime({
    layers, infos, rig, pipeline, anim: animEngine, settings: animSettings, trackSettings: settings,
    onFrame: (l) => { shown = l; stage.invalidate(); idleUi(); },
  });
  const sched = new FrameScheduler(browserSchedEnv(), (dt, now) => runtime.tick(dt, now), ANIM_PROFILES[animSettings.profile].targetFps, () => runtime.resync());
  runtime.wake = () => sched.wake();
  sched.wake();

  const hud = h('div', { class: 'trk-hud', role: 'status', 'aria-live': 'polite' });
  ws.canvasHost.append(hud);
  ws.setCanvasOverlay([ibtn('fit', 'Pas layar', () => fitView())]);

  // ---------- panel Kamera ----------
  const previewVideo = h('video', { class: 'trk-preview', playsinline: true, muted: true, autoplay: true, 'aria-label': 'Pratinjau kamera' });
  const calVideo = h('video', { class: 'trk-preview', playsinline: true, muted: true, autoplay: true, 'aria-label': 'Pratinjau kamera untuk kalibrasi' });
  const previewBox = h('div', { class: 'trk-previewbox' }, previewVideo, h('p', { class: 'muted trk-previewoff' }, 'Kamera mati. Tekan Mulai untuk menyalakan.'));
  const errorBox = h('div', { class: 'card err', role: 'alert', hidden: true });
  const noticeBox = h('p', { class: 'muted', role: 'status' });
  const statusRows = h('div', { class: 'trk-rows' });
  const dataRows = h('div', { class: 'trk-rows' });
  const modelBox = h('div', { class: 'stack-sm' });
  const camButtons = h('div', { class: 'btn-grid two' });
  const profileSel = h('select', { 'aria-label': 'Profil performa' }) as HTMLSelectElement;
  for (const p of Object.values(PROFILES)) profileSel.append(h('option', { value: p.id }, p.label));
  profileSel.value = settings.profile;
  const profileNote = h('p', { class: 'muted' });
  profileSel.addEventListener('change', () => {
    settings = { ...settings, profile: profileSel.value as ProfileId };
    changed();
    if (engine.busy) say('Profil baru dipakai saat Mulai berikutnya.', 'info');
  });

  const camScroll = h('div', { class: 'panel-scroll' });
  const camPanel = h('div', { class: 'panel' }, camScroll);

  function renderCamera() {
    const running = engine.state === 'berjalan';
    const busy = engine.busy;
    previewBox.classList.toggle('on', camera.active);
    previewVideo.style.transform = settings.mirror ? 'scaleX(-1)' : '';
    calVideo.style.transform = settings.mirror ? 'scaleX(-1)' : '';
    const startBtn = tbtn(busy ? 'stop' : 'camera', busy ? 'Berhenti' : 'Mulai tracking', () => toggleTracking(), busy ? '' : 'primary');
    const switchBtn = tbtn('sync', 'Ganti kamera', () => void engine.switchCamera());
    switchBtn.disabled = !running || camera.devices.length < 2;
    camButtons.replaceChildren(startBtn, switchBtn);

    const err = engine.error ?? (camera.error && engine.state !== 'berhenti' ? { kind: 'camera', message: camera.error.message } : null);
    errorBox.hidden = !err;
    errorBox.replaceChildren(...(err ? [h('p', {}, err.message), ...(engine.state === 'galat' ? [tbtn('sync', 'Coba lagi', () => void toggleTracking())] : [])] : []));
    noticeBox.textContent = engine.notice || (engine.state === 'memulai' || engine.poseLoading ? engine.progressText + (engine.progress !== undefined ? ` ${Math.round(engine.progress * 100)}%` : '') : '');

    profileNote.textContent = `${PROFILES[settings.profile].description} Sasaran ${PROFILES[settings.profile].targetFps} FPS (sasaran, bukan jaminan).`;
  }

  function row(label: string, value: string, tone?: 'ok' | 'warn' | 'err') {
    return h('div', { class: 'trk-row' }, h('span', { class: 'muted' }, label), h('span', { class: tone ? `badge ${tone}` : '' }, value));
  }
  const tone = (s: string) => (s === 'tracking' ? 'ok' : s === 'lost' ? 'warn' : undefined);

  function refreshStatus() {
    renderCamera();
    const st = engine.current;
    statusRows.replaceChildren(
      row('Izin kamera', PERM_LABEL[camera.permission] ?? camera.permission, camera.permission === 'granted' ? 'ok' : camera.permission === 'denied' ? 'err' : undefined),
      row('Kamera', CAM_LABEL[camera.status] ?? camera.status, camera.status === 'aktif' ? 'ok' : camera.status === 'galat' ? 'err' : undefined),
      row('Tracking', ENGINE_LABEL[engine.state] ?? engine.state, engine.state === 'berjalan' ? 'ok' : engine.state === 'galat' ? 'err' : undefined),
      row('Wajah', STATUS_LABEL[st?.face ?? 'idle'], tone(st?.face ?? 'idle')),
      row('Badan', STATUS_LABEL[st?.body ?? 'idle'], tone(st?.body ?? 'idle')),
      row('FPS (terukur)', engine.state === 'berjalan' ? `${engine.stats.fps}` : '-'),
      row('Waktu deteksi', engine.state === 'berjalan' ? `${engine.stats.inferMs} ms` : '-'),
      row('Mesin', engine.stats.delegate ? (engine.stats.delegate === 'GPU' ? 'GPU' : 'CPU (lebih lambat)') : '-'),
      ...(engine.state === 'berjalan' || engine.timings.previewMs !== undefined ? [panelTitle('Waktu startup'), ...describeTimings(engine.timings).map((r) => row(r.label, r.value))] : []),
    );
    renderHud(st);
  }

  function renderHud(st: PipelineState | null) {
    const chips: HTMLElement[] = [];
    if (engine.state === 'berjalan') {
      const lost = st && (st.face === 'lost' || (settings.body && st.body === 'lost'));
      chips.push(h('span', { class: `trk-chip ${lost ? 'warn' : st?.face === 'tracking' ? 'ok' : ''}` }, lost ? 'Tracking hilang' : st?.face === 'tracking' ? 'Terlacak' : 'Mencari wajah...'));
      chips.push(h('span', { class: 'trk-chip' }, `${engine.stats.fps} FPS`));
      if (st) chips.push(h('span', { class: 'trk-chip' }, EXPRESSION_LABELS[st.expression]));
    } else if (engine.state === 'berhenti' && !pipeline.isSettled()) {
      chips.push(h('span', { class: 'trk-chip' }, 'Kembali ke netral...'));
    } else if (engine.state === 'galat') {
      chips.push(h('span', { class: 'trk-chip err' }, 'Galat'));
    } else if (engine.state === 'berhenti') {
      chips.push(h('span', { class: 'trk-chip' }, 'Tracking berhenti'));
    } else {
      chips.push(h('span', { class: 'trk-chip' }, ENGINE_LABEL[engine.state]));
    }
    hud.replaceChildren(...chips);
  }

  // ---------- data langsung (dibatasi ~8 Hz) ----------
  let lastData = 0;
  const bar = (label: string, v: number, lo: number, hi: number, text: string) => {
    const pct = Math.max(0, Math.min(100, ((v - lo) / (hi - lo)) * 100));
    return h(
      'div',
      { class: 'trk-meter' },
      h('div', { class: 'trk-row' }, h('span', { class: 'muted' }, label), h('span', {}, text)),
      h('div', { class: 'trk-bar', role: 'presentation' }, h('div', { style: `width:${pct}%` })),
    );
  };
  const deg = (r: number) => `${Math.round((r * 180) / Math.PI)}°`;
  function renderData(st: PipelineState | null) {
    if (!st || engine.state !== 'berjalan') {
      dataRows.replaceChildren(h('p', { class: 'muted' }, 'Data muncul saat tracking berjalan.'));
      return;
    }
    const n = st.n;
    const f = st.raw.face;
    dataRows.replaceChildren(
      bar('Posisi kepala X', n.headX, -1, 1, n.headX.toFixed(2)),
      bar('Posisi kepala Y', n.headY, -1, 1, n.headY.toFixed(2)),
      bar('Rotasi kepala (miring)', n.roll, -1, 1, f ? deg(f.roll) : '-'),
      bar('Menoleh (estimasi)', n.yaw, -1, 1, f ? deg(f.yaw) : '-'),
      bar('Mata kiri terbuka', n.eyeOpenL, 0, 1, `${Math.round(n.eyeOpenL * 100)}%`),
      bar('Mata kanan terbuka', n.eyeOpenR, 0, 1, `${Math.round(n.eyeOpenR * 100)}%`),
      bar('Arah pandang X (estimasi)', n.gazeX, -1, 1, n.gazeX.toFixed(2)),
      bar('Bukaan mulut', n.mouthOpen, 0, 1, `${Math.round(n.mouthOpen * 100)}% - ${MOUTH_LABELS[st.mouth]}`),
      bar('Gerak badan X', n.bodyX, -1, 1, st.body === 'tracking' ? n.bodyX.toFixed(2) : 'tidak terdeteksi'),
      bar('Condong badan', n.lean, -1, 1, st.body === 'tracking' ? (st.hipsEstimated ? 'estimasi dari bahu' : 'dari bahu dan pinggul') : 'tidak terdeteksi'),
      row('Ekspresi', EXPRESSION_LABELS[st.expression] + (pipeline.expression.locked ? ' (dikunci)' : ' (otomatis)')),
    );
  }

  /** Saat kamera tidak berjalan, engine tidak mengirim frame; scheduler avatar yang memperbarui HUD (mis. selesai kembali ke netral). */
  function idleUi() {
    if (engine.state === 'berjalan') return;
    const now = performance.now();
    if (now - lastData < 150) return;
    lastData = now;
    const st = pipeline.isSettled() ? null : pipeline.state(now);
    renderData(st);
    renderHud(st);
  }
  engine.onFrame((st) => {
    runtime.wake(); // hasil deteksi baru: scheduler render menginterpolasi menuju nilai ini
    const now = performance.now();
    if (st === null || now - lastData > 120) {
      lastData = now;
      renderData(st);
      renderHud(st);
      advanceCalibration(st);
    }
  });
  engine.onState(() => {
    refreshStatus();
    syncTools();
    renderCalibration();
    syncPreviewStream();
  });
  camera.onChange(() => refreshStatus());

  function syncPreviewStream() {
    const s = camera.stream as unknown as MediaStream | null; // implementasi web: StreamLike adalah MediaStream
    for (const v of [previewVideo, calVideo]) {
      if (v.srcObject !== s) {
        v.srcObject = s;
        if (s) void v.play().catch(() => undefined);
      }
    }
  }

  // ---------- model / offline ----------
  let modelAssets: AssetStatus | null = null;
  let downloading = false;
  let dlText = '';
  async function refreshAssets() {
    modelAssets = await assetStatus(import.meta.env.BASE_URL);
    renderModel();
  }
  function renderModel() {
    const kids: HTMLElement[] = [panelTitle('Model tracking')];
    if (!modelAssets) kids.push(h('p', { class: 'muted' }, 'Memeriksa...'));
    else if (modelAssets.error || !modelAssets.manifest) kids.push(h('div', { class: 'card err', role: 'alert' }, h('p', {}, modelAssets.error?.message ?? 'Aset tidak tersedia.')));
    else {
      const m = modelAssets.manifest;
      const total = modelAssets.totalBytes;
      const all = m.files.every((f) => modelAssets!.cached[f.path] === 'tersimpan');
      kids.push(
        h('p', { class: 'muted' }, `MediaPipe ${m.mediapipeVersion} (Apache-2.0), dilayani dari situs ini tanpa CDN. Ukuran total unduhan pertama sekitar ${mb(total)}.`),
        row('Tersimpan untuk offline', all ? 'Ya' : modelAssets.cached[m.files[0].path] === 'tidak-tersedia' ? 'Tidak didukung' : 'Belum', all ? 'ok' : 'warn'),
      );
      const btn = tbtn('download', downloading ? dlText || 'Mengunduh...' : all ? 'Sudah tersimpan' : 'Unduh untuk offline', () => void download());
      btn.disabled = downloading || all;
      kids.push(btn);
      if (!all) kids.push(h('p', { class: 'muted' }, 'Model juga otomatis diunduh saat Mulai tracking pertama kali. Agar tersimpan untuk offline, aplikasi perlu dibuka sekali lagi setelah Service Worker aktif.'));
    }
    modelBox.replaceChildren(...kids);
  }
  async function download() {
    downloading = true;
    renderModel();
    try {
      await prefetchAll(import.meta.env.BASE_URL, (done, total) => {
        dlText = `Mengunduh ${Math.min(100, Math.round((done / Math.max(total, 1)) * 100))}%`;
        renderModel();
      });
      say('Model selesai diunduh.', 'ok');
    } catch (e) {
      say(e instanceof Error ? e.message : 'Unduhan gagal.', 'err');
    }
    downloading = false;
    dlText = '';
    await refreshAssets();
  }

  camScroll.append(
    previewBox,
    errorBox,
    noticeBox,
    camButtons,
    h('label', { class: 'field' }, h('span', {}, 'Profil performa'), profileSel),
    profileNote,
    panelTitle('Status'),
    statusRows,
    panelTitle('Data tracking'),
    dataRows,
    modelBox,
    panelTitle('Privasi kamera'),
    h('ul', { class: 'trk-privacy' }, ...PRIVACY.map((t) => h('li', {}, t))),
    ...(hasRig ? [] : [h('div', { class: 'card warn' }, h('p', {}, 'Proyek ini belum punya rig. Hanya kedipan, pupil, alis, dan mulut yang bergerak; kepala dan badan butuh bone.'), h('a', { class: 'btn', href: '#/tulang' }, 'Buat rig di Tulang'))]),
  );

  // ---------- kontrol utama ----------
  async function toggleTracking() {
    if (engine.busy) {
      engine.stop();
      return;
    }
    void camera.refreshPermission(); // tidak ditunggu: getUserMedia dimulai segera
    await engine.start();
  }

  // ---------- kalibrasi ----------
  let calIndex = 0;
  let calState: 'idle' | 'running' | 'ok' | 'fail' = 'idle';
  let calMsg = '';
  let calProgress = 0;
  const calScroll = h('div', { class: 'panel-scroll' });
  const calPanel = h('div', { class: 'panel' }, calScroll);

  function startStep(i: number) {
    if (engine.state !== 'berjalan') {
      say('Mulai tracking dulu, lalu ulangi tahap ini.', 'info');
      return;
    }
    calIndex = i;
    pipeline.startCalibration(STEPS[i]);
    calState = 'running';
    calMsg = '';
    calProgress = 0;
    renderCalibration();
  }

  function advanceCalibration(st: PipelineState | null) {
    const sess = pipeline.calibrationSession;
    if (calState !== 'running' || !sess) return;
    const p = sess.progress();
    calProgress = p.progress;
    if (p.done) {
      const res = sess.finish();
      pipeline.cancelCalibration();
      if (res.ok) {
        calibration = res.calibration;
        pipeline.setCalibration(calibration);
        void saveCalibration(ctx.store, calibration).then(() => ws.setSave('saved'), (e) => say(e instanceof Error ? e.message : 'Gagal menyimpan kalibrasi.', 'err'));
        calState = 'ok';
        calMsg = 'Berhasil.';
      } else {
        calState = 'fail';
        calMsg = res.reason ?? 'Gagal.';
      }
      renderCalibration();
      return;
    }
    // pembaruan ringan: hanya bilah progres dan petunjuk deteksi
    const barEl = calScroll.querySelector<HTMLElement>('.trk-calbar > div');
    if (barEl) barEl.style.width = `${Math.round(calProgress * 100)}%`;
    const hint = calScroll.querySelector<HTMLElement>('.trk-calhint');
    if (hint) hint.textContent = p.detecting ? 'Terdeteksi. Lakukan gerakan dan tahan.' : STEPS[calIndex].needsBody ? 'Bahu belum terdeteksi. Mundurkan kamera hingga bahu terlihat.' : 'Wajah belum terdeteksi. Hadapkan wajah ke kamera.';
    void st;
  }

  function renderCalibration() {
    const step = STEPS[calIndex];
    const running = engine.state === 'berjalan';
    const list = h(
      'ol',
      { class: 'trk-steps' },
      ...STEPS.map((s, i) =>
        h(
          'li',
          { class: i === calIndex ? 'on' : '' },
          h('button', { type: 'button', class: 'trk-step', 'aria-current': i === calIndex ? 'step' : undefined, onclick: () => { calIndex = i; calState = 'idle'; calMsg = ''; pipeline.cancelCalibration(); renderCalibration(); } },
            icon(calibration.done[s.id] ? 'check' : 'clock', { size: 18 }),
            h('span', {}, `${i + 1}. ${s.title}`),
          ),
        ),
      ),
    );
    const actions: HTMLElement[] = [];
    if (calState === 'running') actions.push(tbtn('x', 'Batalkan', () => { pipeline.cancelCalibration(); calState = 'idle'; renderCalibration(); }));
    else {
      const start = tbtn('play', calState === 'idle' ? 'Mulai tahap' : 'Ulangi', () => startStep(calIndex), calState === 'idle' ? 'primary' : '');
      start.disabled = !running;
      actions.push(start);
      const next = tbtn('chevron-right', calIndex === STEPS.length - 1 ? 'Selesai' : calState === 'ok' ? 'Lanjut' : 'Lewati', () => {
        if (calIndex < STEPS.length - 1) calIndex++;
        calState = 'idle';
        calMsg = '';
        renderCalibration();
      });
      actions.push(next);
    }
    calScroll.replaceChildren(
      h('p', { class: 'muted' }, isCalibrated(calibration) ? 'Kalibrasi tersimpan. Ulangi tahap mana pun bila hasil kurang pas.' : 'Kalibrasi tidak wajib, tetapi membuat gerakan lebih sesuai dengan wajah dan posisi duduk Anda.'),
      ...(running ? [] : [h('div', { class: 'card warn' }, h('p', {}, 'Tekan Mulai tracking (toolbar) agar kamera aktif, lalu kalibrasi.'))]),
      h('div', { class: 'trk-previewbox on' }, calVideo),
      list,
      h('div', { class: 'card' }, h('h3', {}, `${calIndex + 1}. ${step.title}`), h('p', {}, step.instruction), step.needsBody ? h('p', { class: 'muted' }, 'Tahap ini opsional bila bahu tidak terlihat kamera.') : null,
        h('div', { class: 'trk-calbar', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(Math.round(calProgress * 100)), 'aria-label': 'Progres tahap' }, h('div', { style: `width:${Math.round(calProgress * 100)}%` })),
        h('p', { class: 'muted trk-calhint' }, calState === 'running' ? 'Lakukan gerakan dan tahan.' : ''),
        calState === 'ok' ? h('p', { class: 'badge ok', role: 'status' }, 'Berhasil') : null,
        calState === 'fail' ? h('p', { class: 'badge err', role: 'alert' }, calMsg) : null,
      ),
      h('div', { class: 'btn-grid two' }, ...actions),
      tbtn('trash', 'Reset kalibrasi', async () => {
        calibration = await resetCalibration(ctx.store);
        pipeline.setCalibration(calibration);
        calState = 'idle';
        calIndex = 0;
        renderCalibration();
        say('Kalibrasi direset ke nilai bawaan.', 'ok');
      }),
    );
  }

  // ---------- panel Atur ----------
  const setScroll = h('div', { class: 'panel-scroll' });
  const setPanel = h('div', { class: 'panel' }, setScroll);

  function slider(label: string, value: number, min: number, max: number, step: number, onSet: (v: number) => void, fmt: (v: number) => string = (v) => v.toFixed(2)) {
    const input = h('input', { type: 'range', min, max, step, 'aria-label': label }) as HTMLInputElement;
    input.value = String(value);
    const out = h('output', {}, fmt(value));
    input.addEventListener('input', () => {
      const v = Number(input.value);
      out.textContent = fmt(v);
      onSet(v);
    });
    return h('label', { class: 'field' }, h('span', { class: 'row between' }, h('span', {}, label), out), input);
  }
  function check(label: string, value: boolean, onSet: (v: boolean) => void) {
    const input = h('input', { type: 'checkbox' }) as HTMLInputElement;
    input.checked = value;
    input.addEventListener('change', () => onSet(input.checked));
    return h('label', { class: 'trk-check' }, input, h('span', {}, label));
  }
  const pct = (v: number) => `${Math.round(v * 100)}%`;

  function setMode(m: 'direct' | 'smooth') {
    settings = { ...settings, mode: m, smoothing: MODE_SMOOTHING[m] };
    changed();
    renderSettings();
    syncTools();
  }

  const deg1 = (v: number) => `${Math.round(v)}°`;
  const signed = (v: number) => `${v > 0 ? '+' : ''}${Math.round(v * 100)}%`;
  function setRig(edit: (r: TrackingSettings['rig']) => void) {
    const r = structuredClone(settings.rig);
    edit(r);
    settings = { ...settings, rig: r };
    changed();
  }

  function renderSettings() {
    const R = settings.rig;
    const mode = h(
      'div',
      { class: 'seg', role: 'group', 'aria-label': 'Mode tracking' },
      ...(['direct', 'smooth'] as const).map((m) => h('button', { type: 'button', class: `seg-btn${settings.mode === m ? ' on' : ''}`, 'aria-pressed': String(settings.mode === m), onclick: () => setMode(m) }, m === 'direct' ? 'Langsung' : 'Halus')),
    );
    const exprSeg = h(
      'div',
      { class: 'seg', role: 'group', 'aria-label': 'Ekspresi' },
      h('button', { type: 'button', class: `seg-btn${settings.expression.mode === 'auto' ? ' on' : ''}`, 'aria-pressed': String(settings.expression.mode === 'auto'), onclick: () => setExpr('auto') }, 'Otomatis'),
      ...EXPRESSIONS.map((e) => h('button', { type: 'button', class: `seg-btn${settings.expression.mode === e ? ' on' : ''}`, 'aria-pressed': String(settings.expression.mode === e), onclick: () => setExpr(e) }, EXPRESSION_LABELS[e])),
    );
    const mouthMapper: HTMLElement[] = [];
    if (mouthLayers.length >= 2) {
      const auto = resolveMouthMap(mouthLayers, settings.mouthMap);
      mouthMapper.push(panelTitle('Sprite bentuk mulut'), h('p', { class: 'muted' }, 'Dicari otomatis dari nama bagian (tutup, kecil, sedang, lebar, senyum, sedih). Pilih sprite lain untuk mengganti; slot kosong memakai bentuk terdekat.'));
      const slot = (shape: MouthShape): HTMLElement => {
        const sel = h('select', { 'aria-label': `Sprite mulut ${MOUTH_LABELS[shape]}` }) as HTMLSelectElement;
        sel.append(h('option', { value: '' }, '(otomatis / tidak ada)'));
        for (const m of mouthLayers) sel.append(h('option', { value: m.id }, m.name));
        sel.value = settings.mouthMap[shape] ?? '';
        sel.addEventListener('change', () => {
          const mm = { ...settings.mouthMap };
          if (sel.value) mm[shape] = sel.value;
          else delete mm[shape];
          settings = { ...settings, mouthMap: mm };
          changed();
          renderSettings();
        });
        const resolved = auto[shape] ? mouthLayers.find((x) => x.id === auto[shape])?.name : null;
        return h('label', { class: 'field' }, h('span', {}, `${MOUTH_LABELS[shape]}${resolved ? ` - dipakai: ${resolved}` : ' - belum ada sprite (memakai bentuk terdekat)'}`), sel);
      };
      for (const shape of MOUTH_MAIN) mouthMapper.push(slot(shape));
      mouthMapper.push(
        h('details', { class: 'vowel-slots' }, h('summary', {}, 'Slot vokal A/I/U/E/O (opsional)'), h('p', { class: 'muted' }, 'Dipakai hanya bila dipilih manual di Animasi > Mulut. Boleh dikosongkan.'), ...MOUTH_VOWELS.map(slot)),
      );
    } else if (mouthLayers.length === 1) {
      mouthMapper.push(h('p', { class: 'muted' }, 'Satu sprite mulut: bentuk mulut diperkirakan lewat skala sprite. Tambahkan beberapa sprite mulut (mis. bernama "mulut tutup", "mulut lebar") untuk bentuk berbeda.'));
    }
    const catHints: string[] = [];
    const has = (c: string) => infos.some((i) => i.category === c);
    if (!has('pupils')) catHints.push('Tidak ada layer kategori Pupil: arah pandang tidak menggerakkan apa pun.');
    if (!has('eyes')) catHints.push('Tidak ada layer kategori Mata: kedipan tidak terlihat.');
    if (!has('mouth')) catHints.push('Tidak ada layer kategori Mulut: bukaan mulut tidak terlihat.');

    setScroll.replaceChildren(
      panelTitle('Mode'),
      mode,
      slider('Penghalusan', settings.smoothing, 0, 1, 0.05, (v) => { settings = { ...settings, smoothing: v }; changed(); }, pct),
      slider('Stabilitas (zona mati: karakter diam saat Anda diam)', settings.stability, 0, 1, 0.05, (v) => { settings = { ...settings, stability: v }; changed(); }, pct),
      panelTitle('Sensitivitas'),
      slider('Keseluruhan', settings.sensitivity.global, 0, 2, 0.05, (v) => { settings = { ...settings, sensitivity: { ...settings.sensitivity, global: v } }; changed(); }, pct),
      slider('Kepala', settings.sensitivity.head, 0, 2, 0.05, (v) => { settings = { ...settings, sensitivity: { ...settings.sensitivity, head: v } }; changed(); }, pct),
      slider('Mata', settings.sensitivity.eyes, 0, 2, 0.05, (v) => { settings = { ...settings, sensitivity: { ...settings.sensitivity, eyes: v } }; changed(); }, pct),
      slider('Mulut', settings.sensitivity.mouth, 0, 2, 0.05, (v) => { settings = { ...settings, sensitivity: { ...settings.sensitivity, mouth: v } }; changed(); }, pct),
      slider('Badan', settings.sensitivity.body, 0, 2, 0.05, (v) => { settings = { ...settings, sensitivity: { ...settings.sensitivity, body: v } }; changed(); }, pct),
      slider('Rentang gerak (porsi batas rotasi bone)', settings.range, 0.2, 1, 0.05, (v) => { settings = { ...settings, range: v }; changed(); }, pct),
      slider('Pemulihan saat tracking hilang (detik)', settings.lostRecovery, 0.1, 3, 0.1, (v) => { settings = { ...settings, lostRecovery: v }; changed(); }, (v) => `${v.toFixed(1)} dtk`),
      panelTitle('Kepala (Head Rig)'),
      h('p', { class: 'muted' }, 'Sudut maksimum Head Angle X (menoleh), Y (menunduk/mendongak), dan Z (miring). Default sengaja ringan.'),
      slider('Head Angle X maks (menoleh)', R.head.yawMax, 2, 30, 1, (v) => setRig((r) => { r.head.yawMax = v; }), deg1),
      slider('Head Angle Y maks (angguk)', R.head.pitchMax, 2, 20, 1, (v) => setRig((r) => { r.head.pitchMax = v; }), deg1),
      slider('Head Angle Z maks (miring)', R.head.rollMax, 2, 30, 1, (v) => setRig((r) => { r.head.rollMax = v; }), deg1),
      slider('Deformasi 2.5D (geser fitur wajah)', R.head.deform, 0, 1, 0.05, (v) => setRig((r) => { r.head.deform = v; }), pct),
      slider('Gerak badan mengikuti posisi kepala', R.head.move, 0, 1, 0.05, (v) => setRig((r) => { r.head.move = v; }), pct),
      panelTitle('Mata dan alis (Eye Rig)'),
      check('Kedip tracking (mengikuti kamera)', R.eyes.trackingBlink, (v) => setRig((r) => { r.eyes.trackingBlink = v; })),
      slider('Ambang menutup', R.eyes.blinkClose, 0.1, 0.7, 0.01, (v) => setRig((r) => { r.eyes.blinkClose = v; }), pct),
      slider('Ambang membuka (histeresis)', R.eyes.blinkOpen, 0.2, 0.95, 0.01, (v) => setRig((r) => { r.eyes.blinkOpen = v; }), pct),
      tbtn('eye', 'Pratinjau kedip', () => runtime.previewBlink()),
      h('p', { class: 'muted' }, 'Kedip otomatis, kecepatan, dan interval diatur di halaman Animasi.'),
      slider('Ruang gerak pupil di dalam mata', R.eyes.pupilRange, 0.2, 1, 0.05, (v) => setRig((r) => { r.eyes.pupilRange = v; }), pct),
      slider('Kecepatan tanggap pupil', R.eyes.gazeResponse, 0.1, 1, 0.05, (v) => setRig((r) => { r.eyes.gazeResponse = v; }), pct),
      slider('Gerakan mikro pupil', R.eyes.gazeMicro, 0, 1, 0.05, (v) => setRig((r) => { r.eyes.gazeMicro = v; }), pct),
      slider('Ukuran pupil manual', R.eyes.pupil.size, -1, 1, 0.05, (v) => setRig((r) => { r.eyes.pupil.size = v; }), signed),
      check('Kedua pupil sama ukuran', R.eyes.pupil.sync, (v) => { setRig((r) => { r.eyes.pupil.sync = v; }); renderSettings(); }),
      ...(R.eyes.pupil.sync ? [] : [slider('Ukuran pupil kanan', R.eyes.pupil.sizeR, -1, 1, 0.05, (v) => setRig((r) => { r.eyes.pupil.sizeR = v; }), signed)]),
      slider('Skala pupil minimum', R.eyes.pupil.min, 0.3, 1, 0.05, (v) => setRig((r) => { r.eyes.pupil.min = v; }), pct),
      slider('Skala pupil maksimum', R.eyes.pupil.max, 1, 2, 0.05, (v) => setRig((r) => { r.eyes.pupil.max = v; }), pct),
      slider('Gerak alis', R.brows.range, 0.2, 1, 0.05, (v) => setRig((r) => { r.brows.range = v; }), pct),
      check('Alis kiri dan kanan bergerak mandiri', R.brows.independent, (v) => setRig((r) => { r.brows.independent = v; })),
      panelTitle('Ekspresi'),
      exprSeg,
      h('p', { class: 'muted' }, 'Pilihan manual mengunci ekspresi dan mengalahkan deteksi otomatis. "Merona" tidak dapat dideteksi dari landmark, jadi hanya manual.'),
      slider('Ambang deteksi otomatis', settings.expression.threshold, 0.3, 0.8, 0.05, (v) => { settings = { ...settings, expression: { ...settings.expression, threshold: v } }; changed(); }, pct),
      ...mouthMapper,
      panelTitle('Bagian yang dilacak'),
      check('Wajah', settings.face, (v) => { settings = { ...settings, face: v }; changed(); }),
      check('Badan (model pose)', settings.body, (v) => { settings = { ...settings, body: v }; changed(); if (v && engine.busy) say('Model badan dimuat saat Mulai berikutnya.', 'info'); }),
      check('Balik arah pandang pupil (kiri/kanan)', settings.gaze.invert, (v) => { settings = { ...settings, gaze: { ...settings.gaze, invert: v } }; changed(); }),
      slider('Imbangan putaran kepala pada pupil', settings.gaze.headComp, 0, 1, 0.05, (v) => { settings = { ...settings, gaze: { ...settings.gaze, headComp: v } }; changed(); }, pct),
      check('Tampilan cermin', settings.mirror, (v) => { settings = { ...settings, mirror: v }; changed(); }),
      ...PART_KEYS.map((k: PartKey) => check(PART_LABELS[k], settings.parts[k], (v) => { settings = { ...settings, parts: { ...settings.parts, [k]: v } }; changed(); })),
      ...catHints.map((t) => h('p', { class: 'muted' }, t)),
      tbtn('sync', 'Kembalikan pengaturan bawaan', () => { settings = defaultSettings(); profileSel.value = settings.profile; changed(); renderSettings(); syncTools(); say('Pengaturan dikembalikan ke bawaan.', 'ok'); }),
    );
  }
  function setExpr(m: 'auto' | Expression) {
    settings = { ...settings, expression: { ...settings.expression, mode: m } };
    changed();
    renderSettings();
  }

  // ---------- toolbar ----------
  const btnStart = ibtn('camera', 'Mulai tracking', () => void toggleTracking(), { cls: 'tool-btn', text: 'Mulai' });
  const btnMode = ibtn('activity', 'Ganti mode Langsung/Halus', () => setMode(settings.mode === 'direct' ? 'smooth' : 'direct'), { cls: 'tool-btn', text: 'Halus' });
  const btnReset = ibtn('sync', 'Reset pose ke netral', () => { runtime.resetAll(); say('Pose dikembalikan ke netral.', 'ok'); }, { cls: 'tool-btn', text: 'Reset' });
  ws.setTools([btnStart, btnMode, btnReset]);
  function syncTools() {
    const busy = engine.busy;
    const label = btnStart.querySelector('.ibtn-text');
    if (label) label.textContent = busy ? 'Berhenti' : 'Mulai';
    btnStart.setAttribute('aria-label', busy ? 'Berhenti tracking' : 'Mulai tracking');
    btnStart.title = busy ? 'Berhenti tracking' : 'Mulai tracking';
    setPressed(btnStart, busy);
    const iconHost = btnStart.querySelector('svg');
    const fresh = icon((busy ? 'stop' : 'camera') as IconName);
    if (iconHost) iconHost.replaceWith(fresh);
    const ml = btnMode.querySelector('.ibtn-text');
    if (ml) ml.textContent = settings.mode === 'direct' ? 'Langsung' : 'Halus';
  }
  ws.setMenu([
    { icon: 'bone', label: 'Bone Editor', href: '#/tulang' },
    { icon: 'layers', label: 'Rakit karakter', href: '#/rakit' },
    { icon: 'home', label: 'Beranda', href: '#/' },
  ]);
  ws.setHeaderActions([]);
  ws.setPanels([
    { id: 'kamera', label: 'Kamera', icon: 'camera', side: 'left', el: camPanel },
    { id: 'kalibrasi', label: 'Kalibrasi', icon: 'target', side: 'left', el: calPanel },
    { id: 'atur', label: 'Atur', icon: 'sliders', side: 'right', el: setPanel },
  ]);
  ws.canvasHost.setAttribute('data-categories', [...new Set(infos.map((i) => categoryLabel(i.category)))].join(','));

  // ---------- pembersihan: kamera WAJIB berhenti saat meninggalkan halaman ----------
  ctx.onLeave(() => {
    engine.dispose();
    sched.dispose();
    runtime.dispose();
    for (const v of [previewVideo, calVideo]) v.srcObject = null;
    stage.dispose();
    void flushSettings();
    ws.dispose();
  });

  renderSettings();
  renderCalibration();
  refreshStatus();
  renderData(null);
  syncTools();
  void camera.refreshPermission().then(refreshStatus);
  void refreshAssets();
  ws.openPanel('kamera');
  return ws.el;
};
