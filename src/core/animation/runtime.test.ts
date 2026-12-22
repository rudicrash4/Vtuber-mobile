import { describe, expect, it } from 'vitest';
import type { Layer } from '../model';
import { DEG, makeBone, type Bone, type RigState } from '../rig';
import { frame } from '../tracking/fixtures';
import type { LayerInfo } from '../tracking/mapper';
import { TrackingPipeline } from '../tracking/pipeline';
import { defaultSettings as trk } from '../tracking/settings';
import { AnimationEngine } from './engine';
import { AvatarRuntime } from './runtime';
import { FakeSchedEnv, FrameScheduler } from './scheduler';
import { defaultSettings, type AnimSettings } from './settings';

const bones: Bone[] = [
  makeBone({ id: 'waist', name: 'Pinggang', role: 'waist', x: 0, y: 400, length: 50, rotation: -Math.PI / 2, limitOn: true, limitMin: -10 * DEG, limitMax: 10 * DEG }),
  makeBone({ id: 'chest', name: 'Dada', role: 'chest', parentId: 'waist', x: 50, y: 0, length: 80, rotation: 0, limitOn: true, limitMin: -15 * DEG, limitMax: 15 * DEG }),
  makeBone({ id: 'neck', name: 'Leher', role: 'neck', parentId: 'chest', x: 80, y: 0, length: 30, rotation: 0, limitOn: true, limitMin: -20 * DEG, limitMax: 20 * DEG }),
  makeBone({ id: 'head', name: 'Kepala', role: 'head', parentId: 'neck', x: 30, y: 0, length: 100, rotation: 0, limitOn: true, limitMin: -30 * DEG, limitMax: 30 * DEG }),
  makeBone({ id: 'hair', name: 'Rambut', role: 'hair', parentId: 'head', x: 90, y: 0, length: 120, rotation: Math.PI, limitOn: true, limitMin: -35 * DEG, limitMax: 35 * DEG }),
];
const rig: RigState = {
  bones,
  bindings: [
    { layerId: 'L-chest', boneId: 'chest' }, { layerId: 'L-head', boneId: 'head' }, { layerId: 'L-eyeL', boneId: 'head' },
    { layerId: 'L-eyeR', boneId: 'head' }, { layerId: 'L-m1', boneId: 'head' }, { layerId: 'L-m2', boneId: 'head' }, { layerId: 'L-hair', boneId: 'hair' },
  ],
};
const L = (id: string, x: number, y: number): Layer => ({ id, partId: 'p', x, y, rotation: 0, scaleX: 1, scaleY: 1, pivotX: 10, pivotY: 10, opacity: 1, visible: true, locked: false, groupId: null });
const mkLayers = (): Layer[] => [L('L-chest', 0, 250), L('L-head', 0, 100), L('L-eyeL', -30, 90), L('L-eyeR', 30, 90), L('L-m1', 0, 130), L('L-m2', 0, 130), L('L-hair', 0, 20)];
const info = (id: string, category: string, name: string, x: number, y: number): LayerInfo => ({ id, category, name, x, y, w: 40, h: 20 });
const infos: LayerInfo[] = [
  info('L-chest', 'chest', 'dada', 0, 250), info('L-head', 'head', 'kepala', 0, 100), info('L-eyeL', 'eyes', 'mata kiri', -30, 90), info('L-eyeR', 'eyes', 'mata kanan', 30, 90),
  info('L-m1', 'mouth', 'mulut tutup', 0, 130), info('L-m2', 'mouth', 'mulut lebar', 0, 130), info('L-hair', 'hair_front', 'rambut', 0, 20),
];

function setup(over: (s: AnimSettings) => void = () => {}, withTracking = false) {
  const s = defaultSettings(); over(s);
  const env = new FakeSchedEnv();
  const original = mkLayers();
  const snapshot = JSON.stringify({ original, rig });
  let shown: Layer[] = original;
  const pipeline = withTracking ? new TrackingPipeline({ ...trk(), smoothing: 0.3 }) : null;
  const eng = new AnimationEngine();
  const rt = new AvatarRuntime({ layers: original, infos, rig, pipeline, anim: eng, settings: s, trackSettings: trk(), onFrame: (l) => (shown = l) });
  return {
    s, env, rt, eng, pipeline, original, snapshot, get shown() { return shown; },
    layer: (id: string) => shown.find((l) => l.id === id)!,
    step(ms: number, hz = 60, feed?: (t: number) => void) { const dt = 1000 / hz; let keep = true; for (let t = 0; t < ms; t += dt) { env.t += dt; feed?.(env.t); keep = rt.tick(dt / 1000, env.t); } return keep; },
  };
}
const quiet = (s: AnimSettings) => { s.idle.enabled = false; s.breathing.enabled = false; s.blink.enabled = false; s.physics.enabled = false; };

describe('AvatarRuntime tanpa kamera', () => {
  it('napas dan idle menggerakkan avatar sungguhan; layer dan rig asli tidak berubah', () => {
    const t = setup();
    t.step(3000);
    expect(t.layer('L-chest').y).not.toBe(250);
    expect(JSON.stringify({ original: t.original, rig })).toBe(t.snapshot);
    expect(t.rt.stats().animRate).toBeGreaterThan(50);
  });
  it('preset Senang menggerakkan kepala dan mengubah mulut/ekspresi pada avatar yang sama', () => {
    const t = setup(quiet);
    t.step(100); const y0 = t.layer('L-head').rotation;
    t.eng.play('senang', { duration: 3 }); t.rt.wake();
    let moved = false; let maxRot = 0;
    for (let i = 0; i < 90; i++) { t.step(10); maxRot = Math.max(maxRot, Math.abs(t.layer('L-head').rotation - y0)); if (t.layer('L-head').rotation !== y0) moved = true; }
    expect(moved).toBe(true); expect(maxRot).toBeLessThan(30 * DEG);
    expect(t.rt.state.expression).toBe('senang');
    expect(t.rt.state.expressionSource).toBe('preset');
  });
  it('kembali netral dan tidur setelah preset selesai (tidak ada loop yang tersisa)', () => {
    const t = setup(quiet);
    t.eng.play('terkejut', { duration: 1.5 });
    const keep = t.step(6000);
    expect(keep).toBe(false);
    expect(t.layer('L-head').rotation).toBeCloseTo(0, 3);
    expect(t.rt.state.expression).toBe('netral');
  });
  it('tidur saat semua dimatikan dan tidak ada tracking; bangun lagi lewat setSettings', () => {
    const t = setup(quiet);
    expect(t.step(500)).toBe(false);
    const woke: number[] = []; t.rt.wake = () => woke.push(1);
    t.rt.setSettings({ ...t.s, idle: { enabled: true, intensity: 0.6 } });
    expect(woke.length).toBe(1);
    expect(t.step(200)).toBe(true);
  });
  it('batas rotasi bone dihormati walau intensitas ekstrem', () => {
    const t = setup((s) => { s.master = 1.5; s.idle.intensity = 1; s.physics.intensity = 1.5; s.physics.inertia = 2; });
    t.eng.play('terkejut', { intensity: 1.5, loop: true }); t.eng.play('senang', { intensity: 1.5, loop: true }); t.eng.play('sedih', { intensity: 1.5, loop: true });
    let chest = 0; let hairD = 0;
    for (let i = 0; i < 600; i++) { t.step(10); chest = Math.max(chest, Math.abs(t.layer('L-chest').rotation)); hairD = Math.max(hairD, Math.abs(t.layer('L-hair').rotation)); }
    expect(chest).toBeLessThanOrEqual((10 + 15) * DEG + 1e-6); // pinggang + dada
    expect(hairD).toBeLessThanOrEqual((10 + 15 + 20 + 30 + 35) * DEG + 1e-6);
  });
});

describe('Ekspresi dan mulut manual', () => {
  it('kunci ekspresi manual mengalahkan preset yang berjalan dan tetap bertahan setelahnya', () => {
    const t = setup((s) => { quiet(s); s.expression.manual = 'marah'; });
    t.eng.play('senang', { duration: 2, loop: true }); t.step(1500);
    expect(t.rt.state.expression).toBe('marah'); expect(t.rt.state.expressionSource).toBe('manual');
    t.eng.stopAll(true); t.step(1500);
    expect(t.rt.state.expression).toBe('marah');
    t.rt.setSettings({ ...t.s, expression: { ...t.s.expression, manual: 'auto' } });
    t.step(1500);
    expect(t.rt.state.expression).toBe('netral');
  });
  it('transisi ekspresi bertahap (bukan lompatan)', () => {
    const t = setup((s) => { quiet(s); s.expression.transition = 0.5; });
    t.step(100);
    t.rt.setSettings({ ...t.s, expression: { ...t.s.expression, manual: 'sedih' } });
    const seen: string[] = [];
    for (let i = 0; i < 60; i++) { t.step(10); seen.push(t.rt.state.expression); }
    expect(seen[0]).toBe('netral'); expect(seen[seen.length - 1]).toBe('sedih');
  });
  it('pilihan mulut manual menampilkan sprite yang dipilih dan menyembunyikan yang lain', () => {
    const t = setup((s) => { quiet(s); s.mouth.manual = 'lebar'; });
    t.step(300);
    expect(t.layer('L-m2').visible).toBe(true); expect(t.layer('L-m1').visible).toBe(false);
    t.rt.setSettings({ ...t.s, mouth: { manual: 'tutup' } }); t.step(300);
    expect(t.layer('L-m1').visible).toBe(true); expect(t.layer('L-m2').visible).toBe(false);
  });
  it('mulut otomatis mengikuti preset Terkejut (sedang -> sprite terdekat)', () => {
    const t = setup(quiet);
    t.eng.play('terkejut', { duration: 2 }); t.step(500);
    expect(t.rt.state.mouth).toBe('sedang');
  });
});

describe('Physics terintegrasi dengan bone rambut', () => {
  const hairLag = (physicsOn: boolean) => {
    const t = setup((s) => { quiet(s); s.physics.enabled = physicsOn; s.physics.inertia = 1.5; });
    t.step(200); const base = t.layer('L-hair').rotation; let maxDiff = 0;
    t.eng.play('senang', { duration: 3, intensity: 1.5 });
    for (let i = 0; i < 150; i++) { t.step(10); maxDiff = Math.max(maxDiff, Math.abs(t.layer('L-hair').rotation - t.layer('L-head').rotation)); }
    return { maxDiff, base };
  };
  it('rambut tertinggal dari kepala saat physics aktif; kaku saat dimatikan', () => {
    expect(hairLag(true).maxDiff).toBeGreaterThan(0.005);
    expect(hairLag(false).maxDiff).toBeLessThan(1e-6);
  });
  it('tanpa bone rambut tidak error dan tidak menghitung physics', () => {
    const noHair: RigState = { bones: bones.filter((b) => b.id !== 'hair'), bindings: rig.bindings.filter((b) => b.boneId !== 'hair') };
    const rt = new AvatarRuntime({ layers: mkLayers(), infos, rig: noHair, pipeline: null, anim: new AnimationEngine(), settings: defaultSettings(), trackSettings: trk(), onFrame: () => {} });
    for (let i = 0; i < 120; i++) rt.tick(1 / 60, i * 16.7);
    expect(rt.state.physicsBones).toBe(0);
  });
});

describe('Integrasi tracking ~11 FPS dengan render 60 Hz', () => {
  const face = (x: number) => frame({ face: { cx: 0.5, rollImg: x * 0.5, noseT: x * 0.4 }, pose: { rollImg: x * 0.2 } });
  function trackedRun(interpolate: boolean) {
    const t = setup((s) => { quiet(s); s.interpolate = interpolate; }, true);
    t.pipeline!.setActive(true);
    const series: number[] = []; let nextDetect = 0; const infer: number[] = [];
    const feed = (now: number) => {
      if (now >= nextDetect) { nextDetect = now + 1000 / 11; infer.push(now); t.pipeline!.update(face(Math.sin(now / 1000 * 2 * Math.PI * 0.6)), now); }
    };
    for (let i = 0; i < 360; i++) { t.step(1000 / 60, 60, feed); series.push(t.layer('L-head').rotation); }
    return { series, infer, t };
  }
  const maxStep = (a: number[]) => Math.max(...a.slice(30).map((v, i) => Math.abs(v - a[i + 29])));
  it('interpolasi membuat gerak avatar lebih mulus daripada menahan nilai 11 Hz; avatar tidak membeku di antara deteksi', () => {
    const on = trackedRun(true); const off = trackedRun(false);
    expect(on.infer.length).toBeGreaterThan(55); expect(on.infer.length).toBeLessThan(70); // ~11 deteksi/detik nyata
    expect(maxStep(on.series)).toBeLessThan(maxStep(off.series) * 0.7);
    // di antara dua deteksi, hampir setiap frame render menghasilkan posisi baru
    const changed = on.series.slice(60).filter((v, i) => v !== on.series[59 + i]).length;
    expect(changed / (on.series.length - 60)).toBeGreaterThan(0.9);
    for (const v of on.series) expect(Number.isFinite(v)).toBe(true);
  });
  it('tidak ada lonjakan saat data tracking belum diperbarui (deteksi terhenti 600 ms)', () => {
    const t = setup((s) => { quiet(s); }, true); t.pipeline!.setActive(true);
    let now = 0; for (let i = 0; i < 90; i++) { now += 1000 / 60; if (i % 5 === 0) t.pipeline!.update(face(0.8), now); t.env.t = now; t.rt.tick(1 / 60, now); }
    const before = t.layer('L-head').rotation; let prev = before; let maxJump = 0;
    for (let i = 0; i < 36; i++) { now += 1000 / 60; t.env.t = now; t.rt.tick(1 / 60, now); const v = t.layer('L-head').rotation; maxJump = Math.max(maxJump, Math.abs(v - prev)); prev = v; }
    expect(maxJump).toBeLessThan(3 * DEG);
  });
  it('napas tetap menggerakkan dada saat tracking berjalan; idle (fill) mengalah pada kanal yang dilacak', () => {
    const t = setup((s) => { s.blink.enabled = false; s.physics.enabled = false; s.idle.intensity = 1; s.breathing.intensity = 1; }, true);
    t.pipeline!.setActive(true);
    let now = 0; const chest: number[] = []; const headRoll: number[] = [];
    for (let i = 0; i < 480; i++) { now += 1000 / 60; if (i % 5 === 0) t.pipeline!.update(face(0), now); t.env.t = now; t.rt.tick(1 / 60, now); if (i > 120) { chest.push(t.layer('L-chest').y); headRoll.push(t.layer('L-head').rotation); } }
    expect(Math.max(...chest) - Math.min(...chest)).toBeGreaterThan(0.5); // napas
    const range = Math.max(...headRoll) - Math.min(...headRoll);
    expect(range).toBeLessThan(1 * DEG); // hanya miring ringan dari napas pada dada (induk); idle tidak menggoyang kepala yang dilacak
    expect(t.rt.state.faceLive).toBe(true);
  });
  it('tracking berhenti: animasi tetap berjalan dan pose tracking kembali netral dengan halus', () => {
    const t = setup((s) => { quiet(s); s.idle.enabled = true; s.idle.intensity = 1; }, true);
    t.pipeline!.setActive(true);
    let now = 0; for (let i = 0; i < 120; i++) { now += 1000 / 60; if (i % 5 === 0) t.pipeline!.update(face(1), now); t.env.t = now; t.rt.tick(1 / 60, now); }
    const tracked = t.layer('L-head').rotation; expect(Math.abs(tracked)).toBeGreaterThan(1 * DEG);
    t.pipeline!.setActive(false);
    t.eng.play('sedih', { loop: true });
    let prev = tracked; let maxJump = 0; let keep = true;
    for (let i = 0; i < 600; i++) { now += 1000 / 60; t.env.t = now; keep = t.rt.tick(1 / 60, now); const v = t.layer('L-head').rotation; maxJump = Math.max(maxJump, Math.abs(v - prev)); prev = v; }
    expect(maxJump).toBeLessThan(2 * DEG);
    expect(keep).toBe(true); // preset loop masih aktif tanpa kamera
    expect(t.rt.state.faceLive).toBe(false);
    expect(t.rt.state.expression).toBe('sedih');
  });
  it('kunci ekspresi manual di halaman Lacak (pipeline) dihormati meski preset memutar ekspresi lain', () => {
    const t = setup(quiet, true);
    t.pipeline!.settings = { ...t.pipeline!.settings, expression: { ...t.pipeline!.settings.expression, mode: 'marah' as never } };
    t.pipeline!.setSettings(t.pipeline!.settings);
    t.eng.play('senang', { loop: true });
    t.step(1500);
    expect(t.rt.state.expressionSource).toBe('tracking');
    expect(t.rt.state.expression).toBe('marah');
  });
});

describe('Scheduler + runtime: tab tersembunyi dan cleanup', () => {
  it('tab tersembunyi 5 menit lalu aktif: tidak ada lonjakan posisi; physics tidak meledak', () => {
    const t = setup((s) => { s.physics.inertia = 1.5; });
    const sched = new FrameScheduler(t.env, (dt, now) => t.rt.tick(dt, now), 60, () => t.rt.resync());
    t.rt.wake = () => sched.wake();
    t.eng.play('senang', { loop: true }); sched.wake();
    for (let i = 0; i < 120; i++) t.env.frame();
    const before = t.layer('L-hair').rotation; const headBefore = t.layer('L-head').rotation;
    t.env.setHidden(true); expect(t.env.pending).toBe(0);
    t.env.t += 300000; t.env.setHidden(false);
    for (let i = 0; i < 3; i++) t.env.frame();
    expect(Math.abs(t.layer('L-hair').rotation - before)).toBeLessThan(25 * DEG);
    expect(Math.abs(t.layer('L-head').rotation - headBefore)).toBeLessThan(10 * DEG);
    sched.dispose();
  });
  it('dispose: tidak ada callback rAF atau listener yang tersisa', () => {
    const t = setup();
    const sched = new FrameScheduler(t.env, (dt, now) => t.rt.tick(dt, now), 30);
    t.rt.wake = () => sched.wake(); sched.wake(); t.env.frame(); t.env.frame();
    t.rt.dispose(); sched.dispose();
    expect(t.env.pending).toBe(0); expect(t.env.listeners).toBe(0);
    t.rt.wake(); expect(t.env.pending).toBe(0);
  });
  it('profil Performa mengurangi beban: langkah physics lebih sedikit daripada Kualitas', () => {
    const steps = (profile: 'performance' | 'quality') => { const t = setup((s) => { quiet(s); s.physics.enabled = true; s.profile = profile; }); t.eng.play('senang', { loop: true }); t.step(3000, 60); return t.rt.physics.steps; };
    expect(steps('performance')).toBeLessThan(steps('quality') * 0.7);
  });
});

describe('AvatarRuntime: lip sync mikrofon', () => {
  const mic = (level = 0) => ({ active: true, level, read() { return this.level; } });
  const visible = (t: ReturnType<typeof setup>, id: string) => t.layer(id).visible && t.layer(id).opacity > 0.5;

  it('tanpa mikrofon: tidak ada perubahan perilaku (mulut tertutup)', () => {
    const t = setup(quiet);
    t.step(500);
    expect(t.rt.state.mouth).toBe('tutup');
    expect(t.rt.micState.active).toBe(false);
    expect(visible(t, 'L-m1')).toBe(true);
  });
  it('suara keras membuka mulut (sprite lebar), hening menutup lagi dengan halus', () => {
    const t = setup(quiet);
    const m = mic(0.3);
    t.rt.setMic(m);
    t.step(800);
    expect(t.rt.state.mouth).toBe('lebar');
    expect(visible(t, 'L-m2')).toBe(true);
    expect(visible(t, 'L-m1')).toBe(false);
    m.level = 0;
    t.step(100);
    expect(t.rt.micState.open).toBeGreaterThan(0); // belum langsung tertutup
    t.step(1500);
    expect(t.rt.state.mouth).toBe('tutup');
    expect(visible(t, 'L-m1')).toBe(true);
  });
  it('derau kecil tidak menggerakkan mulut', () => {
    const t = setup(quiet);
    t.rt.setMic(mic(0.0012));
    t.step(1000);
    expect(t.rt.state.mouth).toBe('tutup');
    expect(t.rt.micState.open).toBe(0);
  });
  it('mulut manual menang atas mikrofon (mikrofon tidak dibaca)', () => {
    const t = setup((s) => { quiet(s); s.mouth.manual = 'tutup'; });
    t.rt.setMic(mic(0.5));
    t.step(800);
    expect(t.rt.state.mouth).toBe('tutup');
    expect(t.rt.micState.open).toBe(0);
  });
  it('mikrofon dilepas: mulut menutup halus dan runtime boleh tidur', () => {
    const t = setup(quiet);
    t.rt.setMic(mic(0.3));
    t.step(600);
    t.rt.setMic(null);
    expect(t.rt.micState.active).toBe(false);
    t.step(1000);
    expect(t.rt.state.mouth).toBe('tutup');
    expect(t.step(500)).toBe(false);
  });
  it('mikrofon tidak mengubah layer/rig asli', () => {
    const t = setup(quiet);
    t.rt.setMic(mic(0.3));
    t.step(600);
    expect(JSON.stringify({ original: t.original, rig })).toBe(t.snapshot);
  });
});
