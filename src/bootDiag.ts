// Akses ke diagnostik startup yang dipasang oleh skrip inline di index.html (window.__vts).
// Bila skrip itu tidak ada (mis. tes), dipakai pengganti sederhana agar kode startup tetap berjalan.
import { describeError } from './core/boot';

export interface BootDiag {
  add(level: string, msg: string): void;
  stage(name: string): void;
  ready(): void;
  fail(stage: string, err: unknown, message?: string, target?: HTMLElement): void;
  stageName(): string;
}

interface Inline {
  add(level: string, msg: string): void;
  stage(name: string): void;
  ready(): void;
  fail(stage: string, err: unknown, message?: string, target?: HTMLElement): void;
  stageName: string;
}

export function diag(): BootDiag {
  const g = (window as unknown as { __vts?: Inline }).__vts;
  if (g) {
    return {
      add: (l, m) => g.add(l, m),
      stage: (n) => g.stage(n),
      ready: () => g.ready(),
      fail: (s, e, m, t) => g.fail(s, e, m, t),
      stageName: () => g.stageName,
    };
  }
  let name = 'Memuat JavaScript…';
  return {
    add: () => {},
    stage: (n) => {
      name = n;
    },
    ready: () => {},
    fail: (s, e, m) => {
      const root = document.getElementById('app');
      if (root) root.textContent = `Aplikasi tidak dapat dimulai (${s}): ${m ?? ''} ${describeError(e)}`;
    },
    stageName: () => name,
  };
}
