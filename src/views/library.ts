import type { View } from '../context';
import type { SpriteAsset } from '../db';
import { emptyState, formatDate, h } from '../dom';
import { LIMITS, formatBytes, validateSpriteSheet } from '../validation';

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
  ctx.onLeave(() => objectUrls.forEach((u) => URL.revokeObjectURL(u)));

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

  function assetCard(asset: SpriteAsset): HTMLElement {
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
      h(
        'button',
        {
          class: 'btn danger',
          type: 'button',
          onclick: async () => {
            if (!window.confirm(`Hapus aset "${asset.name}"?`)) return;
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
    grid.replaceChildren(...assets.map(assetCard));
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
      h('p', { class: 'muted small' }, 'Slicing otomatis/manual belum tersedia (Fase 2).'),
    ),
    report,
    grid,
  );
};
