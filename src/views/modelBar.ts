import { h } from '../dom';
import { tbtn } from '../ui';
import type { IconName } from '../icons';
import type { AppContext } from '../context';
import type { Model } from '../core/models';
import { canCreateModel, canDeleteModel } from '../core/models';
import { applyConfig, extractConfig } from '../core/vtmodel/config';
import { loadLipSync, saveLipSync } from '../storage/lipSyncStore';
import { loadAnimSettings, saveAnimSettings } from '../storage/animationStore';
import { loadSettings, saveSettings } from '../storage/trackingStore';
import { FILE_EXTENSION, MIME, VtModelError, buildPackage, parsePackage } from '../core/vtmodel/format';
import { webFiles } from '../platform/web/files';
import { inflateRaw } from '../platform/web/inflate';
import { APP_VERSION } from '../version';

export interface ModelBarOptions {
  ctx: AppContext;
  projectId: string;
  models: Model[];
  active: Model;
  /** Simpan perubahan yang tertunda sebelum model diganti/dihapus. */
  beforeChange: () => Promise<void>;
  onError: (msg: string) => void;
  /** pesan sukses/peringatan (opsional) */
  onInfo?: (msg: string) => void;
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
  /** Ekspor model aktif ke berkas .vtmodel (tekstur, rakitan, dan rig; bukan gambar yang di-flatten). */
  const exportModel = async () => {
    try {
      await o.beforeChange();
      const src = await ctx.store.collectModel(active.id);
      // konfigurasi karakter saat ini: rig wajah/kepala, pemetaan mulut, ekspresi, physics rambut, lip sync
      src.config = extractConfig(await loadSettings(ctx.store), await loadAnimSettings(ctx.store, projectId), await loadLipSync(ctx.store));
      const res = buildPackage(src, APP_VERSION);
      await webFiles.saveFile(res.fileName, res.bytes, MIME);
      const mb = (res.bytes.length / 1048576).toFixed(1);
      o.onInfo?.(`Model diekspor: ${res.fileName} (${mb} MB).${res.warnings.length ? ` ${res.warnings.join(' ')}` : ''}`);
    } catch (err) {
      o.onError(err instanceof VtModelError || err instanceof Error ? err.message : 'Gagal mengekspor model.');
    }
  };
  /** Impor .vtmodel sebagai model baru. Seluruh isi divalidasi dulu; gagal tidak mengubah data yang ada. */
  const importModelFile = async () => {
    const picked = await webFiles.pickFiles({ accept: `${FILE_EXTENSION},application/octet-stream`, multiple: false });
    const file = picked[0] as File | undefined;
    if (!file) return;
    try {
      if (!file.name.toLowerCase().endsWith(FILE_EXTENSION)) throw new VtModelError(`Pilih berkas ${FILE_EXTENSION}.`);
      const parsed = await parsePackage(new Uint8Array(await file.arrayBuffer()), inflateRaw);
      await o.beforeChange();
      const model = await ctx.store.importModel(projectId, parsed);
      let applied = '';
      if (parsed.config) {
        // model sudah tersimpan; konfigurasi baru menimpa pengaturan rig saat ini hanya bila pengguna setuju
        if (window.confirm('Model ini membawa pengaturan karakter (Eye/Head Rig, mulut, rambut, lip sync). Terapkan ke pengaturan saat ini? Pengaturan kamera dan kalibrasi tidak diubah.')) {
          try {
            const next = applyConfig(parsed.config, await loadSettings(ctx.store), await loadAnimSettings(ctx.store, projectId));
            await saveSettings(ctx.store, next.tracking);
            await saveAnimSettings(ctx.store, projectId, next.animation);
            await saveLipSync(ctx.store, next.lipSync);
            applied = ' Pengaturan karakter diterapkan.';
          } catch {
            applied = ' Model terimpor, tetapi pengaturan karakter gagal diterapkan.';
          }
        } else applied = ' Pengaturan karakter tidak diterapkan.';
      }
      o.onInfo?.(`Model "${model.name}" diimpor: ${parsed.layers.length} layer, ${parsed.rig.bones.length} bone.${applied}`);
      ctx.reload();
    } catch (err) {
      o.onError(err instanceof Error ? `Impor gagal: ${err.message} Proyek Anda tidak diubah.` : 'Impor gagal. Proyek Anda tidak diubah.');
    }
  };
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
    h(
      'div',
      { class: 'row wrap' },
      btn('download', 'Ekspor .vtmodel', () => void exportModel()),
      btn('folder', 'Impor .vtmodel', () => void importModelFile(), '', !canCreateModel(models)),
    ),
    h('p', { class: 'list-meta' }, 'Setiap model punya layer dan tulang sendiri; sprite sheet dipakai bersama. Berkas .vtmodel membawa tekstur, rakitan, dan rig untuk dipindahkan.'),
  );
}
