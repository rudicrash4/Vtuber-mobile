// Ikon SVG inline (tanpa CDN, tanpa font ikon, tanpa emoji). Semua ikon memakai grid 24x24,
// garis 2px, ujung membulat, dan currentColor sehingga warnanya mengikuti tema.
//
// Format bentuk (string kecil agar ringkas dan mudah diuji):
//   "o cx cy r"            lingkaran
//   "r x y w h [rx]"       persegi panjang
//   selain itu             atribut `d` untuk <path>

export const ICONS = {
  home: ['M3 11l9-8 9 8', 'M5 10v10h14V10', 'M10 20v-6h4v6'],
  folder: ['M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z'],
  image: ['r 3 4 18 16 2', 'o 9 10 1.5', 'M21 16l-5-5-9 9'],
  layers: ['M12 3l9 5-9 5-9-5z', 'M3 13l9 5 9-5'],
  settings: [
    'o 12 12 3',
    'M12 3v3', 'M12 18v3', 'M3 12h3', 'M18 12h3',
    'M5.6 5.6l2.1 2.1', 'M16.3 16.3l2.1 2.1', 'M5.6 18.4l2.1-2.1', 'M16.3 7.7l2.1-2.1',
  ],
  sliders: ['M4 7h10', 'M18 7h2', 'o 16 7 2', 'M4 17h2', 'M10 17h10', 'o 8 17 2'],
  'arrow-left': ['M19 12H5', 'M12 19l-7-7 7-7'],
  'arrow-up': ['M12 19V5', 'M5 12l7-7 7 7'],
  'arrow-down': ['M12 5v14', 'M19 12l-7 7-7-7'],
  undo: ['M9 14L4 9l5-5', 'M4 9h10a6 6 0 0 1 0 12h-3'],
  redo: ['M15 14l5-5-5-5', 'M20 9H10a6 6 0 0 0 0 12h3'],
  fit: ['M4 9V4h5', 'M20 9V4h-5', 'M4 15v5h5', 'M20 15v5h-5'],
  check: ['M5 12l5 5 9-10'],
  'check-square': ['r 3 3 18 18 2', 'M8 12l3 3 5-6'],
  alert: ['o 12 12 9', 'M12 7v6', 'M12 16.5v.5'],
  info: ['o 12 12 9', 'M12 11v5', 'M12 7.5v.5'],
  clock: ['o 12 12 9', 'M12 7v5l3 2'],
  sync: ['M3 12a9 9 0 0 1 15-6.7L21 8', 'M21 3v5h-5', 'M21 12a9 9 0 0 1-15 6.7L3 16', 'M3 21v-5h5'],
  rotate: ['M21 12a9 9 0 1 1-3-6.7', 'M21 4v5h-5'],
  search: ['o 11 11 6', 'M20 20l-4-4'],
  x: ['M6 6l12 12', 'M18 6L6 18'],
  more: ['o 5 12 1.2', 'o 12 12 1.2', 'o 19 12 1.2'],
  eye: ['M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z', 'o 12 12 3'],
  'eye-off': [
    'M3 3l18 18',
    'M10.6 5.1A10 10 0 0 1 12 5c6 0 10 7 10 7a17 17 0 0 1-3.2 4.1',
    'M6.6 6.6A17 17 0 0 0 2 12s4 7 10 7a9.7 9.7 0 0 0 4.4-1',
  ],
  lock: ['r 5 11 14 10 2', 'M8 11V7a4 4 0 0 1 8 0v4'],
  unlock: ['r 5 11 14 10 2', 'M8 11V7a4 4 0 0 1 7.5-2'],
  'chevron-up': ['M6 15l6-6 6 6'],
  'chevron-down': ['M6 9l6 6 6-6'],
  trash: ['M4 7h16', 'M9 7V4h6v3', 'M6 7l1 13h10l1-13', 'M10 11v5', 'M14 11v5'],
  plus: ['M12 5v14', 'M5 12h14'],
  cursor: ['M5 3l14 7-6 2-2 6z'],
  'box-plus': ['r 4 4 12 12 1', 'M18 14v6', 'M15 17h6'],
  'split-v': ['r 3 4 18 16 2', 'M12 4v16'],
  'split-h': ['r 3 4 18 16 2', 'M3 12h18'],
  merge: ['M4 6l5 6-5 6', 'M20 6l-5 6 5 6'],
  crop: ['M6 2v14a2 2 0 0 0 2 2h14', 'M18 22V8a2 2 0 0 0-2-2H2'],
  wand: ['M5 19L16 8', 'M14 6l4 4', 'M18 3v3', 'M16.5 4.5h3', 'M6 4v2', 'M5 5h2'],
  scissors: ['o 6 6 3', 'o 6 18 3', 'M8.5 8l11 11', 'M8.5 16L19.5 5'],
  list: ['M8 6h13', 'M8 12h13', 'M8 18h13', 'o 4 6 1', 'o 4 12 1', 'o 4 18 1'],
  filter: ['M3 5h18l-7 8v6l-4 2v-8z'],
  sort: ['M7 4v16', 'M3 16l4 4 4-4', 'M17 20V4', 'M13 8l4-4 4 4'],
  group: ['r 3 3 18 18 2', 'r 7 7 4 4 .5', 'r 13 13 4 4 .5'],
  ungroup: ['r 3 3 8 8 1', 'r 13 13 8 8 1'],
  'align-left': ['M4 3v18', 'r 8 6 12 4 1', 'r 8 14 8 4 1'],
  'align-hcenter': ['M12 3v18', 'r 5 6 14 4 1', 'r 7 14 10 4 1'],
  'align-right': ['M20 3v18', 'r 4 6 12 4 1', 'r 8 14 8 4 1'],
  'align-top': ['M3 4h18', 'r 6 8 4 12 1', 'r 14 8 4 8 1'],
  'align-vcenter': ['M3 12h18', 'r 6 5 4 14 1', 'r 14 7 4 10 1'],
  'align-bottom': ['M3 20h18', 'r 6 4 4 12 1', 'r 14 8 4 8 1'],
  bone: ['o 5.5 18.5 2.5', 'o 18.5 5.5 2.5', 'M7.3 16.7L16.7 7.3'],
  tree: ['r 9 3 6 5 1', 'r 3 16 6 5 1', 'r 15 16 6 5 1', 'M12 8v4', 'M6 16v-4h12v4'],
  play: ['M7 4l13 8-13 8z'],
  pause: ['r 6 4 4 16 1', 'r 14 4 4 16 1'],
  pivot: ['o 12 12 4', 'M12 2v5', 'M12 17v5', 'M2 12h5', 'M17 12h5'],
  move: ['M12 2v20', 'M2 12h20', 'M9 5l3-3 3 3', 'M9 19l3 3 3-3', 'M5 9l-3 3 3 3', 'M19 9l3 3-3 3'],
  flip: ['M12 3v18', 'M8 7L3 12l5 5V7z', 'M16 7l5 5-5 5V7z'],
  link: [
    'M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1',
    'M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1',
  ],
  'panel-left': ['r 3 4 18 16 2', 'M9 4v16'],
  'panel-right': ['r 3 4 18 16 2', 'M15 4v16'],
  grip: ['o 9 6 1.2', 'o 15 6 1.2', 'o 9 12 1.2', 'o 15 12 1.2', 'o 9 18 1.2', 'o 15 18 1.2'],
  pencil: ['M4 20h4L19 9l-4-4L4 16z', 'M14 6l4 4'],
  camera: ['M4 8a2 2 0 0 1 2-2h2l1.5-2h5L16 6h2a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z', 'o 12 13 3.5'],
  'camera-off': ['M9.5 4h5L16 6h2a2 2 0 0 1 2 2v8', 'M20 20H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h.5', 'M3 3l18 18'],
  stop: ['r 6 6 12 12 2'],
  face: ['o 12 12 9', 'M9 10v1', 'M15 10v1', 'M8.5 15a5 5 0 0 0 7 0'],
  download: ['M12 4v11', 'M7 11l5 5 5-5', 'M5 20h14'],
  shield: ['M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z', 'M9 12l2 2 4-4'],
  activity: ['M3 12h4l3-8 4 16 3-8h4'],
  'chevron-right': ['M9 5l7 7-7 7'],
  target: ['o 12 12 9', 'o 12 12 4', 'M12 1v3', 'M12 20v3', 'M1 12h3', 'M20 12h3'],
  user: ['o 12 8 4', 'M4 21a8 8 0 0 1 16 0'],
  mic: ['r 9 3 6 11 3', 'M5 11a7 7 0 0 0 14 0', 'M12 18v3', 'M9 21h6'],
  copy: ['r 9 9 12 12 2', 'M5 15V5a2 2 0 0 1 2-2h8'],
} as const satisfies Record<string, readonly string[]>;

export type IconName = keyof typeof ICONS;

export interface Shape {
  tag: 'path' | 'circle' | 'rect';
  attrs: Record<string, string>;
}

/** Mengurai satu bentuk ikon. Mengembalikan null bila formatnya tidak valid. */
export function parseShape(spec: string): Shape | null {
  const parts = spec.trim().split(/\s+/);
  const kind = parts[0];
  if (kind === 'o' || kind === 'r') {
    const nums = parts.slice(1).map(Number);
    if (nums.some((n) => !Number.isFinite(n))) return null;
    if (kind === 'o') {
      if (nums.length !== 3) return null;
      return { tag: 'circle', attrs: { cx: String(nums[0]), cy: String(nums[1]), r: String(nums[2]) } };
    }
    if (nums.length !== 4 && nums.length !== 5) return null;
    const attrs: Record<string, string> = {
      x: String(nums[0]), y: String(nums[1]), width: String(nums[2]), height: String(nums[3]),
    };
    if (nums.length === 5) attrs.rx = String(nums[4]);
    return { tag: 'rect', attrs };
  }
  if (!/^[Mm]/.test(spec) || !/^[MmLlHhVvCcSsQqTtAaZz0-9eE.,\s-]+$/.test(spec)) return null;
  return { tag: 'path', attrs: { d: spec } };
}

const NS = 'http://www.w3.org/2000/svg';

/**
 * Membuat elemen <svg> inline. Dekoratif (aria-hidden) kecuali `label` diberikan.
 * Tombol sebaiknya memberi aria-label pada <button> dan membiarkan ikonnya dekoratif.
 */
export function icon(name: IconName, opts: { size?: number; label?: string } = {}): SVGSVGElement {
  const size = opts.size ?? 24;
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('focusable', 'false');
  svg.setAttribute('class', 'icon');
  if (opts.label) {
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', opts.label);
  } else {
    svg.setAttribute('aria-hidden', 'true');
  }
  for (const spec of ICONS[name]) {
    const shape = parseShape(spec);
    if (!shape) continue;
    const el = document.createElementNS(NS, shape.tag);
    for (const [k, v] of Object.entries(shape.attrs)) el.setAttribute(k, v);
    svg.append(el);
  }
  return svg;
}
