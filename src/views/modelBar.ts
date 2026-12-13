import { h } from '../dom';
import { tbtn } from '../ui';
import type { IconName } from '../icons';
import type { AppContext } from '../context';
import type { Model } from '../core/models';
import { canCreateModel, canDeleteModel } from '../core/models';

export interface ModelBarOptions {
  ctx: AppContext;
  projectId: string;
  models: Model[];
  active: Model;
  /** Simpan perubahan yang tertunda sebelum model diganti/dihapus. */
  beforeChange: () => Promise<void>;
  onError: (msg: string) => void;
}

/** Bagian panel "Model": pilih, buat, ganti nama, gandakan, hapus model aktif proyek. */
function btn(name: IconName, text: string, onclick: () => void, _cls = '', disabled = false): HTMLButtonElement {
  const b = tbtn(name, text, onclick);
  b.disabled = disabled;
  return b;
}

export function modelBar(o: ModelBarOptions): HTMLElement {
  const { ctx, projectId, models, active } = o;
  const run = async (fn: () => Promise<unknown>) => {
    try {
      await o.beforeChange();
      await fn();
      ctx.reload();
    } catch (err) {
      o.onError(err instanceof Error ? err.message : 'Gagal mengubah model.');
    }
  };
  const select = h(
    'select',
    {
      class: 'model-select',
      'aria-label': 'Model aktif',
      onchange: () => {
        const id = (select as HTMLSelectElement).value;
        if (id !== active.id) void run(() => ctx.store.setActiveModel(projectId, id));
      },
    },
    ...models.map((m) => h('option', { value: m.id, selected: m.id === active.id }, m.name)),
  ) as HTMLSelectElement;
  return h(
    'div',
    { class: 'model-bar' },
    h('label', { class: 'list-meta' }, 'Model aktif'),
    select,
    h(
      'div',
      { class: 'row wrap' },
      btn('plus', 'Baru', () => void run(() => ctx.store.createModel(projectId)), '', !canCreateModel(models)),
      btn('layers', 'Gandakan', () => void run(() => ctx.store.duplicateModel(active.id)), '', !canCreateModel(models)),
      btn('list', 'Ganti nama', () => {
        const name = window.prompt('Nama baru model:', active.name);
        if (name !== null && name.trim()) void run(() => ctx.store.renameModel(active.id, name));
      }),
      btn(
        'trash',
        'Hapus',
        () => {
          const ok = window.confirm(
            `Hapus model "${active.name}"? Rakitan dan rig model ini hilang. Sprite sheet dan model lain tidak berubah.`,
          );
          if (ok) void run(() => ctx.store.deleteModel(active.id));
        },
        '',
        !canDeleteModel(models),
      ),
    ),
    h('p', { class: 'list-meta' }, 'Setiap model punya layer dan tulang sendiri; sprite sheet dipakai bersama.'),
  );
}
