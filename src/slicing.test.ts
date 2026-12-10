import { describe, expect, it } from 'vitest';
import {
  detectParts,
  detectPartsStreaming,
  mergeNearby,
  opaqueBounds,
  sortReadingOrder,
} from './slicing';

/** Membuat RGBA dari baris teks: '#' = solid, '.' = transparan, ',' = alpha rendah (4). */
function img(rows: string[]) {
  const height = rows.length;
  const width = rows[0].length;
  const data = new Uint8ClampedArray(width * height * 4);
  rows.forEach((row, y) => {
    [...row].forEach((ch, x) => {
      const a = ch === '#' ? 255 : ch === ',' ? 4 : 0;
      data[(y * width + x) * 4 + 3] = a;
    });
  });
  return { width, height, data };
}

describe('detectParts', () => {
  it('memisahkan dua area yang dipisah area transparan', async () => {
    const found = await detectParts(
      img([
        '###....##',
        '###....##',
        '.........',
      ]),
      { minArea: 1 },
    );
    expect(found).toHaveLength(2);
    expect(found[0]).toEqual({ x: 0, y: 0, w: 3, h: 2, area: 6 });
    expect(found[1]).toEqual({ x: 7, y: 0, w: 2, h: 2, area: 4 });
  });

  it('menganggap piksel diagonal sebagai terhubung (8 arah)', async () => {
    const found = await detectParts(img(['#...', '.#..', '..#.']), { minArea: 1 });
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ x: 0, y: 0, w: 3, h: 3, area: 3 });
  });

  it('menyatukan bentuk U yang baru terhubung di baris bawah', async () => {
    const found = await detectParts(
      img([
        '#...#',
        '#...#',
        '#####',
      ]),
      { minArea: 1 },
    );
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ x: 0, y: 0, w: 5, h: 3, area: 9 });
  });

  it('cincin dan titik di dalamnya tetap dua komponen terpisah', async () => {
    const found = await detectParts(
      img([
        '#####',
        '#...#',
        '#.#.#',
        '#...#',
        '#####',
      ]),
      { minArea: 1 },
    );
    expect(found).toHaveLength(2);
  });

  it('mengabaikan alpha di bawah ambang', async () => {
    const found = await detectParts(img(['##,,,', '##,,,']), { minArea: 1, alphaThreshold: 8 });
    expect(found).toHaveLength(1);
    expect(found[0].w).toBe(2);
    const all = await detectParts(img(['##,,,', '##,,,']), { minArea: 1, alphaThreshold: 2 });
    expect(all[0].w).toBe(5);
  });

  it('membuang noise di bawah minArea', async () => {
    const found = await detectParts(img(['#.....###', '......###', '......###']), { minArea: 4 });
    expect(found).toHaveLength(1);
    expect(found[0].area).toBe(9);
  });

  it('mergeGap menggabungkan bagian yang berdekatan', async () => {
    const rows = ['##.##', '##.##'];
    expect(await detectParts(img(rows), { minArea: 1, mergeGap: 0 })).toHaveLength(2);
    const merged = await detectParts(img(rows), { minArea: 1, mergeGap: 2 });
    expect(merged).toHaveLength(1);
    expect(merged[0]).toMatchObject({ x: 0, w: 5, area: 8 });
  });

  it('gambar kosong menghasilkan daftar kosong', async () => {
    expect(await detectParts(img(['....', '....']))).toEqual([]);
  });

  it('hasil streaming per pita sama dengan sekali baca (komponen melintasi batas pita)', async () => {
    const image = img([
      '..##..',
      '..##..',
      '..##..',
      '..##..',
      '..##..',
      '..##..',
      '#.....',
    ]);
    const whole = await detectParts(image, { minArea: 1 });
    const banded = await detectPartsStreaming(
      image.width,
      image.height,
      (y0, rows) => image.data.subarray(y0 * image.width * 4, (y0 + rows) * image.width * 4),
      { minArea: 1 },
      undefined,
      2,
    );
    expect(banded).toEqual(whole);
    expect(banded).toHaveLength(2);
  });

  it('melempar error bila data pita tidak lengkap', async () => {
    await expect(
      detectPartsStreaming(4, 4, () => new Uint8ClampedArray(8), {}),
    ).rejects.toThrow('tidak lengkap');
  });
});

describe('mergeNearby', () => {
  it('menggabungkan berantai', () => {
    const items = [
      { x: 0, y: 0, w: 2, h: 2, area: 4 },
      { x: 3, y: 0, w: 2, h: 2, area: 4 },
      { x: 6, y: 0, w: 2, h: 2, area: 4 },
    ];
    const out = mergeNearby(items, 2);
    expect(out).toHaveLength(1);
    expect(out[0]).toEqual({ x: 0, y: 0, w: 8, h: 2, area: 12 });
  });
});

describe('sortReadingOrder', () => {
  it('mengurutkan baris atas ke bawah lalu kiri ke kanan', () => {
    const items = [
      { x: 50, y: 52, w: 10, h: 10, id: 'd' },
      { x: 0, y: 50, w: 10, h: 10, id: 'c' },
      { x: 50, y: 1, w: 10, h: 10, id: 'b' },
      { x: 0, y: 0, w: 10, h: 10, id: 'a' },
    ];
    expect(sortReadingOrder(items).map((i) => i.id)).toEqual(['a', 'b', 'c', 'd']);
  });
});

describe('opaqueBounds', () => {
  it('menemukan batas piksel solid', () => {
    const { width, height, data } = img(['....', '.##.', '.#..', '....']);
    expect(opaqueBounds(data, width, height)).toEqual({ x: 1, y: 1, w: 2, h: 2 });
  });
  it('null bila tidak ada piksel solid', () => {
    const { width, height, data } = img(['..', '..']);
    expect(opaqueBounds(data, width, height)).toBeNull();
  });
});
