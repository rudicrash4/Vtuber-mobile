import { icon } from '../icons';
import { CATEGORIES, categoryLabel } from '../core/categories';
import type { View } from '../context';
import { emptyState, h } from '../dom';
import { loadSheet, partThumbnail, releaseSheets } from '../sheet';

/** Manajer bagian: pratinjau, ganti nama, kategori, dan hapus bagian hasil slicing. */
export const partsView: View = async (ctx) => {
  const projectId = ctx.getCurrentProjectId();
  const project = projectId ? await ctx.store.getProject(projectId) : undefined;
  if (!projectId || !project) {
    return h(
      'div',
      { class: 'stack' },
      h('h1', {}, 'Bagian'),
      emptyState(
        'Belum ada proyek aktif',
        'Pilih atau buat proyek terlebih dahulu.',
        h('a', { class: 'btn primary', href: '#/proyek' }, 'Ke halaman Proyek'),
      ),
    );
  }
  ctx.onLeave(() => releaseSheets());

  const assets = await ctx.store.listAssets(projectId);
  const parts = await ctx.store.listParts(projectId);
  const msg = h('p', { class: 'msg', role: 'status', 'aria-live': 'polite' });
  const say = (t: string, kind: 'ok' | 'err' = 'ok') => {
    msg.textContent = t;
    msg.className = `msg ${kind}`;
  };

  if (parts.length === 0) {
    return h(
      'div',
      { class: 'stack' },
      h('a', { class: 'btn small', href: '#/pustaka' }, icon('arrow-left', { size: 18 }), h('span', {}, 'Pustaka')),
      h('h1', {}, 'Bagian'),
      emptyState(
        'Belum ada bagian',
        'Buka sprite sheet di Pustaka lalu pilih Slicing untuk mendeteksi atau menggambar bagian.',
        h('a', { class: 'btn primary', href: '#/pustaka' }, 'Ke Pustaka'),
      ),
    );
  }

  const sections: HTMLElement[] = [];
  for (const asset of assets) {
    const own = parts.filter((p) => p.assetId === asset.id);
    if (own.length === 0) continue;
    const bitmap = await loadSheet(asset);
    const rows = own.map((part) => {
      const nameInput = h('input', {
        type: 'text',
        maxlength: 80,
        value: part.name,
        'aria-label': `Nama bagian ${part.name}`,
        autocomplete: 'off',
      });
      nameInput.addEventListener('change', async () => {
        try {
          const updated = await ctx.store.updatePart(part.id, { name: nameInput.value });
          nameInput.value = updated.name;
          say('Nama bagian disimpan.');
        } catch (err) {
          nameInput.value = part.name;
          say(err instanceof Error ? err.message : 'Gagal menyimpan nama.', 'err');
        }
      });
      const known = CATEGORIES.some((c) => c.id === part.category);
      const select = h(
        'select',
        { 'aria-label': `Kategori ${part.name}` },
        ...CATEGORIES.map((c) => h('option', { value: c.id }, c.label)),
        known ? null : h('option', { value: part.category }, categoryLabel(part.category)),
      );
      select.value = part.category;
      select.addEventListener('change', async () => {
        try {
          await ctx.store.updatePart(part.id, { category: select.value });
          say('Kategori disimpan.');
        } catch (err) {
          say(err instanceof Error ? err.message : 'Gagal menyimpan kategori.', 'err');
        }
      });
      const row = h(
        'article',
        { class: 'card part-row' },
        h('div', { class: 'thumb small' }, partThumbnail(bitmap, part)),
        h(
          'div',
          { class: 'stack grow' },
          nameInput,
          select,
          h('p', { class: 'muted small' }, `${part.w}×${part.h} px`),
        ),
        h(
          'button',
          {
            class: 'btn danger',
            type: 'button',
            onclick: async () => {
              if (!window.confirm(`Hapus bagian "${part.name}"? Layer rakitan yang memakainya ikut terhapus.`)) return;
              try {
                await ctx.store.deletePart(part.id);
                row.remove();
                say('Bagian dihapus.');
              } catch (err) {
                say(err instanceof Error ? err.message : 'Gagal menghapus bagian.', 'err');
              }
            },
          },
          'Hapus',
        ),
      );
      return row;
    });

    sections.push(
      h(
        'section',
        { class: 'stack' },
        h(
          'div',
          { class: 'row between' },
          h('h2', {}, `${asset.name} (${own.length})`),
          h('a', { class: 'btn', href: `#/slicer?aset=${encodeURIComponent(asset.id)}` }, 'Edit slicing'),
        ),
        ...rows,
      ),
    );
  }

  return h(
    'div',
    { class: 'stack' },
    h('a', { class: 'btn small', href: '#/pustaka' }, icon('arrow-left', { size: 18 }), h('span', {}, 'Pustaka')),
    h('h1', {}, 'Bagian'),
    h('p', { class: 'muted' }, `Proyek: ${project.name} · ${parts.length} bagian`),
    msg,
    ...sections,
    h('a', { class: 'btn primary', href: '#/rakit' }, 'Rakit karakter'),
  );
};
