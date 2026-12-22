import { describe, expect, it } from 'vitest';
import { DEG, makeBone, type Bone, type Pose } from '../rig';
import { PhysicsSim, eligibleBones, isBoneEnabled, type PhysicsParams } from './physics';

const head: Bone = makeBone({ id: 'head', name: 'Kepala', role: 'head', x: 0, y: -100, length: 80, rotation: -Math.PI / 2 });
const hair = (id: string, parent: string, extra: Partial<Bone> = {}): Bone => makeBone({ id, name: id, role: 'hair', parentId: parent, x: 40, y: 0, length: 100, rotation: Math.PI, ...extra });
const body: Bone[] = [makeBone({ id: 'waist', name: 'Pinggang', role: 'waist', x: 0, y: 0, length: 60, rotation: -Math.PI / 2 }), { ...head, parentId: 'waist', x: 60, y: 0, rotation: 0 }];
const rig = (extra: Bone[]) => [...body, ...extra];
const P = (o: Partial<PhysicsParams> = {}): PhysicsParams => ({ enabled: true, intensity: 1, stiffness: 0.5, damping: 0.45, gravity: 0, inertia: 1, step: 1 / 60, maxSubsteps: 4, roles: ['hair', 'accessory', 'custom'], bones: {}, ...o });

/** Menggerakkan kepala: geser mendadak sejauh dx lalu diam; kembalikan deret theta bone `id`. */
function impulse(bones: Bone[], params: PhysicsParams, id: string, dx = 40, seconds = 4, dt = 1 / 60) {
  const sim = new PhysicsSim();
  sim.setRig(bones); sim.setParams(params);
  const series: number[] = [];
  for (let i = 0; i < 20; i++) sim.step(dt, {}, {});
  for (let t = 0; t < seconds; t += dt) {
    const off = t < 0.1 ? { head: { dx: dx * (t / 0.1), dy: 0 } } : { head: { dx, dy: 0 } };
    series.push(sim.step(dt, {}, off)[id] ?? 0);
  }
  return { series, sim };
}
const crossings = (s: number[]) => { let c = 0; for (let i = 1; i < s.length; i++) if (s[i - 1] < 0 !== s[i] < 0 && Math.abs(s[i]) > 1e-4) c++; return c; };
const peak = (s: number[]) => Math.max(...s.map(Math.abs));

describe('Physics: pemilihan bone', () => {
  it('hanya rambut/aksesori/kustom yang memenuhi syarat; badan utama tidak pernah', () => {
    const b = rig([hair('h1', 'head'), makeBone({ id: 'acc', name: 'acc', role: 'accessory', parentId: 'head' }), makeBone({ id: 'c', name: 'c', role: 'custom', parentId: 'head' })]);
    expect(eligibleBones(b).map((x) => x.id).sort()).toEqual(['acc', 'c', 'h1']);
    expect(isBoneEnabled(b[1], P({ bones: { head: true } }))).toBe(false); // head tidak boleh walau dipaksa
    expect(isBoneEnabled(hair('h', 'head'), P())).toBe(true);
    expect(isBoneEnabled(hair('h', 'head'), P({ bones: { h: false } }))).toBe(false);
    expect(isBoneEnabled(makeBone({ id: 'c', name: 'c', role: 'custom' }), P())).toBe(false); // kustom default mati
    expect(isBoneEnabled(makeBone({ id: 'c', name: 'c', role: 'custom' }), P({ bones: { c: true } }))).toBe(true);
    expect(isBoneEnabled(hair('h', 'head'), P({ roles: ['accessory'] }))).toBe(false); // profil ringan
  });
  it('tanpa bone rambut/aksesori: tidak error dan tidak aktif', () => {
    const sim = new PhysicsSim(); sim.setRig(body); sim.setParams(P());
    expect(sim.step(1 / 60, {}, { head: { dx: 50, dy: 0 } })).toEqual({});
    expect(sim.isMoving()).toBe(false);
    expect(sim.boneCount).toBe(0);
  });
});

describe('Physics: respons pegas', () => {
  const bones = rig([hair('h1', 'head')]);
  it('menggeser induk membuat rambut tertinggal lalu berosilasi dan berhenti (damping)', () => {
    const { series } = impulse(bones, P(), 'h1');
    expect(peak(series)).toBeGreaterThan(0.02);
    expect(crossings(series)).toBeGreaterThanOrEqual(1);
    const tail = series.slice(-30);
    expect(peak(tail)).toBeLessThan(peak(series) * 0.1);
  });
  it('stiffness lebih tinggi = osilasi lebih cepat', () => {
    const lo = crossings(impulse(bones, P({ stiffness: 0.1, damping: 0.05 }), 'h1').series);
    const hi = crossings(impulse(bones, P({ stiffness: 0.9, damping: 0.05 }), 'h1').series);
    expect(hi).toBeGreaterThan(lo);
  });
  it('damping lebih tinggi = peluruhan lebih cepat', () => {
    const energyTail = (damping: number) => { const s = impulse(bones, P({ stiffness: 0.5, damping }), 'h1', 40, 2).series; return peak(s.slice(Math.floor(s.length * 0.6))); };
    expect(energyTail(0.9)).toBeLessThan(energyTail(0.05));
  });
  it('inersia 0 = tidak bereaksi pada gerak induk; intensitas 0 = keluaran nol', () => {
    expect(peak(impulse(bones, P({ inertia: 0 }), 'h1').series)).toBeLessThan(1e-6);
    expect(peak(impulse(bones, P({ intensity: 0 }), 'h1').series)).toBeLessThan(1e-6);
  });
  it('intensitas menskalakan keluaran', () => {
    const full = peak(impulse(bones, P({ intensity: 1 }), 'h1').series);
    const half = peak(impulse(bones, P({ intensity: 0.5 }), 'h1').series);
    expect(half).toBeCloseTo(full / 2, 1);
  });
  it('gravitasi menarik bone yang beristirahat horizontal ke bawah tetapi tetap dalam batas', () => {
    const horiz = rig([hair('h1', 'head', { rotation: Math.PI / 2, limitOn: true, limitMin: -30 * DEG, limitMax: 30 * DEG })]);
    const sim = new PhysicsSim(); sim.setRig(horiz); sim.setParams(P({ gravity: 1, inertia: 0 }));
    let last = 0;
    for (let i = 0; i < 300; i++) last = sim.step(1 / 60, {}, {})['h1'] ?? 0;
    expect(Math.abs(last)).toBeGreaterThan(0.001);
    expect(Math.abs(last)).toBeLessThanOrEqual(30 * DEG + 1e-9);
  });
  it('rantai rambut: anak bereaksi (tertinggal) terhadap induk physics', () => {
    const chain = rig([hair('h1', 'head'), hair('h2', 'h1', { x: 100 })]);
    const { series: s2 } = impulse(chain, P(), 'h2');
    expect(peak(s2)).toBeGreaterThan(0.01);
  });
});

describe('Physics: batas, stabilitas, dan rest pose', () => {
  it('menghormati batas rotasi bone (total pose + physics)', () => {
    const limited = rig([hair('h1', 'head', { limitOn: true, limitMin: -5 * DEG, limitMax: 5 * DEG })]);
    const { series } = impulse(limited, P({ stiffness: 0, damping: 0, inertia: 2 }), 'h1', 300, 3);
    expect(peak(series)).toBeLessThanOrEqual(5 * DEG + 1e-9);
    const sim = new PhysicsSim(); sim.setRig(limited); sim.setParams(P());
    const pose: Pose = { h1: 4 * DEG }; // pose lain sudah memakai sebagian rentang
    let m = 0;
    for (let i = 0; i < 300; i++) m = Math.max(m, Math.abs((sim.step(1 / 60, pose, { head: { dx: Math.sin(i / 5) * 80, dy: 0 } })['h1'] ?? 0) + 4 * DEG));
    expect(m).toBeLessThanOrEqual(5 * DEG + 1e-9);
  });
  it('stabil: input acak/ekstrem dan dt tidak beraturan tidak menghasilkan NaN atau ledakan', () => {
    const chain = rig([hair('h1', 'head'), hair('h2', 'h1', { x: 100 }), makeBone({ id: 'a', name: 'a', role: 'accessory', parentId: 'head', length: 30 })]);
    for (const params of [P({ stiffness: 0, damping: 0, inertia: 2, gravity: 1 }), P({ stiffness: 1, damping: 1 }), P({ step: 1 / 30, maxSubsteps: 2 })]) {
      const sim = new PhysicsSim(); sim.setRig(chain); sim.setParams(params);
      let seed = 7; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
      for (let i = 0; i < 3000; i++) {
        const dt = [1 / 60, 1 / 30, 0.2, 5, 0, NaN][Math.floor(rnd() * 6)];
        const out = sim.step(dt as number, { head: (rnd() - 0.5) * 2 }, { head: { dx: (rnd() - 0.5) * 5000, dy: (rnd() - 0.5) * 5000 } });
        for (const v of Object.values(out)) { expect(Number.isFinite(v)).toBe(true); expect(Math.abs(v)).toBeLessThanOrEqual(45 * DEG + 1e-9); }
      }
    }
  });
  it('tab kembali aktif (dt sangat besar) tidak menyebabkan ledakan; resync membuang kecepatan', () => {
    const bones = rig([hair('h1', 'head')]);
    const sim = new PhysicsSim(); sim.setRig(bones); sim.setParams(P());
    for (let i = 0; i < 30; i++) sim.step(1 / 60, {}, { head: { dx: 10, dy: 0 } });
    const out = sim.step(30, {}, { head: { dx: 500, dy: 0 } });
    expect(Math.abs(out['h1'] ?? 0)).toBeLessThan(0.7);
    sim.resync();
    expect(sim.isMoving()).toBe(true); // theta masih ada, tapi kecepatan nol
    const r = sim.step(1 / 60, {}, { head: { dx: 500, dy: 0 } });
    expect(Math.abs(r['h1'] ?? 0)).toBeLessThan(0.7);
  });
  it('batas substep: beban per frame dibatasi walau dt besar', () => {
    const sim = new PhysicsSim(); sim.setRig(rig([hair('h1', 'head')])); sim.setParams(P({ maxSubsteps: 3 }));
    sim.step(1 / 60, {}, {}); const s0 = sim.steps;
    sim.step(0.1, {}, {});
    expect(sim.steps - s0).toBeLessThanOrEqual(3);
  });
  it('hasil sama pada 30 dan 60 FPS render (langkah tetap): perbedaan kecil', () => {
    const bones = rig([hair('h1', 'head')]);
    const a = impulse(bones, P(), 'h1', 40, 2, 1 / 60).series;
    const b = impulse(bones, P(), 'h1', 40, 2, 1 / 30).series;
    expect(Math.abs(peak(a) - peak(b))).toBeLessThan(peak(a) * 0.5 + 0.01);
  });
  it('tidak mengubah input dan bone; hasil nol ketika dimatikan setelah ramp', () => {
    const bones = rig([hair('h1', 'head')]);
    const snap = JSON.stringify(bones);
    const sim = new PhysicsSim(); sim.setRig(bones); sim.setParams(P());
    for (let i = 0; i < 60; i++) sim.step(1 / 60, {}, { head: { dx: i, dy: 0 } });
    sim.setParams(P({ enabled: false }));
    let out: Pose = {};
    for (let i = 0; i < 40; i++) out = sim.step(1 / 60, {}, {});
    expect(out).toEqual({});
    expect(sim.isMoving()).toBe(false);
    expect(JSON.stringify(bones)).toBe(snap);
  });
  it('setRig/setParams mempertahankan keadaan bone yang tetap ada', () => {
    const bones = rig([hair('h1', 'head')]);
    const sim = new PhysicsSim(); sim.setRig(bones); sim.setParams(P());
    for (let i = 0; i < 30; i++) sim.step(1 / 60, {}, { head: { dx: i * 3, dy: 0 } });
    expect(sim.isMoving()).toBe(true);
    sim.setParams(P({ stiffness: 0.9 }));
    expect(sim.isMoving()).toBe(true);
  });
});

describe('Hair Rig: kelompok dan stabilitas', () => {
  const front = hair('rambut-depan', 'head');
  const back = hair('kuncir-belakang', 'head');
  const side = hair('samping-kiri', 'head');
  const other = hair('helai', 'head');
  const named = (b: Bone, name: string): Bone => ({ ...b, name });
  it('kelompok ditentukan dari nama bone rambut; non-rambut selalu "lain"', async () => {
    const { hairGroupOf } = await import('./physics');
    expect(hairGroupOf(named(front, 'Poni depan'))).toBe('depan');
    expect(hairGroupOf(named(side, 'Rambut samping kiri'))).toBe('samping');
    expect(hairGroupOf(named(back, 'Ekor kuda'))).toBe('belakang');
    expect(hairGroupOf(named(other, 'helai 3'))).toBe('lain');
    expect(hairGroupOf({ name: 'depan', role: 'accessory' })).toBe('lain');
  });
  it('kekuatan kelompok menskalakan hanya kelompoknya; 0 mematikan gerak kelompok itu', () => {
    const bones = rig([named(front, 'rambut depan'), named(back, 'rambut belakang')]);
    const run = (groups: Record<string, number>) => {
      const sim = new PhysicsSim();
      sim.setRig(bones);
      sim.setParams(P({ groups: { depan: 1, samping: 1, belakang: 1, lain: 1, ...groups } }));
      let a = 0, b = 0;
      for (let i = 0; i < 20; i++) sim.step(1 / 60, {}, {});
      for (let t = 0; t < 1; t += 1 / 60) {
        const o = sim.step(1 / 60, {}, { head: { dx: t < 0.1 ? 40 * (t / 0.1) : 40, dy: 0 } });
        a = Math.max(a, Math.abs(o['rambut-depan'] ?? 0));
        b = Math.max(b, Math.abs(o['kuncir-belakang'] ?? o['rambut-belakang'] ?? 0));
      }
      return { a, b };
    };
    const base = run({});
    const half = run({ depan: 0.5 });
    const off = run({ belakang: 0 });
    expect(base.a).toBeGreaterThan(0.01);
    expect(half.a).toBeCloseTo(base.a * 0.5, 3);
    expect(half.b).toBeCloseTo(base.b, 6);
    expect(off.b).toBe(0);
    expect(off.a).toBeCloseTo(base.a, 6);
  });
  it('karakter diam: tidak ada gerak sama sekali (tepat 0), dan simulasi boleh tidur', () => {
    const sim = new PhysicsSim();
    sim.setRig(rig([hair('h1', 'head')]));
    sim.setParams(P({ gravity: 0 }));
    let mx = 0;
    for (let i = 0; i < 600; i++) mx = Math.max(mx, Math.abs(sim.step(1 / 60, {}, {}).h1 ?? 0));
    expect(mx).toBe(0);
    expect(sim.isMoving()).toBe(false);
  });
  it('derau pengukuran kecil (±0,5 px, rotasi 0,002 rad) hanya menghasilkan gerak di bawah 0,4 derajat', () => {
    for (const hz of [30, 60]) {
      const sim = new PhysicsSim();
      sim.setRig(rig([hair('h1', 'head')]));
      sim.setParams(P({ gravity: 0 }));
      let s = 99;
      const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296) - 0.5;
      let mx = 0;
      for (let i = 0; i < hz * 6; i++) {
        const v = sim.step(1 / hz, { head: rnd() * 0.004 }, { head: { dx: rnd(), dy: rnd() } }).h1 ?? 0;
        if (i > hz) mx = Math.max(mx, Math.abs(v));
      }
      expect(mx).toBeLessThan(0.4 * DEG);
    }
  });
  it('tanpa bone rambut dengan grup diatur: tidak error', () => {
    const sim = new PhysicsSim();
    sim.setRig(body);
    sim.setParams(P({ groups: { depan: 2, samping: 0, belakang: 1, lain: 1 } }));
    expect(sim.step(1 / 60, {}, {})).toEqual({});
  });
});
