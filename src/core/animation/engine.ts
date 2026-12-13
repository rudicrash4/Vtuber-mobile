// Animation Engine: murni, tanpa DOM dan tanpa jam sendiri (waktu = delta time dari scheduler).
// Mendukung play/stop/pause/resume, intensitas, durasi, loop, fade in/out, serta animasi ambient
// (idle, napas, kedip otomatis). Keluarannya adalah kontribusi per kanal (add/fill), BUKAN pose bone;
// penggabungan dengan tracking dilakukan oleh blend.ts.

import { BUILTIN_IDS, IDLE_CLIP, breathingClip, builtinClip, waveValue } from './clips';
import { defaultSettings, type AnimSettings } from './settings';
import { clamp, smoothstep, type AnimFrame, type AnimValues, type Clip, type InstanceState, type InstanceStatus } from './types';

/** delta time dibatasi: setelah tab kembali aktif atau frame tertahan tidak terjadi lonjakan. */
export const MAX_DT = 0.1;

interface Instance {
  clip: Clip;
  t: number;
  loop: boolean;
  intensity: number;
  duration: number;
  /** waktu (t) saat stop diminta; null = belum */
  stopT: number | null;
}

export interface PlayOptions {
  intensity?: number;
  duration?: number;
  loop?: boolean;
}

const addTo = (target: AnimValues, ch: keyof AnimValues, v: number) => {
  target[ch] = (target[ch] ?? 0) + v;
};

function weightOf(i: Instance): number {
  const wIn = i.clip.fadeIn > 0 ? smoothstep(i.t / i.clip.fadeIn) : 1;
  let wOut = 1;
  if (i.stopT !== null) wOut = i.clip.fadeOut > 0 ? smoothstep(1 - (i.t - i.stopT) / i.clip.fadeOut) : 0;
  else if (!i.loop) wOut = i.clip.fadeOut > 0 ? smoothstep((i.duration - i.t) / i.clip.fadeOut) : 1;
  return Math.min(wIn, wOut);
}

function finished(i: Instance): boolean {
  if (i.stopT !== null) return i.clip.fadeOut <= 0 || i.t - i.stopT >= i.clip.fadeOut;
  return !i.loop && i.t >= i.duration;
}

function stateOf(i: Instance): InstanceState {
  if (i.stopT !== null || (!i.loop && i.t >= i.duration - i.clip.fadeOut)) return 'out';
  return i.t < i.clip.fadeIn ? 'in' : 'play';
}

export class AnimationEngine {
  settings: AnimSettings = defaultSettings();
  custom: Clip[] = [];
  /** batas intensitas idle dari profil performa */
  idleCap = 1;
  private inst = new Map<string, Instance>();
  private paused = false;
  private idleT = 0;
  private idleW = 0;
  private breathPhase = 0;
  private breathW = 0;
  private blinkAt: number;
  private blinkT: number | null = null;
  private blinkDouble = false;
  private clock = 0;
  private last: AnimFrame = { add: {}, fill: {}, expression: null, mouth: null };
  /** jumlah update yang benar-benar dijalankan (metrik) */
  updates = 0;

  constructor(private readonly random: () => number = Math.random) {
    this.blinkAt = this.nextBlinkDelay();
  }

  setSettings(s: AnimSettings): void {
    this.settings = s;
    if (this.blinkAt > this.clock + s.blink.intervalMax) this.blinkAt = this.clock + this.nextBlinkDelay();
  }
  setCustom(clips: readonly Clip[]): void {
    this.custom = [...clips];
  }

  private nextBlinkDelay(): number {
    const b = this.settings.blink;
    return b.intervalMin + this.random() * Math.max(b.intervalMax - b.intervalMin, 0);
  }

  clipById(id: string): Clip | undefined {
    return builtinClip(id, this.settings.breathing.period) ?? this.custom.find((c) => c.id === id);
  }

  /** Memutar preset sekali-putar/loop (idle & napas diatur lewat pengaturan, bukan play). */
  play(id: string, o: PlayOptions = {}): boolean {
    if (id === 'idle' || id === 'napas') return false;
    const clip = this.clipById(id);
    if (!clip) return false;
    const prefs = this.settings.clips[id];
    const duration = clamp(o.duration ?? prefs?.duration ?? clip.duration, 0.3, 120);
    this.inst.set(id, {
      clip,
      t: 0,
      loop: o.loop ?? prefs?.loop ?? clip.loop,
      intensity: clamp(o.intensity ?? prefs?.intensity ?? clip.intensity, 0, 1.5),
      duration,
      stopT: null,
    });
    return true;
  }

  /** stop dengan fade-out (atau langsung). Tanpa id: semua preset. */
  stop(id?: string, immediate = false): void {
    const ids = id ? [id] : [...this.inst.keys()];
    for (const k of ids) {
      const i = this.inst.get(k);
      if (!i) continue;
      if (immediate || i.clip.fadeOut <= 0) this.inst.delete(k);
      else if (i.stopT === null) i.stopT = i.t;
    }
  }
  stopAll(immediate = false): void {
    this.stop(undefined, immediate);
  }
  pause(): void {
    this.paused = true;
  }
  resume(): void {
    this.paused = false;
  }
  get isPaused(): boolean {
    return this.paused;
  }
  isPlaying(id: string): boolean {
    return this.inst.has(id);
  }
  setInstanceIntensity(id: string, v: number): void {
    const i = this.inst.get(id);
    if (i) i.intensity = clamp(v, 0, 1.5);
  }

  status(): InstanceStatus[] {
    return [...this.inst.entries()].map(([id, i]) => ({ id, state: stateOf(i), weight: weightOf(i), t: i.t, loop: i.loop }));
  }

  /** True bila masih ada gerakan yang bisa berubah (scheduler boleh tidur bila false). */
  isActive(): boolean {
    if (this.paused) return false;
    const S = this.settings;
    return this.inst.size > 0 || S.idle.enabled || this.idleW > 0.001 || S.breathing.enabled || this.breathW > 0.001 || S.blink.enabled || this.blinkT !== null;
  }

  update(dtRaw: number): AnimFrame {
    if (this.paused) return this.last;
    const dt = clamp(Number.isFinite(dtRaw) ? dtRaw : 0, 0, MAX_DT);
    this.updates++;
    this.clock += dt;
    const S = this.settings;
    const master = S.master;
    const add: AnimValues = {};
    const fill: AnimValues = {};
    let expression: AnimFrame['expression'] = null;
    let mouth: AnimFrame['mouth'] = null;
    let bestMouthW = 0;

    // ---- idle ----
    this.idleW = approach(this.idleW, S.idle.enabled ? 1 : 0, dt / 1);
    if (this.idleW > 0) {
      this.idleT += dt;
      const k = this.idleW * Math.min(S.idle.intensity, this.idleCap) * master;
      for (const w of IDLE_CLIP.waves) addTo(w.mode === 'fill' ? fill : add, w.channel, w.amp * waveValue(w, this.idleT, IDLE_CLIP.duration) * k);
    }

    // ---- napas (fase terakumulasi: mengubah periode tidak membuat lompatan) ----
    this.breathW = approach(this.breathW, S.breathing.enabled ? 1 : 0, dt / 1);
    if (this.breathW > 0) {
      const period = S.breathing.period;
      this.breathPhase += dt / period;
      const clip = breathingClip(period);
      const k = this.breathW * S.breathing.intensity * master;
      for (const w of clip.waves) addTo(w.mode === 'fill' ? fill : add, w.channel, w.amp * waveValue(w, this.breathPhase * period, period) * k);
    }

    // ---- kedip otomatis (mengisi kanal mata hanya saat wajah tidak dilacak; diputuskan di blend) ----
    if (this.blinkT === null && S.blink.enabled && this.clock >= this.blinkAt) {
      this.blinkT = 0;
      this.blinkDouble = this.random() < 0.12;
    }
    if (this.blinkT !== null) {
      this.blinkT += dt;
      const d = S.blink.duration;
      const half = d / 2;
      const closed = this.blinkT < half ? smoothstep(this.blinkT / half) : smoothstep(1 - (this.blinkT - half) / half);
      addTo(fill, 'eyeOpen', -closed);
      if (this.blinkT >= d) {
        this.blinkT = null;
        this.blinkAt = this.clock + (this.blinkDouble ? 0.22 : this.nextBlinkDelay());
        this.blinkDouble = false;
      }
    }

    // ---- preset sekali-putar / loop ----
    let bestExpW = 0;
    for (const [id, i] of [...this.inst.entries()]) {
      i.t += dt;
      if (finished(i)) {
        this.inst.delete(id);
        continue;
      }
      const w = weightOf(i);
      const k = w * i.intensity * master;
      for (const wv of i.clip.waves) {
        const tt = wv.shape === 'bump' ? (i.loop ? i.t % i.duration : i.t) : i.t;
        addTo(wv.mode === 'fill' ? fill : add, wv.channel, wv.amp * waveValue(wv, tt, i.duration) * k);
      }
      if (i.clip.expression && w * i.intensity > bestExpW) {
        bestExpW = w * i.intensity;
        expression = { value: i.clip.expression, weight: clamp(bestExpW, 0, 1) };
      }
      if (i.clip.mouth && w > bestMouthW && w >= 0.4) {
        bestMouthW = w;
        mouth = i.clip.mouth;
      }
    }
    this.last = { add, fill, expression, mouth };
    return this.last;
  }
}

function approach(v: number, target: number, step: number): number {
  return v < target ? Math.min(v + step, target) : Math.max(v - step, target);
}

export { BUILTIN_IDS };
