/**
 * Riwayat undo/redo berbasis snapshot. Snapshot disimpan sebagai salinan dalam
 * (structuredClone/JSON) sehingga perubahan berikutnya tidak memengaruhi riwayat.
 */
export class History<T> {
  private past: T[] = [];
  private future: T[] = [];
  private present: T;

  constructor(
    initial: T,
    private readonly limit = 100,
  ) {
    this.present = clone(initial);
  }

  get current(): T {
    return clone(this.present);
  }

  get canUndo(): boolean {
    return this.past.length > 0;
  }

  get canRedo(): boolean {
    return this.future.length > 0;
  }

  /** Mencatat keadaan baru. Mengabaikan bila identik dengan keadaan sekarang. */
  push(next: T): boolean {
    if (JSON.stringify(next) === JSON.stringify(this.present)) return false;
    this.past.push(this.present);
    if (this.past.length > this.limit) this.past.shift();
    this.present = clone(next);
    this.future = [];
    return true;
  }

  undo(): T | null {
    const prev = this.past.pop();
    if (prev === undefined) return null;
    this.future.push(this.present);
    this.present = prev;
    return clone(this.present);
  }

  redo(): T | null {
    const next = this.future.pop();
    if (next === undefined) return null;
    this.past.push(this.present);
    this.present = next;
    return clone(this.present);
  }

  /** Mengganti keadaan tanpa mencatat riwayat (mis. memuat dari database). */
  reset(state: T): void {
    this.past = [];
    this.future = [];
    this.present = clone(state);
  }
}

function clone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}
