import { describe, expect, it } from 'vitest';
import { History } from './history';

describe('History', () => {
  it('undo dan redo mengembalikan keadaan', () => {
    const h = new History<number[]>([1]);
    h.push([1, 2]);
    h.push([1, 2, 3]);
    expect(h.undo()).toEqual([1, 2]);
    expect(h.undo()).toEqual([1]);
    expect(h.undo()).toBeNull();
    expect(h.redo()).toEqual([1, 2]);
    expect(h.canRedo).toBe(true);
  });

  it('push baru menghapus riwayat redo', () => {
    const h = new History<string>('a');
    h.push('b');
    h.undo();
    h.push('c');
    expect(h.canRedo).toBe(false);
    expect(h.current).toBe('c');
  });

  it('mengabaikan keadaan identik', () => {
    const h = new History<{ n: number }>({ n: 1 });
    expect(h.push({ n: 1 })).toBe(false);
    expect(h.canUndo).toBe(false);
  });

  it('menyimpan salinan, bukan referensi', () => {
    const state = { list: [1] };
    const h = new History(state);
    state.list.push(2);
    h.push({ list: [1, 2] });
    expect(h.undo()).toEqual({ list: [1] });
  });

  it('membatasi jumlah riwayat', () => {
    const h = new History<number>(0, 3);
    for (let i = 1; i <= 10; i++) h.push(i);
    let steps = 0;
    while (h.undo() !== null) steps++;
    expect(steps).toBe(3);
  });

  it('reset mengosongkan riwayat', () => {
    const h = new History<number>(0);
    h.push(1);
    h.reset(5);
    expect(h.canUndo).toBe(false);
    expect(h.current).toBe(5);
  });
});
