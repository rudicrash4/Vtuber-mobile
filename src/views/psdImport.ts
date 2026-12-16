// Layar impor PSD (Fase 6.1). Dibuka dari halaman Pustaka; hasil masuk ke pustaka yang sama dengan impor PNG.
// Tidak mengubah rakitan/rig aktif: pengguna sendiri yang menambahkan aset ke rakitan.
import type { Store } from '../storage/db';
import { newLayerFromPart, type LayerGroup } from '../core/model';
import { h } from '../dom';
import { icon } from '../icons';
import { CATEGORIES, categoryLabel } from '../core/categories';
import { defaultImportName, suggestCategory } from '../core/psd/categorize';
import { mb, validatePsdDoc, validatePsdFile, checkSelected, estimateSelected } from '../core/psd/limits';
import { ImportCancelled, runPsdImport, type PsdSession } from '../core/psd/pipeline';
import { boundsSize, countNodes, defaultSelection, flatten, isSelectable, nodeState, selectedInOrder, toggleNode, type FlatEntry } from '../core/psd/tree';
import { PSD_FEATURE_TEXT } from '../core/psd/types';
import { browserAtlasFactory } from '../platform/web/atlasCanvas';

type Notify = (kind: 'ok' | 'warn' | 'err', title: string, lines?: string[]) => void;

interface Ctx {
  store: Store;
  projectId: string;
  notify: Notify;
  onDone: () => Promise<void>;
}

/** Pembuka layar; mengembalikan fungsi pembersih (dipanggil saat meninggalkan halaman). */
export function openPsdImport(file: File, c: Ctx): () => void {
  const ac = new AbortController();
  let session: PsdSession | null = null;
  let busy = false;
  const urls: string[] = [];

  const body = h('div', { class: 'psd-body' });
  const foot = h('div', { class: 'psd-foot' });
  const title = h('h2', { class: 'psd-title' }, file.name);
  const panel = h(
    'div',
    { class: 'psd-panel', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Impor PSD' },
    h('div', { class: 'psd-head' }, title),
    body,
    foot,
  );
  document.body.append(panel);

  function close() {
    ac.abort();
    session?.dispose();
    session = null;
    urls.splice(0).forEach((u) => URL.revokeObjectURL(u));
    panel.remove();
  }
  const btn = (label: string, cls: string, fn: () => void, disabled = false) =>
    h('button', { class: `btn ${cls}`, type: 'button', disabled, onclick: fn }, label);

  function showProgress(text: string, done?: number, total?: number, cancellable = true) {
    body.replaceChildren(
      h(
        'div',
        { class: 'card', role: 'status', 'aria-live': 'polite' },
        h('strong', {}, text),
        total ? h('progress', { value: done ?? 0, max: total, class: 'psd-progress' }) : h('p', { class: 'muted' }, 'Mohon tunggu…'),
        total ? h('p', { class: 'muted small' }, `${done ?? 0} dari ${total}`) : null,
        h('p', { class: 'muted small' }, 'Berkas diproses di perangkat ini; tidak ada yang diunggah.'),
      ),
    );
    foot.replaceChildren(cancellable ? btn('Batal', '', close) : btn('Batal', '', close, true));
  }

  function showError(titleText: string, lines: string[]) {
    body.replaceChildren(h('div', { class: 'card err', role: 'alert' }, h('strong', {}, titleText), ...lines.map((l) => h('p', {}, l))));
    foot.replaceChildren(btn('Tutup', 'primary', close));
  }

  async function start() {
    const pre = validatePsdFile(file);
    if (pre.errors.length) return showError('Berkas ditolak', pre.errors);
    showProgress('Membaca berkas…', undefined, undefined, true);
    await new Promise((r) => setTimeout(r, 30)); // beri kesempatan UI tampil sebelum parse sinkron
    try {
      const buffer = await file.arrayBuffer();
      if (ac.signal.aborted) return;
      const { agPsdParser } = await import('../platform/web/psdReader');
      showProgress('Menganalisis struktur layer…');
      await new Promise((r) => setTimeout(r, 30));
      session = await agPsdParser.open(buffer, { name: file.name, size: file.size });
      if (ac.signal.aborted) return session.dispose();
      const bad = validatePsdDoc(session.doc);
      if (bad.errors.length) {
        session.dispose();
        session = null;
        return showError('PSD melebihi batas', bad.errors);
      }
      showPicker(session, bad.warnings);
    } catch (err) {
      if (ac.signal.aborted) return;
      const msg = err instanceof Error ? err.message : String(err);
      showError('Gagal membaca PSD', [/memory|allocation/i.test(msg) || err instanceof RangeError ? 'Memori perangkat tidak cukup untuk berkas ini.' : msg]);
    }
  }

  function showPicker(s: PsdSession, docWarnings: string[]) {
    const doc = s.doc;
    const entries = flatten(doc.roots);
    const meta = new Map<string, { name: string; category: string; suggested: boolean }>();
    const ignored = new Set<string>();
    for (const e of entries) {
      if (e.node.kind !== 'layer') continue;
      const sg = suggestCategory(e.node.name, e.path);
      if (sg.ignore) ignored.add(e.node.id);
      meta.set(e.node.id, { name: defaultImportName(e.node.name, 'layer'), category: sg.category, suggested: sg.matched });
    }
    let selected = defaultSelection(doc.roots, ignored);
    const collapsed = new Set<string>();
    let showHidden = false;
    const counts = countNodes(doc);

    const summary = h('div', { class: 'psd-summary' });
    const list = h('div', { class: 'psd-list', role: 'tree' });
    const importBtn = btn('Impor', 'primary', () => void doImport(), true);

    function updateSummary() {
      const sel = selectedInOrder(doc.roots, selected);
      const est = estimateSelected(sel.map((e) => boundsSize(e.node.bounds)));
      const lim = checkSelected(sel.map((e) => boundsSize(e.node.bounds)));
      summary.replaceChildren(
        h('p', { class: 'muted small' }, `${doc.width}×${doc.height} px · ${mb(doc.fileBytes)} · ${counts.layers} layer, ${counts.groups} grup`),
        ...docWarnings.map((w) => h('p', { class: 'warn-text small' }, w)),
        h('p', {}, h('strong', {}, `${sel.length} layer dipilih`), h('span', { class: 'muted small' }, ` · estimasi memori puncak ${mb(est.peakBytes)}`)),
        ...lim.errors.map((x) => h('p', { class: 'err-text small', role: 'alert' }, x)),
        ...lim.warnings.map((x) => h('p', { class: 'warn-text small' }, x)),
      );
      importBtn.disabled = sel.length === 0 || lim.errors.length > 0;
    }

    function rowFor(e: FlatEntry): HTMLElement | null {
      const n = e.node;
      if (!showHidden && e.effectiveHidden) return null;
      const st = nodeState(n, selected);
      const isGroup = n.kind === 'group';
      const m = meta.get(n.id);
      const check = h('input', {
        type: 'checkbox',
        class: 'psd-check',
        'aria-label': `Pilih ${n.name}`,
        disabled: st === 'disabled',
        onchange: () => {
          selected = toggleNode(n, selected);
          render();
        },
      });
      check.checked = st === 'all';
      check.indeterminate = st === 'some';
      const warns = n.features.map((f) => PSD_FEATURE_TEXT[f]);
      const unsel = n.kind === 'layer' && !isSelectable(n);
      const row = h(
        'div',
        { class: `psd-row${st === 'disabled' ? ' dim' : ''}`, style: `padding-left:${Math.min(e.depth, 6) * 14}px`, role: 'treeitem' },
        h(
          'div',
          { class: 'psd-line' },
          isGroup
            ? h('button', { class: 'ibtn psd-fold', type: 'button', 'aria-label': collapsed.has(n.id) ? 'Buka grup' : 'Tutup grup', onclick: () => { collapsed.has(n.id) ? collapsed.delete(n.id) : collapsed.add(n.id); render(); } }, icon(collapsed.has(n.id) ? 'chevron-right' : 'chevron-down', { size: 18 }))
            : h('span', { class: 'psd-fold' }),
          h('label', { class: 'psd-label' }, check, h('span', { class: 'psd-name' }, n.name || '(tanpa nama)')),
          h('span', { class: 'muted small' }, isGroup ? 'grup' : unsel ? (n.hasPixels ? 'kosong' : 'tanpa piksel') : `${boundsSize(n.bounds).w}×${boundsSize(n.bounds).h}`),
        ),
        e.effectiveHidden ? h('p', { class: 'muted small psd-sub' }, 'Tersembunyi di PSD') : null,
        ...warns.map((w) => h('p', { class: 'warn-text small psd-sub' }, w)),
        n.kind === 'layer' && m && selected.has(n.id) ? editor(n.id, m) : null,
        n.kind === 'layer' && isSelectable(n) ? previewBtn(n.id, n.name) : null,
      );
      return row;
    }

    function editor(id: string, m: { name: string; category: string; suggested: boolean }): HTMLElement {
      const name = h('input', { type: 'text', value: m.name, maxlength: 80, class: 'psd-input', 'aria-label': 'Nama impor', oninput: () => { m.name = (name as HTMLInputElement).value; } });
      const cat = h('select', { class: 'psd-input', 'aria-label': 'Kategori', onchange: () => { m.category = (cat as HTMLSelectElement).value; m.suggested = false; } }, ...CATEGORIES.map((c) => h('option', { value: c.id, selected: c.id === m.category }, c.label)));
      return h('div', { class: 'psd-edit', 'data-for': id }, name, cat, h('p', { class: 'muted small' }, m.suggested ? `Saran dari nama: ${categoryLabel(m.category)}` : 'Kategori manual/umum'));
    }

    function previewBtn(id: string, name: string): HTMLElement {
      const slot = h('div', { class: 'psd-prev' });
      const b = h('button', { class: 'btn small', type: 'button', disabled: busy, onclick: () => {
        if (slot.firstChild) { slot.replaceChildren(); return; }
        try {
          const px = s.readLayer(id);
          if (!px) { slot.replaceChildren(h('p', { class: 'warn-text small' }, 'Piksel layer tidak dapat dibaca.')); return; }
          const scale = Math.min(1, 160 / Math.max(px.width, px.height));
          const w = Math.max(1, Math.round(px.width * scale)), hh = Math.max(1, Math.round(px.height * scale));
          const src = document.createElement('canvas');
          src.width = px.width; src.height = px.height;
          const sctx = src.getContext('2d')!;
          const data = px.data instanceof Uint8ClampedArray ? px.data : new Uint8ClampedArray(px.data.length);
          if (!(px.data instanceof Uint8ClampedArray)) for (let i = 0; i < data.length; i++) data[i] = (px.data as Uint16Array)[i] >> 8;
          sctx.putImageData(new ImageData(data as Uint8ClampedArray<ArrayBuffer>, px.width, px.height), 0, 0);
          const cv = document.createElement('canvas');
          cv.width = w; cv.height = hh; cv.className = 'psd-canvas';
          cv.getContext('2d')!.drawImage(src, 0, 0, w, hh);
          src.width = 0; src.height = 0; // lepas memori
          cv.setAttribute('role', 'img'); cv.setAttribute('aria-label', `Pratinjau ${name}`);
          slot.replaceChildren(cv);
        } catch {
          slot.replaceChildren(h('p', { class: 'err-text small' }, 'Pratinjau gagal (memori tidak cukup?).'));
        }
      } }, 'Pratinjau');
      return h('div', {}, b, slot);
    }

    function render() {
      const out: HTMLElement[] = [];
      const hiddenParents = new Set<string>(); // grup yang dilipat
      for (const e of entries) {
        if (e.parentId && (collapsed.has(e.parentId) || hiddenParents.has(e.parentId))) {
          if (e.node.kind === 'group') hiddenParents.add(e.node.id);
          continue;
        }
        const r = rowFor(e);
        if (r) out.push(r);
      }
      // urutan tampil seperti Photoshop: depan di atas
      list.replaceChildren(...(out.length ? out : [h('p', { class: 'muted' }, 'Tidak ada layer yang ditampilkan.')]));
      updateSummary();
    }

    async function doImport() {
      const choices = selectedInOrder(doc.roots, selected).map((e) => ({ nodeId: e.node.id, name: meta.get(e.node.id)!.name, category: meta.get(e.node.id)!.category }));
      busy = true;
      showProgress('Mengimpor…', 0, choices.length);
      try {
        let importedAssetIds: string[] = [];
        const res = await runPsdImport({
          session: s,
          choices,
          atlas: browserAtlasFactory,
          sink: { commit: async (items) => {
            const saved = await c.store.addAssetsWithParts(c.projectId, items);
            importedAssetIds = saved.map((asset) => asset.id);
          } },
          newId: () => crypto.randomUUID(),
          signal: ac.signal,
          onProgress: (p) => showProgress(`Tahap: ${p.phase}`, p.done, p.total),
          yieldToUi: () => new Promise((r) => setTimeout(r, 0)),
        });

        // Layer PSD langsung masuk ke rakitan aktif pada koordinat kanvas sumber.
        // Bagian tetap berupa sprite independen sehingga bisa dipilih dan dirig satu per satu.
        const importedParts = (await Promise.all(importedAssetIds.map((id) => c.store.listPartsByAsset(id)))).flat();
        const model = await c.store.getActiveModel(c.projectId);
        const current = await c.store.getAssembly(model.id);
        const layers = [...(current?.layers ?? [])];
        const groups: LayerGroup[] = [...(current?.groups ?? [])];
        const groupIds = new Map<string, string>();
        const orderedParts = importedParts
          .filter((part) => part.source?.kind === 'psd')
          .sort((a, b) => (a.source!.stack - b.source!.stack));
        for (const part of orderedParts) {
          const source = part.source!;
          let groupId: string | null = null;
          if (source.path.length) {
            const groupName = source.path.join(' / ');
            groupId = groupIds.get(groupName) ?? groups.find((g) => g.name === groupName)?.id ?? crypto.randomUUID();
            groupIds.set(groupName, groupId);
            if (!groups.some((g) => g.id === groupId)) groups.push({ id: groupId, name: groupName });
          }
          const x = source.left + part.w / 2 - source.docW / 2;
          const y = source.top + part.h / 2 - source.docH / 2;
          const layer = newLayerFromPart(crypto.randomUUID(), part, x, y);
          layer.opacity = source.opacity;
          layer.groupId = groupId;
          layers.push(layer);
        }
        if (orderedParts.length) {
          await c.store.saveAssembly(model.id, {
            projectId: c.projectId,
            layers,
            groups,
            updatedAt: Date.now(),
          });
        }

        const lines = [
          `${res.parts} layer PSD diimpor dan ditambahkan ke rakitan aktif pada posisi kanvas aslinya.`,
          `${res.assets} aset atlas tersimpan di Pustaka; setiap bagian tetap dapat dipilih dan di-rig secara terpisah.`,
          ...res.skipped.map((k) => `Dilewati: ${k.name} (${k.reason})`),
        ];
        c.notify(res.skipped.length ? 'warn' : 'ok', `${file.name}: berhasil diimpor`, lines);
        busy = false;
        close();
        await c.onDone();
      } catch (err) {
        busy = false;
        if (err instanceof ImportCancelled) { c.notify('warn', 'Impor dibatalkan', ['Tidak ada yang disimpan.']); close(); return; }
        const quota = err instanceof DOMException && err.name === 'QuotaExceededError';
        showError('Impor gagal — tidak ada yang disimpan', [quota ? 'Penyimpanan browser penuh. Hapus aset lama atau kosongkan ruang perangkat.' : err instanceof Error ? err.message : String(err)]);
      }
    }

    body.replaceChildren(
      summary,
      h('div', { class: 'row wrap' },
        btn('Pilih semua terlihat', 'small', () => { selected = defaultSelection(doc.roots, new Set()); render(); }),
        btn('Kosongkan', 'small', () => { selected = new Set(); render(); }),
        btn('Tampilkan tersembunyi', 'small', () => { showHidden = !showHidden; render(); }),
      ),
      list,
    );
    foot.replaceChildren(btn('Batal', '', close), importBtn);
    render();
  }

  void start();
  return close;
}
