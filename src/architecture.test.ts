// Aturan ketergantungan antarlapisan (lihat docs/ARCHITECTURE.md). Gagal bila ada impor terlarang.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const SRC = resolve(fileURLToPath(new URL('.', import.meta.url)));

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (p.endsWith('.ts')) out.push(p);
  }
  return out;
}

const files = walk(SRC).filter((f) => !f.endsWith('.test.ts'));
const rel = (f: string) => relative(SRC, f).split('\\').join('/');

type Layer = 'core' | 'platform-ports' | 'platform-web' | 'storage' | 'ui';
function layerOf(path: string): Layer {
  if (path.startsWith('core/')) return 'core';
  if (path === 'platform/ports.ts') return 'platform-ports';
  if (path.startsWith('platform/web/')) return 'platform-web';
  if (path.startsWith('storage/')) return 'storage';
  return 'ui';
}

/** Lapisan yang boleh diimpor oleh tiap lapisan. */
const ALLOWED: Record<Layer, Layer[]> = {
  core: ['core', 'platform-ports'],
  'platform-ports': [],
  'platform-web': ['core', 'platform-ports', 'platform-web'],
  storage: ['core', 'platform-ports', 'storage'],
  ui: ['core', 'platform-ports', 'platform-web', 'storage', 'ui'],
};

function importsOf(file: string): string[] {
  const src = readFileSync(file, 'utf8');
  const out: string[] = [];
  for (const m of src.matchAll(/(?:from|import)\s*\(?\s*['"](\.{1,2}\/[^'"]+)['"]/g)) {
    const target = resolve(dirname(file), m[1]);
    for (const c of [target + '.ts', join(target, 'index.ts')]) {
      try {
        statSync(c);
        out.push(rel(c));
        break;
      } catch {
        /* bukan berkas .ts (mis. css) */
      }
    }
  }
  return out;
}

function stripCommentsAndStrings(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1')
    .replace(/'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|`(?:\\.|[^`\\])*`/g, '""');
}

describe('arsitektur: aturan ketergantungan', () => {
  it('ada berkas di setiap lapisan (tes tidak kosong)', () => {
    const counts = new Map<Layer, number>();
    for (const f of files) counts.set(layerOf(rel(f)), (counts.get(layerOf(rel(f))) ?? 0) + 1);
    for (const l of ['core', 'platform-ports', 'platform-web', 'storage', 'ui'] as Layer[]) expect((counts.get(l) ?? 0) > 0).toBe(true);
  });

  it('tidak ada impor lintas lapisan yang terlarang', () => {
    const bad: string[] = [];
    for (const f of files) {
      const from = layerOf(rel(f));
      for (const to of importsOf(f)) {
        const target = layerOf(to);
        if (!ALLOWED[from].includes(target)) bad.push(`${rel(f)} (${from}) -> ${to} (${target})`);
      }
    }
    expect(bad).toEqual([]);
  });

  it('core tidak mengakses DOM atau API browser secara langsung', () => {
    const forbidden = /\b(document|window|navigator|localStorage|sessionStorage|indexedDB|requestAnimationFrame|cancelAnimationFrame|HTMLElement|HTMLVideoElement|HTMLCanvasElement|MediaStream|MediaDevices|createImageBitmap|OffscreenCanvas|fetch|caches)\b/;
    const bad: string[] = [];
    for (const f of files.filter((x) => rel(x).startsWith('core/'))) {
      const code = stripCommentsAndStrings(readFileSync(f, 'utf8'));
      const m = code.match(forbidden);
      if (m) bad.push(`${rel(f)}: ${m[0]}`);
    }
    expect(bad).toEqual([]);
  });

  it('kontrak platform (ports.ts) tidak mengimpor apa pun dan tidak memakai DOM', () => {
    const f = files.find((x) => rel(x) === 'platform/ports.ts')!;
    expect(importsOf(f)).toEqual([]);
    const code = stripCommentsAndStrings(readFileSync(f, 'utf8'));
    expect(/\b(document|window|navigator|HTMLElement)\b/.test(code)).toBe(false);
  });

  it('platform/web tidak bergantung pada workspace atau halaman tertentu', () => {
    const bad: string[] = [];
    for (const f of files.filter((x) => rel(x).startsWith('platform/web/'))) {
      for (const to of importsOf(f)) if (layerOf(to) === 'ui') bad.push(`${rel(f)} -> ${to}`);
    }
    expect(bad).toEqual([]);
  });

  it('storage tidak bergantung pada komponen UI', () => {
    const bad: string[] = [];
    for (const f of files.filter((x) => rel(x).startsWith('storage/'))) {
      for (const to of importsOf(f)) if (layerOf(to) === 'ui' || layerOf(to) === 'platform-web') bad.push(`${rel(f)} -> ${to}`);
    }
    expect(bad).toEqual([]);
  });
});
