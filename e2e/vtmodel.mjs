// Uji browser (Chromium/Playwright): ekspor lalu impor .vtmodel lewat UI sungguhan pada build produksi.
// Data awal ditanam langsung ke IndexedDB (skema v4). Pemakaian: node e2e/vtmodel.mjs <baseUrl>
import { chromium } from 'playwright';
import fs from 'node:fs';
import { SEED, pngBytes } from './lib.mjs';

const base = (process.argv[2] ?? '').replace(/\/?$/, '/');
if (!process.argv[2]) { console.error('Pemakaian: node e2e/vtmodel.mjs <baseUrl>'); process.exit(2); }
let failed = 0;
const check = (name, ok, detail = '') => { if (!ok) failed++; console.log(`${ok ? '  PASS' : '  FAIL'} ${name}${!ok && detail ? `  [${detail}]` : ''}`); };

// Membaca ringkasan data dari IndexedDB (untuk verifikasi, bukan dari UI).
const SNAP = async () => {
  const db = await new Promise((res, rej) => { const r = indexedDB.open('vtuber-studio'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const all = (s) => new Promise((res, rej) => { const r = db.transaction(s).objectStore(s).getAll(); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const out = { projects: await all('projects'), assets: await all('assets'), parts: await all('parts'), models: await all('models'), asms: await all('model_assemblies'), rigs: await all('model_rigs') };
  db.close();
  return { ...out, assets: out.assets.map((a) => ({ id: a.id, projectId: a.projectId, size: a.data.byteLength })) };
};

// JSON kanonik (kunci diurutkan) agar perbandingan tidak bergantung urutan properti.
const canon = (v) => JSON.stringify(v, (_, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x));
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 360, height: 740 }, acceptDownloads: true });
const page = await ctx.newPage();
const errors = [];
const dialogs = [];
page.on('dialog', (d) => { dialogs.push(d.message()); void d.accept(); });
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error' && !/favicon|apple-touch/.test(m.text())) errors.push(m.text()); });

console.log('== Ekspor/impor .vtmodel di browser');
await page.goto(base);
await page.waitForSelector('html[data-boot="ready"]', { timeout: 20000 });
await page.evaluate(SEED, { png: [...pngBytes(120, 90)] });
await page.goto(base + '#/rakit');
await page.reload();
await page.waitForSelector('html[data-boot="ready"]', { timeout: 20000 });
// Panel Model berada di <details> yang tertutup secara default.
const openPanel = async () => {
  const sum = page.locator('details.model-details > summary');
  // Di layar sempit panel Bagian (tempat panel Model) berada di tab yang tertutup.
  const tab = page.locator('nav.ws-toolbar [data-panel="bagian"]');
  await tab.waitFor({ timeout: 15000 });
  if (!(await sum.isVisible())) await tab.click({ timeout: 10000 });
  await sum.waitFor({ timeout: 15000 });
  if (!(await page.locator('details.model-details').evaluate((d) => d.open))) await sum.click();
};
try { await openPanel(); } catch (e) {
  console.log('DIAGNOSTIK hash:', await page.evaluate(() => location.hash), '| galat:', errors.slice(0, 3).join(' | '));
  console.log('DIAGNOSTIK teks halaman:', (await page.evaluate(() => document.body.innerText)).slice(0, 700).replace(/\n+/g, ' / '));
  console.log('DIAGNOSTIK data:', JSON.stringify(await page.evaluate(SNAP)).slice(0, 300));
  console.log('DIAGNOSTIK tab:', (await page.evaluate(() => [...document.querySelectorAll('.tab,[role=tab]')].map((e) => e.outerHTML.slice(0, 160)).join(' ## '))).slice(0, 700));
  throw e;
}
const exportBtn = page.getByRole('button', { name: 'Ekspor .vtmodel' });
await exportBtn.waitFor({ timeout: 15000 });
check('tombol Ekspor dan Impor .vtmodel tampil', await exportBtn.isVisible() && await page.getByRole('button', { name: 'Impor .vtmodel' }).isVisible());

const before = await page.evaluate(SNAP);
const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 20000 }), exportBtn.click()]);
const file = '/tmp/e2e-model.vtmodel';
await dl.saveAs(file);
const bytes = fs.readFileSync(file);
check('berkas unduhan berekstensi .vtmodel', dl.suggestedFilename().endsWith('.vtmodel'), dl.suggestedFilename());
check('berkas berformat ZIP (PK) dan tidak kosong', bytes.length > 200 && bytes[0] === 0x50 && bytes[1] === 0x4b, String(bytes.length));
const names = bytes.toString('latin1');
for (const n of ['manifest.json', 'model.json', 'assembly.json', 'rig.json', 'parts.json', 'assets.json', 'textures/']) check(`paket memuat ${n}`, names.includes(n));
const afterExport = await page.evaluate(SNAP);
check('ekspor tidak mengubah data', JSON.stringify(before) === JSON.stringify(afterExport));

// Impor berkas valid -> model baru, data lama utuh.
const [chooser] = await Promise.all([page.waitForEvent('filechooser', { timeout: 10000 }), page.getByRole('button', { name: 'Impor .vtmodel' }).click()]);
await chooser.setFiles(file);
let afterImport = await page.evaluate(SNAP);
for (let i = 0; i < 40 && afterImport.models.length === before.models.length; i++) { await page.waitForTimeout(500); afterImport = await page.evaluate(SNAP); }
await page.waitForSelector('html[data-boot="ready"]');
await openPanel();
check('impor menambah satu model', afterImport.models.length === before.models.length + 1, String(afterImport.models.length));
const old = afterImport.models.find((m) => m.id === 'm-e2e');
const neu = afterImport.models.find((m) => m.id !== 'm-e2e');
check('model lama tetap ada', !!old);
const oldAsm = (s) => JSON.stringify(s.asms.find((a) => a.modelId === 'm-e2e'));
check('rakitan model lama tidak berubah', oldAsm(before) === oldAsm(afterImport));
check('impor memunculkan konfirmasi pengaturan karakter (v2)', dialogs.some((m) => /pengaturan karakter/i.test(m)), dialogs.join('|'));
const lip = await page.evaluate(async () => {
  const db = await new Promise((res, rej) => { const r = indexedDB.open('vtuber-studio'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const v = await new Promise((res) => { const r = db.transaction('meta').objectStore('meta').get('lipsync.settings'); r.onsuccess = () => res(r.result); });
  db.close();
  return v;
});
check('konfigurasi lip sync dari paket diterapkan', !!lip && typeof (lip.value ?? lip).sensitivity === 'number', JSON.stringify(lip));
const asm = neu && afterImport.asms.find((a) => a.modelId === neu.id);
const rig = neu && afterImport.rigs.find((r) => r.modelId === neu.id);
const srcAsm = before.asms[0];
check('urutan layer + properti pulih', !!asm && JSON.stringify(asm.layers.map((l) => [l.id, l.x, l.y, l.rotation, l.opacity, l.visible])) === JSON.stringify(srcAsm.layers.map((l) => [l.id, l.x, l.y, l.rotation, l.opacity, l.visible])));
check('bone, hirarki, dan binding pulih', !!rig && canon(rig.bones) === canon(before.rigs[0].bones) && canon(rig.bindings) === canon(before.rigs[0].bindings), rig ? `${canon(rig.bones).slice(0, 200)} <> ${canon(before.rigs[0].bones).slice(0, 200)}` : 'tanpa rig');
check('tekstur pulih (ukuran byte sama) dan bagian baru dibuat', afterImport.assets.length === before.assets.length + 1 && afterImport.assets.some((a) => a.id !== 'a-e2e' && a.size === before.assets[0].size) && afterImport.parts.length === before.parts.length + 3);
check('semua layer baru mengacu ke bagian yang ada', !!asm && asm.layers.every((l) => afterImport.parts.some((p) => p.id === l.partId)));

// Berkas rusak -> ditolak dengan pesan jelas, data tidak berubah.
const corrupt = Buffer.from(bytes); corrupt[Math.floor(corrupt.length / 2)] ^= 0xff; corrupt[corrupt.length - 40] ^= 0xff;
fs.writeFileSync('/tmp/e2e-corrupt.vtmodel', corrupt);
fs.writeFileSync('/tmp/e2e-garbage.vtmodel', Buffer.from('ini bukan zip sama sekali'));
for (const [label, f] of [['berkas rusak (byte diubah)', '/tmp/e2e-corrupt.vtmodel'], ['berkas bukan ZIP', '/tmp/e2e-garbage.vtmodel']]) {
  await openPanel();
  const snapA = JSON.stringify(await page.evaluate(SNAP));
  const [ch] = await Promise.all([page.waitForEvent('filechooser', { timeout: 10000 }), page.getByRole('button', { name: 'Impor .vtmodel' }).click()]);
  await ch.setFiles(f);
  await page.waitForFunction(() => document.body.textContent.includes('Impor gagal'), null, { timeout: 15000 }).catch(() => {});
  const msg = await page.evaluate(() => document.body.textContent.match(/Impor gagal[^\n]*?Proyek Anda tidak diubah\./)?.[0] ?? '');
  check(`${label}: ditolak dengan pesan jelas`, /Impor gagal/.test(msg) && /tidak diubah/.test(msg), msg);
  check(`${label}: data proyek tidak berubah`, snapA === JSON.stringify(await page.evaluate(SNAP)));
}
check('aplikasi masih hidup setelah semua impor', await page.locator('nav.ws-toolbar').isVisible());
check('tidak ada error JavaScript/console', errors.length === 0, errors.slice(0, 3).join(' | '));
await browser.close();
console.log(failed ? `\n${failed} pemeriksaan GAGAL` : '\nSemua pemeriksaan lulus');
process.exit(failed ? 1 : 0);
