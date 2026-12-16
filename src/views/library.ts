import type { View } from '../context';
import type { SpriteAsset } from '../storage/db';
import { emptyState, formatDate, h } from '../dom';
import { openPsdImport } from './psdImport';
import { LIMITS, formatBytes, validateSpriteSheet } from '../core/validation';

export const libraryView: View = async (ctx) => {
  const projectId = ctx.getCurrentProjectId();
  const project = projectId ? await ctx.store.getProject(projectId) : undefined;

  if (!projectId || !project) {
    return h(
      'div',
      { class: 'stack' },
      h('h1', {}, 'Pustaka aset'),
      emptyState(
        'Belum ada proyek aktif',
        'Pilih atau buat proyek terlebih dahulu sebelum mengimpor sprite sheet.',
        h('a', { class: 'btn primary', href: '#/proyek' }, 'Ke halaman Proyek'),
      ),
    );
  }

  const objectUrls: string[] = [];
  let closePsd: (() => void) | null = null;
  ctx.onLeave(() => {
    objectUrls.forEach((u) => URL.revokeObjectURL(u));
    closePsd?.();
  });

  const grid = h('div', { class: 'grid' });
  const report = h('div', { class: 'stack', 'aria-live': 'polite' });

  function note(kind: 'ok' | 'warn' | 'err', title: string, lines: string[] = []) {
    report.prepend(
      h(
        'div',
        { class: `card ${kind}`, role: kind === 'err' ? 'alert' : 'status' },
        h('strong', {}, title),
        ...lines.map((l) => h('p', {}, l)),
      ),
    );
  }

  function assetCard(asset: SpriteAsset, partCount: number): HTMLElement {
    const url = URL.createObjectURL(new Blob([asset.data], { type: asset.mime }));
    objectUrls.push(url);
    return h(
      'article',
      { class: 'card asset' },
      h('div', { class: 'thumb' }, h('img', { src: url, alt: `Pratinjau ${asset.name}`, loading: 'lazy' })),
      h('h3', {}, asset.name),
      h(
        'p',
        { class: 'muted' },
        `${asset.width}×${asset.height} · ${formatBytes(asset.size)} · ${formatDate(asset.createdAt)}`,
      ),
      h('p', { class: 'muted small' }, partCount > 0 ? `${partCount} bagian` : 'Belum di-slicing'),
      h(
        'div',
        { class: 'row wrap' },
        h(
          'a',
          { class: 'btn primary', href: `#/slicer?aset=${encodeURIComponent(asset.id)}` },
          partCount > 0 ? 'Edit slicing' : 'Slicing',
        ),
        h(
          'button',
          {
            class: 'btn',
            type: 'button',
            onclick: async () => {
              const name = window.prompt('Nama baru sprite sheet:', asset.name);
              if (name === null) return;
              try {
                await ctx.store.renameAsset(asset.id, name);
                await refresh();
              } catch (err) {
                note('err', 'Gagal mengganti nama', [err instanceof Error ? err.message : String(err)]);
              }
            },
          },
          'Ganti nama',
        ),
        h(
          'button',
          {
            class: 'btn danger',
            type: 'button',
            onclick: async () => {
              const extra = partCount > 0 ? ` beserta ${partCount} bagian dan layer rakitan yang memakainya` : '';
              if (!window.confirm(`Hapus aset "${asset.name}"${extra}?`)) return;
              try {
                await ctx.store.deleteAsset(asset.id);
                await refresh();
              } catch (err) {
                note('err', 'Gagal menghapus aset', [err instanceof Error ? err.message : String(err)]);
              }
            },
          },
          'Hapus',
        ),
      ),
    );
  }

  async function refresh() {
    const assets = await ctx.store.listAssets(project!.id);
    if (assets.length === 0) {
      grid.replaceChildren(
        emptyState('Pustaka masih kosong', 'Impor sprite sheet PNG (RGBA transparan) untuk memulai.'),
      );
      return;
    }
    const counts = await Promise.all(assets.map((a) => ctx.store.countPartsByAsset(a.id)));
    // Pratinjau lama dilepas agar object URL tidak menumpuk setiap refresh.
    objectUrls.splice(0).forEach((u) => URL.revokeObjectURL(u));
    grid.replaceChildren(...assets.map((a, i) => assetCard(a, counts[i])));
  }

  async function importFile(file: File) {
    // 1) Validasi dari header saja, sebelum membaca seluruh file ke memori.
    const header = new Uint8Array(await file.slice(0, 64).arrayBuffer());
    const result = validateSpriteSheet(file, header);
    if (!result.ok || !result.info) {
      note('err', `${file.name}: ditolak`, result.errors);
      return;
    }
    // 2) Pastikan browser benar-benar dapat mendekode gambar.
    try {
      const bitmap = await createImageBitmap(file);
      bitmap.close();
    } catch {
      note('err', `${file.name}: ditolak`, [
        'Browser gagal mendekode gambar (file rusak atau memori tidak cukup).',
      ]);
      return;
    }
    // 3) Simpan salinan byte asli; sumber tidak diubah.
    const data = await file.arrayBuffer();
    await ctx.store.addAsset(project!.id, {
      name: file.name.replace(/\.png$/i, '') || 'sprite-sheet',
      mime: 'image/png',
      size: file.size,
      width: result.info.width,
      height: result.info.height,
      data,
    });
    const lines = [
      `${result.info.width}×${result.info.height} piksel · ${formatBytes(file.size)} · estimasi memori terdekode ${formatBytes(result.estimatedMemoryBytes ?? 0)}`,
      ...result.warnings,
    ];
    note(result.warnings.length ? 'warn' : 'ok', `${file.name}: berhasil diimpor`, lines);
  }

  const picker = h('input', {
    type: 'file',
    accept: 'image/png',
    multiple: true,
    class: 'sr-only',
    id: 'file-picker',
    onchange: async () => {
      const files = Array.from(picker.files ?? []);
      picker.value = '';
      for (const file of files) {
        try {
          await importFile(file);
        } catch (err) {
          const quota = err instanceof DOMException && err.name === 'QuotaExceededError';
          note('err', `${file.name}: gagal disimpan`, [
            quota
              ? 'Penyimpanan browser penuh. Hapus aset lama atau kosongkan ruang perangkat.'
              : err instanceof Error
                ? err.message
                : String(err),
          ]);
        }
      }
      await refresh();
    },
  });

  const psdPicker = h('input', {
    type: 'file',
    accept: '.psd,image/vnd.adobe.photoshop',
    class: 'sr-only',
    id: 'psd-picker',
    onchange: () => {
      const file = psdPicker.files?.[0];
      psdPicker.value = '';
      if (!file) return;
      closePsd?.();
      closePsd = openPsdImport(file, { store: ctx.store, projectId: project.id, notify: note, onDone: refresh });
    },
  });

  await refresh();

  return h(
    'div',
    { class: 'stack' },
    h('h1', {}, 'Pustaka aset'),
    h('p', { class: 'muted' }, `Proyek: ${project.name}`),
    h(
      'section',
      { class: 'card' },
      h('h2', {}, 'Impor sprite sheet'),
      h(
        'p',
        { class: 'muted' },
        `PNG RGBA transparan. Batas: ${formatBytes(LIMITS.maxFileBytes)}, maks ${LIMITS.maxDimension}×${LIMITS.maxDimension} piksel, maks ${LIMITS.maxPixels.toLocaleString('id-ID')} piksel total. File asli tidak diubah dan tidak diunggah ke mana pun.`,
      ),
      picker,
      h('label', { class: 'btn primary', for: 'file-picker' }, 'Pilih file PNG'),
      psdPicker,
      h('label', { class: 'btn', for: 'psd-picker' }, 'Impor PSD'),
      h('p', { class: 'muted small' }, 'PSD (bukan PSB): pilih layer, ubah nama/kategori, lalu impor sebagai aset transparan. Posisi dan urutan layer disimpan; rakitan tidak diubah otomatis.'),
      h('p', { class: 'muted small' }, 'Setelah impor, tekan Slicing pada kartu sprite sheet untuk memotong bagian karakter.'),
      h(
        'div',
        { class: 'row wrap' },
        h('a', { class: 'btn', href: '#/bagian' }, 'Kelola bagian'),
        h('a', { class: 'btn', href: '#/rakit' }, 'Rakit karakter'),
      ),
    ),
    report,
    grid,
  );
};
