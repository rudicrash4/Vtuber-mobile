// AvatarRuntime: satu-satunya tempat avatar dihitung per frame render.
//   tracking (diinterpolasi) + animasi (idle/napas/kedip/preset) + ekspresi/mulut + physics -> Layer untuk digambar.
// Dipakai bersama oleh halaman Lacak dan Animasi sehingga tidak ada sistem avatar kedua.
// Semua keluaran sementara (runtime); layer/rig tersimpan tidak pernah diubah.

import type { Layer } from '../model';
import { clampDelta, type RigState } from '../rig';
import { applyRuntime, mapTracking, type LayerInfo, type RuntimePose } from '../tracking/mapper';
import type { TrackingPipeline } from '../tracking/pipeline';
import type { TrackingSettings } from '../tracking/settings';
import { NEUTRAL, type Expression, type MouthShape, type Normalized } from '../tracking/types';
import {
  EXPRESSION_PROFILE,
  ExpressionBlender,
  FillWeights,
  MouthSelector,
  TrackSmoother,
  animationMapSettings,
  animationNormalized,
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
  };
}

export class AvatarRuntime {
  readonly anim: AnimationEngine;
  readonly physics = new PhysicsSim();
  private layers: readonly Layer[];
  private infos: readonly LayerInfo[];
  private rig: RigState;
  private pipeline: TrackingPipeline | null;
  private settings: AnimSettings;
  private trackSettings: TrackingSettings;
  private onFrame: (shown: Layer[]) => void;
  private smoother = new TrackSmoother();
  private fillW = new FillWeights();
  private exprBlend = new ExpressionBlender();
  private mouthSel = new MouthSelector(0.08);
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
    this.pipeline = d.pipeline;
    this.anim = d.anim;
    this.settings = d.settings;
    this.trackSettings = d.trackSettings;
    this.onFrame = d.onFrame;
    this.exprLayers = expressionLayerIds(d.infos);
    this.applySettings();
    this.physics.setRig(d.rig.bones);
    this.physics.setParams(physicsParams(d.settings));
  }

  private applySettings(): void {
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
    this.wake();
  }
  setPipeline(p: TrackingPipeline | null): void {
    this.pipeline = p;
    this.smoother.reset(NEUTRAL);
    this.wake();
  }
  setRig(rig: RigState, layers: readonly Layer[], infos: readonly LayerInfo[]): void {
    this.rig = rig;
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
    const cand = resolveMouth({ manual: S.mouth.manual, trackMouth, faceLive, preset: anim.mouth, expression: shown });
    const mouth = this.mouthSel.update(cand, dt, S.mouth.manual !== 'auto');

    // 4) pose: tracking + animasi, digabung per kanal
    const profile = EXPRESSION_PROFILE[this.exprBlend.shown];
    const profileScale = this.resolved.source === 'tracking' ? 0 : this.exprBlend.mix * (this.resolved.source === 'manual' ? S.expression.intensity : 1) * S.master;
    const animN = animationNormalized(anim, this.fillW, profile.v, profileScale);
    const ts = this.trackSettings;
    const forceMouth = !ts.parts.mouth && (!faceLive || S.mouth.manual !== 'auto');
    const trackCfg = forceMouth ? { ...ts, parts: { ...ts.parts, mouth: true } } : ts;
    const A = mapTracking({ n: tn, expression: shown, mouth, rig: this.rig, layers: this.infos, settings: trackCfg });
    const B = mapTracking({ n: animN, expression: shown, mouth, rig: this.rig, layers: this.infos, settings: animationMapSettings(ts) });
    const merged = mergeRuntime(A, B, this.rig);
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
    this.onFrame(applyRuntime(this.layers, this.rig, merged as RuntimePose));
    this.measure(nowMs);

    return (
      this.anim.isActive() ||
      this.physics.isMoving() ||
      (p !== null && (p.isActive || !p.isSettled())) ||
      !this.smoother.converged(this.target) ||
      !this.fillW.settled(faceLive, bodyLive) ||
      !this.exprBlend.settled(this.resolved.value, targetMix) ||
      this.mouthSel.current !== cand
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
