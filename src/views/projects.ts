import type { View } from '../context';
import type { Project } from '../storage/db';
import { emptyState, formatDate, h } from '../dom';

export const projectsView: View = async (ctx) => {
  const list = h('div', { class: 'stack' });
  const msg = h('p', { class: 'msg', role: 'status', 'aria-live': 'polite' });
  const input = h('input', {
    type: 'text',
    name: 'nama',
    placeholder: 'Nama proyek baru',
    maxlength: 80,
    autocomplete: 'off',
    'aria-label': 'Nama proyek baru',
  });

  function say(text: string, kind: 'ok' | 'err' = 'ok') {
    msg.textContent = text;
    msg.className = `msg ${kind}`;
  }

  async function run(action: () => Promise<void>) {
    try {
      await action();
    } catch (err) {
      say(err instanceof Error ? err.message : 'Terjadi kesalahan.', 'err');
    }
  }

  async function card(project: Project, active: boolean): Promise<HTMLElement> {
    const count = await ctx.store.countAssets(project.id);
    return h(
      'article',
      { class: `card project${active ? ' active' : ''}` },
      h(
        'div',
        { class: 'row between' },
        h('h3', {}, project.name),
        active ? h('span', { class: 'chip' }, 'Aktif') : null,
      ),
      h('p', { class: 'muted' }, `${count} sprite sheet · diubah ${formatDate(project.updatedAt)}`),
      h(
        'div',
        { class: 'row wrap' },
        h(
          'button',
          {
            class: 'btn primary',
            type: 'button',
            onclick: () =>
              run(async () => {
                await ctx.setCurrentProjectId(project.id);
                await refresh();
                say(`Proyek "${project.name}" dibuka.`);
              }),
          },
          active ? 'Sedang dibuka' : 'Buka',
        ),
        h(
          'button',
          {
            class: 'btn',
            type: 'button',
            onclick: () =>
              run(async () => {
                const name = window.prompt('Nama baru proyek:', project.name);
                if (name === null) return;
                await ctx.store.renameProject(project.id, name);
                await refresh();
                say('Nama proyek diperbarui.');
              }),
          },
          'Ganti nama',
        ),
        h(
          'button',
          {
            class: 'btn',
            type: 'button',
            onclick: () =>
              run(async () => {
                await ctx.store.duplicateProject(project.id);
                await refresh();
                say('Proyek diduplikasi.');
              }),
          },
          'Duplikat',
        ),
        h(
          'button',
          {
            class: 'btn danger',
            type: 'button',
            onclick: () =>
              run(async () => {
                const ok = window.confirm(
                  `Hapus proyek "${project.name}" beserta ${count} aset di dalamnya? Tindakan ini tidak dapat dibatalkan.`,
                );
                if (!ok) return;
                await ctx.store.deleteProject(project.id);
                if (ctx.getCurrentProjectId() === project.id) await ctx.setCurrentProjectId(null);
                await refresh();
                say('Proyek dihapus.');
              }),
          },
          'Hapus',
        ),
      ),
    );
  }

  async function refresh() {
    const projects = await ctx.store.listProjects();
    if (projects.length === 0) {
      list.replaceChildren(emptyState('Belum ada proyek', 'Buat proyek pertama Anda lewat kolom di atas.'));
      return;
    }
    const current = ctx.getCurrentProjectId();
    const cards = await Promise.all(projects.map((p) => card(p, p.id === current)));
    list.replaceChildren(...cards);
  }

  const form = h(
    'form',
    {
      class: 'card row',
      onsubmit: (e: Event) => {
        e.preventDefault();
        void run(async () => {
          const project = await ctx.store.createProject(input.value);
          input.value = '';
          await ctx.setCurrentProjectId(project.id);
          await refresh();
          say(`Proyek "${project.name}" dibuat dan dibuka.`);
        });
      },
    },
    input,
    h('button', { class: 'btn primary', type: 'submit' }, 'Buat'),
  );

  await refresh();
  return h('div', { class: 'stack' }, h('h1', {}, 'Proyek'), form, msg, list);
};
