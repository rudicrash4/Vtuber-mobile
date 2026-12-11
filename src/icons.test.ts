import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ICONS, parseShape } from './icons';

describe('ikon SVG', () => {
  it('setiap bentuk pada setiap ikon valid', () => {
    for (const [name, shapes] of Object.entries(ICONS)) {
      expect(shapes.length, name).toBeGreaterThan(0);
      for (const s of shapes) expect(parseShape(s), `${name}: ${s}`).not.toBeNull();
    }
  });

  it('mengurai lingkaran, persegi, dan path', () => {
    expect(parseShape('o 12 12 3')).toEqual({ tag: 'circle', attrs: { cx: '12', cy: '12', r: '3' } });
    expect(parseShape('r 1 2 3 4 5')?.attrs.rx).toBe('5');
    expect(parseShape('M1 2l3 4')?.tag).toBe('path');
  });

  it('menolak format rusak', () => {
    expect(parseShape('o 1 2')).toBeNull();
    expect(parseShape('r a b c d')).toBeNull();
    expect(parseShape('xyz')).toBeNull();
  });
});

// Antarmuka tidak boleh memakai emoji atau karakter Unicode dekoratif sebagai ikon.
const BANNED = /[←-⇿⌀-⏿─-╿■-➿⬀-⯿️\u{1F000}-\u{1FAFF}]/u;

function sources(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...sources(p));
    else if (p.endsWith('.ts') && !p.endsWith('.test.ts')) out.push(p);
  }
  return out;
}

describe('tanpa emoji di antarmuka', () => {
  it('tidak ada emoji/simbol dekoratif pada kode sumber dan index.html', () => {
    const files = [...sources(join(__dirname)), join(__dirname, '..', 'index.html')];
    const offenders: string[] = [];
    for (const f of files) {
      readFileSync(f, 'utf8')
        .split('\n')
        .forEach((line, i) => {
          if (BANNED.test(line)) offenders.push(`${f}:${i + 1}: ${line.trim().slice(0, 80)}`);
        });
    }
    expect(offenders).toEqual([]);
  });
});
