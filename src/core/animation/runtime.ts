// AvatarRuntime: satu-satunya tempat avatar dihitung per frame render.
//   tracking (diinterpolasi) + animasi (idle/napas/kedip/preset) + ekspresi/mulut + physics -> Layer untuk digambar.
// Dipakai bersama oleh halaman Lacak dan Animasi sehingga tidak ada sistem avatar kedua.
// Semua keluaran sementara (runtime); layer/rig tersimpan tidak pernah diubah.

import type { Layer } from '../model';
import { LipSyncProcessor, type LipSyncSettings } from '../audio/lipSync';
import { clampDelta, type RigState } from '../rig';
import { BlinkController, type BlinkConfig } from '../tracking/blink';
import { classifyMouth } from '../tracking/expression';
import { buildFaceIndex, mapFace, mouthPlan, type FaceIndex } from '../tracking/faceRig';
import { PupilMotion } from '../tracking/pupil';
import { applyRuntime, mapPose, withFaceHierarchy, type LayerInfo, type RuntimePose } from '../tracking/mapper';
import type { TrackingPipeline } from '../tracking/pipeline';
import type { TrackingSettings } from '../tracking/settings';
import { NEUTRAL, clamp, type Expression, type MouthShape, type Normalized } from '../tracking/types';
import {
  EXPRESSION_PROFILE,
  ExpressionBlender,
  FillWeights,
  MouthFader,
  MouthSelector,
  TrackSmoother,
  animationMapSettings,
  animationNormalized,
  combineFace,
  expressionLayerIds,
  mergeRuntime,
  resolveExpression,
  resolveMouth,
  type ExpressionSource,
} from './blend';
import { AnimationEngine } from './engine';
import { PhysicsSim, type PhysicsParams } from './physics';
import { ANIM_PROFILES, type AnimSettings } from './settings';

export interface RuntimeState {
  expression: Expression;
  expressionSource: ExpressionSource;
  mouth: MouthShape;
  faceLive: boolean;
  bodyLive: boolean;
  physicsBones: number;
}

export interface RuntimeStats {
  /** update Animation Engine per detik (nyata, dihitung dari jumlah update) */
  animRate: number;
  /** langkah simulasi physics per detik (nyata) */
  physicsRate: number;
}

/** Sumber level mikrofon untuk lip sync (diimplementasikan oleh MicManager; runtime tidak mengenal perangkat). */
export interface MicLevelSource {
  readonly active: boolean;
  /** level RMS sesaat 0..1 */
  read(): number;
}

export interface RuntimeDeps {
  layers: readonly Layer[];
  infos: readonly LayerInfo[];
  rig: RigState;
  pipeline: TrackingPipeline | null;
  anim: AnimationEngine;
  settings: AnimSettings;
  trackSettings: TrackingSettings;
  onFrame: (shown: Layer[]) => void;
}

export function physicsParams(s: AnimSettings): PhysicsParams {
  const prof = ANIM_PROFILES[s.profile];
  return {
    enabled: s.physics.enabled,
    intensity: s.physics.intensity * s.master,
    stiffness: s.physics.stiffness,
    damping: s.physics.damping,
    gravity: s.physics.gravity,
    inertia: s.physics.inertia,
    step: prof.physicsStep,
    maxSubsteps: prof.maxSubsteps,
    roles: prof.physicsRoles,
    bones: s.physics.bones,
    groups: s.physics.groups,
  };
}

/** Konfigurasi kedip dari pengaturan animasi (otomatis, kecepatan, interval) dan tracking (histeresis). */
export function blinkConfig(a: AnimSettings, t: TrackingSettings): BlinkConfig {
  const e = t.rig.eyes;
  return {
    auto: a.blink.enabled,
    tracking: e.trackingBlink && t.parts.eyes,
    speed: a.blink.speed,
    duration: a.blink.duration,
    intervalMin: a.blink.intervalMin,
    intervalMax: a.blink.intervalMax,
    close: e.blinkClose,
    open: e.blinkOpen,
  };
}

/** Pengaturan untuk Face Rig: sensitivitas/saklar sudah diterapkan di combineFace, jadi di sini netral. */
function faceConfigs(ts: TrackingSettings): { on: TrackingSettings; off: TrackingSettings } {
  const base: TrackingSettings = { ...ts, sensitivity: { global: 1, head: 1, eyes: 1, mouth: 1, body: 1 } };
  const parts = { head: true, neck: true, chest: true, abdomen: true, waist: true, eyes: true, pupils: true, brows: true };
  return { on: { ...base, parts: { ...parts, mouth: true } }, off: { ...base, parts: { ...parts, mouth: false } } };
}

export class AvatarRuntime {
  readonly anim: AnimationEngine;
  readonly physics = new PhysicsSim();
  private layers: readonly Layer[];
  private infos: readonly LayerInfo[];
  private rig: RigState;
  /** rig + ikatan wajah-ke-kepala untuk layer wajah yang belum terikat (hanya runtime) */
  private rigF: RigState;
  private faceIndex: FaceIndex;
  readonly blink: BlinkController;
  private pupil = new PupilMotion();
  private faceCfg: { on: TrackingSettings; off: TrackingSettings };
  private pipeline: TrackingPipeline | null;
  private settings: AnimSettings;
  private trackSettings: TrackingSettings;
  private onFrame: (shown: Layer[]) => void;
  private smoother = new TrackSmoother();
  private fillW = new FillWeights();
  private exprBlend = new ExpressionBlender();
  private mouthSel = new MouthSelector(0.08);
  private mouthFade = new MouthFader();
  readonly lipSync = new LipSyncProcessor();
  private mic: MicLevelSource | null = null;
  private micShape: MouthShape = 'tutup';
  /** keadaan mikrofon terakhir (untuk indikator level di UI) */
  micState = { active: false, level: 0, open: 0 };
  private exprLayers: Map<string, Expression>;
  private target: Normalized = { ...NEUTRAL };
  private resolved: { value: Expression; source: ExpressionSource; presetWeight: number } = { value: 'netral', source: 'none', presetWeight: 0 };
  private disposed = false;
  state: RuntimeState = { expression: 'netral', expressionSource: 'none', mouth: 'tutup', faceLive: false, bodyLive: false, physicsBones: 0 };
  private rateAt = 0;
  private rateAnim = 0;
  private ratePhys = 0;
  private rates: RuntimeStats = { animRate: 0, physicsRate: 0 };
  /** jumlah frame yang digambar (untuk uji/metrik) */
  frames = 0;
  /** dipanggil saat runtime perlu bangun (mis. input baru); diisi oleh pemilik scheduler */
  wake: () => void = () => {};

  constructor(d: RuntimeDeps) {
    this.layers = d.layers;
    this.infos = d.infos;
    this.rig = d.rig;
    this.rigF = withFaceHierarchy(d.rig, d.infos);
    this.faceIndex = buildFaceIndex(d.infos);
    this.pipeline = d.pipeline;
    this.anim = d.anim;
    this.settings = d.settings;
    this.trackSettings = d.trackSettings;
    this.onFrame = d.onFrame;
    this.exprLayers = expressionLayerIds(d.infos);
    this.blink = new BlinkController(blinkConfig(d.settings, d.trackSettings));
    this.faceCfg = faceConfigs(d.trackSettings);
    this.applySettings();
    this.physics.setRig(d.rig.bones);
    this.physics.setParams(physicsParams(d.settings));
  }

  /** Menyambungkan/melepas sumber mikrofon. Mikrofon tidak pernah dinyalakan di sini (hanya dibaca). */
  setMic(m: MicLevelSource | null): void {
    this.mic = m;
    if (!m) {
      this.lipSync.reset();
      this.micShape = 'tutup';
      this.micState = { active: false, level: 0, open: 0 };
    }
    this.wake();
  }
  setLipSync(s: LipSyncSettings): void {
    this.lipSync.setSettings(s);
    this.wake();
  }

  /** Memulai satu kedip sekarang (tombol Pratinjau kedip). */
  previewBlink(): void {
    this.blink.preview();
    this.wake();
  }

  private applySettings(): void {
    this.blink?.setConfig(blinkConfig(this.settings, this.trackSettings));
    this.anim.setSettings(this.settings);
    this.anim.idleCap = ANIM_PROFILES[this.settings.profile].idleCap;
  }

  setSettings(s: AnimSettings): void {
    this.settings = s;
    this.applySettings();
    this.physics.setParams(physicsParams(s));
    this.wake();
  }
  setTrackingSettings(t: TrackingSettings): void {
    this.trackSettings = t;
    this.faceCfg = faceConfigs(t);
    this.blink.setConfig(blinkConfig(this.settings, t));
    this.wake();
  }
  setPipeline(p: TrackingPipeline | null): void {
    this.pipeline = p;
    this.smoother.reset(NEUTRAL);
    this.wake();
  }
  setRig(rig: RigState, layers: readonly Layer[], infos: readonly LayerInfo[]): void {
    this.rig = rig;
    this.rigF = withFaceHierarchy(rig, infos);
    this.faceIndex = buildFaceIndex(infos);
    this.layers = layers;
    this.infos = infos;
    this.exprLayers = expressionLayerIds(infos);
    this.physics.setRig(rig.bones);
    this.wake();
  }

  /** Dipanggil saat tab kembali aktif: buang kecepatan physics agar tidak ada lonjakan. */
  resync(): void {
    this.physics.resync();
    this.rateAt = 0;
  }

  /** Mengembalikan semua gerakan runtime ke netral segera (tombol Reset). */
  resetAll(): void {
    this.anim.stopAll(true);
    this.physics.reset();
    this.smoother.reset(NEUTRAL);
    this.exprBlend = new ExpressionBlender();
    this.mouthSel = new MouthSelector(0.08);
    this.blink.reset();
    this.pupil.reset();
    this.pipeline?.reset();
    this.wake();
  }

  stats(): RuntimeStats {
    return this.rates;
  }

  /** Satu langkah per frame render. Mengembalikan true bila masih perlu frame berikutnya. */
  tick(dt: number, nowMs: number): boolean {
    if (this.disposed) return false;
    const S = this.settings;
    const p = this.pipeline;

    // 1) animasi (waktu nyata, tidak menunggu kamera)
    const anim = this.anim.update(dt);

    // 2) tracking terbaru (bila ada) lalu interpolasi ke kecepatan render
    let faceLive = false;
    let bodyLive = false;
    let trackExpr: Expression = 'netral';
    let trackMouth: MouthShape = 'tutup';
    let locked = false;
    let stamp = 0;
    if (p) {
      if (p.isActive || !p.isSettled()) p.tick(nowMs);
      const st = p.state(nowMs);
      faceLive = st.face === 'tracking';
      bodyLive = st.body === 'tracking';
      this.target = st.n;
      trackExpr = st.expression;
      trackMouth = st.mouth;
      locked = p.expression.locked;
      stamp = p.lastDetectionMs;
    } else this.target = { ...NEUTRAL };
    const tn = this.smoother.update(this.target, dt, stamp, S.interpolate);
    this.fillW.update(faceLive, bodyLive, dt);

    // 3) ekspresi (prioritas: kunci manual > tracking > preset) dan mulut
    this.resolved = resolveExpression({ manual: S.expression.manual, trackLocked: locked, trackValue: trackExpr, faceLive, preset: anim.expression });
    const targetMix = this.resolved.source === 'none' ? 0 : this.resolved.source === 'preset' ? this.resolved.presetWeight : 1;
    this.exprBlend.update(this.resolved.value, targetMix, dt, S.expression.transition);
    const shown: Expression = this.exprBlend.mix > 0.5 ? this.exprBlend.shown : 'netral';
    // mikrofon: hanya dibaca bila aktif dan mulut tidak dikunci manual; mulut manual dan ekspresi tetap menang
    const micOn = !!this.mic?.active && S.mouth.manual === 'auto';
    let micOpen = 0;
    if (this.mic?.active) {
      micOpen = this.lipSync.update(micOn ? this.mic.read() : 0, dt);
      if (!micOn) this.lipSync.reset();
    } else if (this.lipSync.isMoving()) micOpen = this.lipSync.update(0, dt); // menutup mulut dengan halus setelah dimatikan
    this.micState = { active: !!this.mic?.active, level: this.lipSync.level, open: micOpen };
    const micShapeNow = classifyMouth(micOpen, 0, this.micShape);
    this.micShape = micShapeNow;
    const cand = resolveMouth({ manual: S.mouth.manual, trackMouth, faceLive, preset: anim.mouth, expression: shown, mic: micShapeNow === 'tutup' ? null : micShapeNow });
    const mouth = this.mouthSel.update(cand, dt, S.mouth.manual !== 'auto');

    // 4) pose: tracking + animasi, digabung per kanal
    const profile = EXPRESSION_PROFILE[this.exprBlend.shown];
    const exprMix = this.exprBlend.mix * (this.resolved.source === 'manual' ? S.expression.intensity : 1) * S.master;
    // sumber tracking: kanal yang dilacak kamera tidak ditimpa profil; kanal khusus Rig (sudut mata/alis,
    // ukuran pupil, mata tersenyum) tetap mengikuti ekspresi walau ekspresi berasal dari tracking.
    const profileScale = this.resolved.source === 'tracking' ? 0 : exprMix;
    const animN = animationNormalized(anim, this.fillW, profile.v, profileScale, this.resolved.source === 'none' ? 0 : exprMix);
    const ts = this.trackSettings;
    const forceMouth = (!ts.parts.mouth && (!faceLive || S.mouth.manual !== 'auto')) || micOpen > 0;

    // 4a) kedip: dua mekanisme terpisah (otomatis + tracking) dikoordinasikan oleh BlinkController
    const gEyes = ts.sensitivity.global * ts.sensitivity.eyes;
    const trackOpen = (v: number) => clamp(1 - (1 - v) * gEyes, 0, 1);
    const open = this.blink.update(dt, { trackL: trackOpen(tn.eyeOpenL), trackR: trackOpen(tn.eyeOpenR), live: faceLive, gazeDown: tn.gazeY });

    // 4b) wajah: satu Normalized gabungan -> Face Rig (hierarki lokal kepala); pose bone: tracking + animasi
    const face = combineFace(tn, animN, ts.sensitivity, forceMouth ? { ...ts.parts, mouth: true } : ts.parts, open);
    if (micOpen > 0) face.mouthOpen = Math.max(face.mouthOpen, micOpen);
    // pupil: akselerasi/deselerasi halus + gerakan mikro; batas geometris mata tetap dijaga mapFace
    const gz = ts.rig.eyes;
    const pupilGoal = { x: face.gazeX, y: face.gazeY };
    const pm = this.pupil.update(pupilGoal.x, pupilGoal.y, dt, { response: gz.gazeResponse, micro: S.idle.enabled || faceLive ? gz.gazeMicro : 0 });
    face.gazeX = pm.x;
    face.gazeY = pm.y;
    const A = mapPose({ n: tn, expression: shown, mouth, rig: this.rig, layers: this.infos, settings: ts });
    const B = mapPose({ n: animN, expression: shown, mouth, rig: this.rig, layers: this.infos, settings: animationMapSettings(ts) });
    const merged = mergeRuntime({ ...A, layers: {}, mouth }, { ...B, layers: {}, mouth }, this.rig);
    const plan = mouthPlan(this.faceIndex.mouths, this.trackSettings.mouthMap, mouth);
    const mouthFade = this.mouthFade.update(plan.ids, plan.chosen, dt);
    merged.layers = mapFace({ n: face, expression: shown, mouth, mouthPlan: plan, mouthFade, index: this.faceIndex, settings: forceMouth || ts.parts.mouth ? this.faceCfg.on : this.faceCfg.off });
    for (const [id, e] of this.exprLayers) {
      const o = (merged.layers[id] ??= { dx: 0, dy: 0, sx: 1, sy: 1 });
      o.visible = e === shown;
    }

    // 5) physics (hanya menambah rotasi bone rambut/aksesori; tetap dibatasi limit bone)
    const phys = this.physics.step(dt, merged.pose, merged.offsets);
    for (const [id, v] of Object.entries(phys)) {
      const bone = this.rig.bones.find((b) => b.id === id);
      if (bone) merged.pose[id] = clampDelta(bone, (merged.pose[id] ?? 0) + v);
    }

    this.frames++;
    this.state = { expression: shown, expressionSource: this.resolved.source, mouth, faceLive, bodyLive, physicsBones: this.physics.boneCount };
    this.onFrame(applyRuntime(this.layers, this.rigF, merged as RuntimePose));
    this.measure(nowMs);

    return (
      this.anim.isActive() ||
      this.physics.isMoving() ||
      (p !== null && (p.isActive || !p.isSettled())) ||
      !this.smoother.converged(this.target) ||
      !this.fillW.settled(faceLive, bodyLive) ||
      !this.exprBlend.settled(this.resolved.value, targetMix) ||
      this.mouthSel.current !== cand ||
      !this.mouthFade.settled(plan.ids, plan.chosen) ||
      this.lipSync.isMoving() ||
      this.pupil.isMoving(pupilGoal.x, pupilGoal.y) ||
      !!this.mic?.active ||
      this.blink.isBusy()
    );
  }

  private measure(now: number): void {
    if (this.rateAt === 0) {
      this.rateAt = now;
      this.rateAnim = this.anim.updates;
      this.ratePhys = this.physics.steps;
      return;
    }
    const span = now - this.rateAt;
    if (span >= 1000) {
      this.rates = {
        animRate: Math.round(((this.anim.updates - this.rateAnim) * 1000) / span),
        physicsRate: Math.round(((this.physics.steps - this.ratePhys) * 1000) / span),
      };
      this.rateAt = now;
      this.rateAnim = this.anim.updates;
      this.ratePhys = this.physics.steps;
    }
  }

  dispose(): void {
    this.disposed = true;
    this.wake = () => {};
  }
}
