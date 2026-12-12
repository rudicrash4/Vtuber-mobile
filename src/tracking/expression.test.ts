import { describe, expect, it } from 'vitest';
import { ExpressionTracker, classifyMouth, expressionScores } from './expression';

const HAPPY = { mouthSmileLeft: 0.8, mouthSmileRight: 0.8, cheekSquintLeft: 0.5, cheekSquintRight: 0.5 };
const ANGRY = { browDownLeft: 0.9, browDownRight: 0.9, noseSneerLeft: 0.5, noseSneerRight: 0.5 };
const SURPRISED = { browInnerUp: 0.9, browOuterUpLeft: 0.8, browOuterUpRight: 0.8, jawOpen: 0.6, eyeWideLeft: 0.7, eyeWideRight: 0.7 };
const SAD = { mouthFrownLeft: 0.7, mouthFrownRight: 0.7, browInnerUp: 0.5 };

function feed(t: ExpressionTracker, bs: Record<string, number> | null, from: number, ms: number) {
  for (let x = from; x <= from + ms; x += 33) t.update(bs, x);
  return from + ms;
}

describe('classifyMouth', () => {
  it('lima bentuk dari bukaan dan senyum', () => {
    expect(classifyMouth(0, 0)).toBe('tutup');
    expect(classifyMouth(0.2, 0)).toBe('kecil');
    expect(classifyMouth(0.45, 0)).toBe('sedang');
    expect(classifyMouth(0.8, 0)).toBe('lebar');
    expect(classifyMouth(0.05, 0.8)).toBe('senyum');
    expect(classifyMouth(0.8, 0.8)).toBe('lebar'); // mulut terbuka lebar menang atas senyum
  });

  it('histeresis: di sekitar ambang tidak berkedip', () => {
    expect(classifyMouth(0.31, 0, 'sedang')).toBe('sedang');
    expect(classifyMouth(0.31, 0, 'kecil')).toBe('kecil');
  });
});

describe('expressionScores', () => {
  it('tiap ekspresi punya skor tertinggi pada polanya', () => {
    const s = (b: Record<string, number>) => expressionScores(b);
    expect(s(HAPPY).senang).toBeGreaterThan(0.8);
    expect(s(ANGRY).marah).toBeGreaterThan(0.8);
    expect(s(SURPRISED).terkejut).toBeGreaterThan(0.7);
    expect(s(SAD).sedih).toBeGreaterThan(0.6);
    expect(s({}).senang).toBe(0);
    expect(s(HAPPY).marah).toBe(0);
  });
});

describe('ExpressionTracker', () => {
  it('netral tanpa wajah dan tanpa isyarat', () => {
    const t = new ExpressionTracker();
    feed(t, {}, 0, 2000);
    expect(t.value).toBe('netral');
  });

  it('berganti ke senang setelah bertahan lebih dari holdMs, tidak seketika', () => {
    const t = new ExpressionTracker();
    t.update(HAPPY, 0);
    t.update(HAPPY, 33);
    expect(t.value).toBe('netral'); // skor EMA belum cukup / belum bertahan
    feed(t, HAPPY, 66, 1500);
    expect(t.value).toBe('senang');
  });

  it('kilatan singkat tidak mengganti ekspresi (debounce)', () => {
    const t = new ExpressionTracker();
    let x = feed(t, {}, 0, 500);
    x = feed(t, ANGRY, x, 120);
    x = feed(t, {}, x, 1000);
    expect(t.value).toBe('netral');
  });

  it('kembali ke netral perlahan setelah isyarat hilang', () => {
    const t = new ExpressionTracker();
    let x = feed(t, ANGRY, 0, 1500);
    expect(t.value).toBe('marah');
    x = feed(t, {}, x, 100);
    expect(t.value).toBe('marah');
    feed(t, {}, x, 2000);
    expect(t.value).toBe('netral');
  });

  it('kunci manual mengalahkan deteksi otomatis, termasuk saat wajah hilang', () => {
    const t = new ExpressionTracker();
    t.setMode('merona');
    expect(t.locked).toBe(true);
    let x = feed(t, ANGRY, 0, 2000);
    expect(t.value).toBe('merona');
    x = feed(t, null, x, 2000);
    expect(t.value).toBe('merona');
    t.setMode('auto');
    expect(t.locked).toBe(false);
    feed(t, ANGRY, x, 2000);
    expect(t.value).toBe('marah');
  });

  it('merona tidak pernah muncul otomatis', () => {
    const t = new ExpressionTracker();
    feed(t, { ...HAPPY, ...SURPRISED, ...ANGRY }, 0, 3000);
    expect(t.value).not.toBe('merona');
  });

  it('ambang lebih tinggi membuat ekspresi lebih sulit', () => {
    const t = new ExpressionTracker({ enter: 0.95, exit: 0.8, holdMs: 350, alpha: 0.35 });
    feed(t, { mouthSmileLeft: 0.6, mouthSmileRight: 0.6 }, 0, 2000);
    expect(t.value).toBe('netral');
  });
});
