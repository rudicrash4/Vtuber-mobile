// Uji startup di browser nyata (Chromium via Playwright) terhadap hasil build yang disajikan di base URL GitHub Pages.
// Pemakaian: node e2e/startup.mjs <baseUrl> <distDir | -> [--pwa]
//   distDir `-` : situs langsung (mis. GitHub Pages sesudah deploy); index.html diambil lewat HTTP dan pemeriksaan berkas lokal dilewati.
//   --pwa : juga wajibkan sw.js dan manifest.webmanifest ada (build Vite sesungguhnya).
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const [, , baseArg, distDir, ...flags] = process.argv;
if (!baseArg || !distDir) {
  console.error('Pemakaian: node e2e/startup.mjs <baseUrl> <distDir> [--pwa]');
  process.exit(2);
}
const base = baseArg.endsWith('/') ? baseArg : baseArg + '/';
const basePath = new URL(base).pathname;
const results = [];
function check(name, ok, detail = '') {
  results.push(ok);
  console.log(`${ok ? '  PASS' : '  FAIL'} ${name}${!ok && detail ? `  [${detail}]` : ''}`);
}

// ---- 1. Berkas hasil build ----
console.log('== 1. Berkas hasil build');
const live = distDir === '-';
const indexHtml = live ? await (await fetch(base, { cache: 'no-store' })).text() : fs.readFileSync(path.join(distDir, 'index.html'), 'utf8');
const refs = [...indexHtml.matchAll(/(?:src|href)="([^"]+)"/g)].map((m) => m[1]).filter((u) => u.startsWith(basePath));
const moduleSrc = indexHtml.match(/<script[^>]*type="module"[^>]*src="([^"]+)"/)?.[1];
check('index.html memuat skrip modul utama dengan base path benar', !!moduleSrc && moduleSrc.startsWith(basePath), moduleSrc);
check('index.html memuat skrip diagnostik startup', indexHtml.includes('window.__vts') || indexHtml.includes('w.__vts'));
for (const u of live ? [] : refs) {
  const file = path.join(distDir, u.slice(basePath.length));
  check(`berkas ada: ${u.slice(basePath.length)}`, fs.existsSync(file), file);
}
const assetsDir = path.join(distDir, 'assets');
if (!live && fs.existsSync(assetsDir)) {
  const js = fs.readdirSync(assetsDir).filter((f) => f.endsWith('.js'));
  const css = fs.readdirSync(assetsDir).filter((f) => f.endsWith('.css'));
  check('ada JavaScript dan CSS di assets/', js.length > 0 && css.length > 0);
}
if (!live && flags.includes('--pwa')) {
  check('sw.js ada', fs.existsSync(path.join(distDir, 'sw.js')));
  check('manifest.webmanifest ada', fs.existsSync(path.join(distDir, 'manifest.webmanifest')));
}

const browser = await chromium.launch();

async function open(opts = {}, init = '') {
  const ctx = await browser.newContext({ viewport: { width: 360, height: 740 }, ...opts });
  const errors = [];
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error' && !/favicon|apple-touch/.test(m.text())) errors.push(`console: ${m.text()}`);
  });
  await page.addInitScript(`window.__deleted = 0; const _d = indexedDB.deleteDatabase.bind(indexedDB); indexedDB.deleteDatabase = (...a) => { window.__deleted++; return _d(...a); };`);
  if (init) await page.addInitScript(init);
  return { ctx, page, errors };
}
const ready = (page, ms = 20000) => page.waitForSelector('html[data-boot="ready"]', { timeout: ms });
const fail = (page, ms = 15000) => page.waitForSelector('[data-testid="boot-fail"]', { timeout: ms });

console.log('== 2. Startup normal');
{
  const { ctx, page, errors } = await open();
  const reqs = [];
  page.on('response', (r) => reqs.push([r.url(), r.status(), r.headers()['content-type'] ?? '']));
  await page.goto(base);
  let ok = true;
  try { await ready(page); } catch { ok = false; }
  check('startup mencapai status siap', ok);
  check('teks "Memuat aplikasi" sudah hilang', (await page.locator('.boot').count()) === 0);
  check('navigasi bawah tampil', await page.locator('nav.bottom-nav').isVisible());
  check('halaman utama tampil (judul)', (await page.locator('main h1').first().innerText()).includes('VTuber Studio Mobile'));
  check('tidak ada panel gagal', (await page.locator('[data-testid="boot-fail"]').count()) === 0);
  const bad = reqs.filter(([u, s]) => u.startsWith(new URL(base).origin) && s >= 400 && !/favicon/.test(u));
  check('semua berkas yang diminta berstatus < 400', bad.length === 0, JSON.stringify(bad));
  const js = reqs.filter(([u]) => /\.js(\?|$)/.test(u));
  check('JavaScript dilayani dengan content-type JavaScript', js.length > 0 && js.every(([, , t]) => /javascript/.test(t)), JSON.stringify(js.slice(0, 3)));
  const log = await page.evaluate(() => window.__vts.log.join('\n'));
  for (const stage of ['Membuka database…', 'Memeriksa proyek terakhir…', 'Menyiapkan navigasi…', 'Memuat halaman awal…', 'Aplikasi siap.']) {
    check(`log memuat tahap "${stage}"`, log.includes(stage));
  }
  check('tanpa error halaman/konsol', errors.length === 0, errors.join(' | '));
  // muat ulang (Service Worker mungkin sudah aktif)
  await page.waitForTimeout(1500);
  await page.reload();
  let ok2 = true;
  try { await ready(page); } catch { ok2 = false; }
  check('muat ulang: startup tetap siap', ok2);
  check('tidak pernah memanggil deleteDatabase', (await page.evaluate(() => window.__deleted)) === 0);
  await ctx.close();
}

console.log('== 3. Service Worker tidak menghambat');
{
  const { ctx, page, errors } = await open({ serviceWorkers: 'block' });
  await page.goto(base);
  let ok = true;
  try { await ready(page); } catch { ok = false; }
  check('SW diblokir: aplikasi tetap siap', ok);
  check('SW diblokir: tanpa error fatal', errors.filter((e) => !/serviceworker|service worker/i.test(e)).length === 0, errors.join(' | '));
  await ctx.close();
}
{
  const { ctx, page } = await open({}, `navigator.serviceWorker.register = () => Promise.reject(new Error('sw-ditolak-uji')); Object.defineProperty(navigator.serviceWorker, 'register', { value: () => { throw new Error('sw-lempar-uji'); } });`);
  await page.goto(base);
  let ok = true;
  try { await ready(page); } catch { ok = false; }
  check('registrasi SW melempar error: aplikasi tetap siap', ok);
  await ctx.close();
}

console.log('== 4. Kegagalan IndexedDB tampil sebagai error, bukan loading tanpa akhir');
{
  const { ctx, page } = await open({ permissions: ['clipboard-read', 'clipboard-write'] }, `indexedDB.open = () => { throw new DOMException('diblokir uji', 'SecurityError'); };`);
  await page.goto(base);
  let ok = true;
  try { await fail(page); } catch { ok = false; }
  check('IndexedDB melempar: panel gagal tampil', ok);
  if (ok) {
    const text = await page.locator('[data-testid="boot-fail"]').innerText();
    check('panel menyebut tahap "Membuka database"', text.includes('Membuka database'));
    check('panel memuat pesan error asli', text.includes('diblokir uji') || text.includes('SecurityError'));
    check('panel memuat petunjuk bahwa data tidak dihapus', /tidak dihapus/i.test(text));
    check('"Memuat aplikasi" tidak tersisa', (await page.locator('.boot').count()) === 0);
    await page.click('[data-testid="copy-log"]');
    await page.waitForTimeout(300);
    const clip = await page.evaluate(() => navigator.clipboard.readText()).catch(() => '');
    check('Salin Log menyalin laporan ke clipboard', clip.includes('Laporan startup') && clip.includes('Membuka database'), clip.slice(0, 80));
    check('tombol Muat ulang dan Bersihkan cache tersedia', (await page.locator('button:has-text("Muat ulang")').count()) === 1 && (await page.locator('[data-testid="reset-cache"]').count()) === 1);
  }
  check('tidak memanggil deleteDatabase', (await page.evaluate(() => window.__deleted)) === 0);
  await ctx.close();
}
{
  // Skenario nyata: koneksi database versi lama (v3) tetap terbuka di tab lain dan memblokir pembaruan skema.
  const ctx = await browser.newContext({ viewport: { width: 360, height: 740 } });
  const old = await ctx.newPage();
  await old.goto(new URL('icons/icon.svg', base).href);
  await old.evaluate(() => new Promise((res, rej) => {
    const r = indexedDB.open('vtuber-studio', 3);
    r.onupgradeneeded = () => {
      const db = r.result;
      db.createObjectStore('projects', { keyPath: 'id' }).put({ id: 'p-lama', name: 'Proyek Lama', createdAt: 1, updatedAt: 1 });
      const a = db.createObjectStore('assets', { keyPath: 'id' }); a.createIndex('by-project', 'projectId');
      db.createObjectStore('meta', { keyPath: 'key' });
      const pt = db.createObjectStore('parts', { keyPath: 'id' }); pt.createIndex('by-asset', 'assetId'); pt.createIndex('by-project', 'projectId');
      db.createObjectStore('assemblies', { keyPath: 'projectId' });
      db.createObjectStore('rigs', { keyPath: 'projectId' });
    };
    r.onsuccess = () => { window.__oldDb = r.result; res(); }; // sengaja tanpa onversionchange: koneksi lama menahan pembaruan
    r.onerror = () => rej(r.error);
  }));
  const page = await ctx.newPage();
  await page.addInitScript('window.__vtsTimeouts = { db: 1500 };');
  const t0 = Date.now();
  await page.goto(base);
  let ok = true;
  try { await fail(page, 12000); } catch { ok = false; }
  check('database diblokir koneksi lama (macet sungguhan): panel gagal muncul oleh timeout', ok);
  if (ok) {
    const text = await page.locator('[data-testid="boot-fail"]').innerText();
    check('panel menyebut timeout tahap database', /tidak selesai dalam/.test(text) && text.includes('Membuka database'), text.slice(0, 200));
    check('log mencatat bahwa pembaruan tertahan tab lain', /tertahan/.test(text));
    check('panel menjelaskan tab lain/penyimpanan dan data tidak dihapus', /tab/i.test(text) && /tidak dihapus/i.test(text));
    check('timeout cepat (bukan menunggu lama)', Date.now() - t0 < 10000, `${Date.now() - t0} ms`);
  }
  // Pemulihan: setelah koneksi lama ditutup, muat ulang berhasil dan data lama tetap ada setelah migrasi v3 -> v4.
  await old.evaluate(() => window.__oldDb.close());
  await page.reload();
  let ok2 = true;
  try { await ready(page); } catch { ok2 = false; }
  check('setelah koneksi lama ditutup, muat ulang memulihkan aplikasi', ok2);
  const kept = await page.evaluate(() => new Promise((res) => {
    const r = indexedDB.open('vtuber-studio');
    r.onsuccess = () => { const g = r.result.transaction('projects').objectStore('projects').get('p-lama'); g.onsuccess = () => { res({ v: r.result.version, name: g.result && g.result.name }); r.result.close(); }; };
  }));
  check('migrasi v3 -> v4 tidak menghapus proyek lama', kept.name === 'Proyek Lama' && kept.v === 4, JSON.stringify(kept));
  check('tidak memanggil deleteDatabase', (await page.evaluate(() => window.__deleted ?? 0)) === 0);
  await ctx.close();
}

console.log('== 5. Kegagalan memuat/menjalankan JavaScript');
if (moduleSrc) {
  const target = new URL(moduleSrc, base).pathname;
  {
    const { ctx, page } = await open({}, 'window.__vtsWatchdogMs = 2500;');
    await page.route((u) => u.pathname === target, (r) => r.abort());
    await page.goto(base);
    let ok = true;
    try { await fail(page, 12000); } catch { ok = false; }
    check('berkas JS utama gagal dimuat: panel gagal muncul', ok);
    if (ok) {
      const text = await page.locator('[data-testid="boot-fail"]').innerText();
      check('panel menyebut berkas yang gagal dimuat', text.includes(path.basename(target)) || /JavaScript/.test(text));
    }
    await ctx.close();
  }
  {
    const { ctx, page } = await open({}, 'window.__vtsWatchdogMs = 2500;');
    await page.route((u) => u.pathname === target, (r) => r.fulfill({ status: 200, contentType: 'text/javascript', body: 'throw new Error("boom-uji-startup");' }));
    await page.goto(base);
    let ok = true;
    try { await fail(page, 12000); } catch { ok = false; }
    check('JS utama melempar error saat dieksekusi: panel gagal memuat pesannya', ok && (await page.locator('[data-testid="boot-fail"]').innerText()).includes('boom-uji-startup'));
    await ctx.close();
  }
  {
    const { ctx, page } = await open({}, 'window.__vtsWatchdogMs = 2500;');
    await page.route((u) => u.pathname === target, (r) => r.fulfill({ status: 200, contentType: 'text/javascript', body: '/* tidak melakukan apa pun */' }));
    await page.goto(base);
    let ok = true;
    try { await fail(page, 12000); } catch { ok = false; }
    check('JS utama tidak pernah memanggil siap: penjaga waktu menampilkan panel', ok);
    if (ok) check('penjaga memeriksa berkas utama (HTTP 200)', (await page.locator('[data-testid="boot-fail"]').innerText()).includes('HTTP 200'));
    await ctx.close();
  }
}

await browser.close();
const passed = results.filter(Boolean).length;
console.log(`\nHASIL: ${passed}/${results.length} lulus`);
process.exit(passed === results.length ? 0 : 1);
