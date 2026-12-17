import type { View } from '../context';
import type { SpriteAsset } from '../storage/db';
import { emptyState, formatDate, h } from '../dom';
import { openPsdImport } from './psdImport';
import { isPsdPart, placePsdParts } from '../core/psdPlacement';
import { composePsdPreview } from '../psdPreview';
import type { Part } from '../core/model';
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

  async function addPsdToAssembly(asset: SpriteAsset) {
    try {
      const parts = (await ctx.store.listPartsByAsset(asset.id)).filter(isPsdPart);
      const model = await ctx.store.getActiveModel(project!.id);
      const cur = await ctx.store.getAssembly(model.id);
      const r = placePsdParts(parts, cur?.layers ?? [], cur?.groups ?? [], () => crypto.randomUUID());
      if (r.added.length === 0) {
        note('warn', 'Tidak ada yang ditambahkan', [`Semua layer "${asset.name}" sudah ada di model "${model.name}".`]);
        return;
      }
      await ctx.store.saveAssembly(model.id, { projectId: project!.id, layers: r.layers, groups: r.groups, updatedAt: Date.now() });
      note('ok', `${asset.name}: ditambahkan ke Rakitan`, [
        `${r.added.length} layer masuk ke model "${model.name}" pada posisi dokumen aslinya. Buka Rakit untuk melihat dan mengatur.`,
      ]);
    } catch (err) {
      note('err', 'Gagal menambahkan ke Rakitan', [err instanceof Error ? err.message : String(err)]);
    }
  }

  function assetCard(asset: SpriteAsset, partCount: number, psdParts: Part[]): HTMLElement {
    const isPsd = asset.origin?.kind === 'psd';
    const thumb = h('div', { class: 'thumb' });
    if (isPsd) {
      // Komposisi dokumen PSD (bukan strip atlas); dibuat dari bagian per layer.
      void composePsdPreview(asset, psdParts).then((blob) => {
        if (!blob) return;
        const u = URL.createObjectURL(blob);
        objectUrls.push(u);
        thumb.replaceChildren(h('img', { class: 'psd-comp', src: u, alt: `Komposisi ${asset.name}` }));
      }).catch(() => undefined);
    } else {
      const url = URL.createObjectURL(new Blob([asset.data], { type: asset.mime }));
      objectUrls.push(url);
      thumb.append(h('img', { src: url, alt: `Pratinjau ${asset.name}`, loading: 'lazy' }));
    }
    return h(
      'article',
      { class: 'card asset' },
      thumb,
      h('h3', {}, asset.name, isPsd ? h('span', { class: 'badge-psd' }, 'PSD') : null),
      h(
        'p',
        { class: 'muted' },
        isPsd ? `${formatBytes(asset.size)} · ${formatDate(asset.createdAt)}` : `${asset.width}×${asset.height} · ${formatBytes(asset.size)} · ${formatDate(asset.createdAt)}`,
      ),
      h('p', { class: 'muted small' }, isPsd ? `${asset.origin!.docW}×${asset.origin!.docH} px · ${partCount} layer · struktur grup dan posisi dipertahankan` : partCount > 0 ? `${partCount} bagian` : 'Belum di-slicing'),
      h(
        'div',
        { class: 'row wrap' },
        isPsd
          ? h('button', { class: 'btn primary', type: 'button', onclick: () => void addPsdToAssembly(asset) }, 'Tambah ke Rakitan')
          : h(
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
    const psdParts = await Promise.all(assets.map((a) => (a.origin?.kind === 'psd' ? ctx.store.listPartsByAsset(a.id) : Promise.resolve([] as Part[]))));
    grid.replaceChildren(...assets.map((a, i) => assetCard(a, counts[i], psdParts[i])));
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
      h('p', { class: 'muted small' }, 'PSD (bukan PSB): pilih layer, ubah nama/kategori, lalu impor sebagai aset transparan. Satu PSD menjadi satu aset; tekan Tambah ke Rakitan pada kartunya untuk memasukkan semua layer pada posisi aslinya.'),
      h('p', { class: 'muted small' }, 'Setelah impor PNG, tekan Slicing pada kartu sprite sheet untuk memotong bagian karakter.'),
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
