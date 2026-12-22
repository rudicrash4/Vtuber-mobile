// Uji browser (Chromium/Playwright): lip sync mikrofon di halaman Animasi pada build produksi.
// Mikrofon palsu Chromium (--use-fake-device-for-media-stream) dipakai: ini menguji alur izin, level, dan pelepasan sumber,
// BUKAN kualitas mikrofon sungguhan di Android. Pemakaian: node e2e/mic.mjs <baseUrl>
import { chromium } from 'playwright';
import { SEED, pngBytes } from './lib.mjs';

const base = (process.argv[2] ?? '').replace(/\/?$/, '/');
if (!process.argv[2]) { console.error('Pemakaian: node e2e/mic.mjs <baseUrl>'); process.exit(2); }
let failed = 0;
const check = (name, ok, detail = '') => { if (!ok) failed++; console.log(`${ok ? '  PASS' : '  FAIL'} ${name}${!ok && detail ? `  [${detail}]` : ''}`); };

async function openMouthPanel(page) {
  await page.waitForSelector('html[data-boot="ready"]', { timeout: 20000 });
  // Layar sempit (mode ringkas): tombol toolbar hanya "Pengaturan"; panel dipilih lewat tab di lembar bawah.
  const tab = page.locator('[role="tab"][aria-label="Mulut"]');
  if (!(await tab.isVisible())) {
    const set = page.locator('nav.ws-toolbar [data-panel="__pengaturan"]');
    await set.waitFor({ timeout: 15000 });
    await set.click({ timeout: 10000 });
  }
  await tab.waitFor({ timeout: 15000 });
  if ((await tab.getAttribute('aria-selected')) !== 'true') await tab.click({ timeout: 10000 });
  await page.locator('.mic-panel').waitFor({ timeout: 10000 });
}
async function session(browser, { grant, init }) {
  const ctx = await browser.newContext({ viewport: { width: 360, height: 740 }, permissions: grant ? ['microphone'] : [] });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  if (init) await page.addInitScript(init);
  await page.goto(base);
  await page.waitForSelector('html[data-boot="ready"]', { timeout: 20000 });
  await page.evaluate(SEED, { png: [...pngBytes(120, 90)] });
  await page.goto(base + '#/animasi');
  await page.reload();
  await openMouthPanel(page);
  return { ctx, page, errors };
}
const status = (page) => page.locator('.mic-panel [role="status"]').first().innerText();

const launch = { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] };

console.log('== Mikrofon: izin diberikan (mikrofon palsu)');
{
  const browser = await chromium.launch(launch);
  const { ctx, page, errors } = await session(browser, { grant: true });
  check('mikrofon mati saat halaman dibuka (tidak menyala otomatis)', /Mikrofon mati/.test(await status(page)));
  let asked = await page.evaluate(() => navigator.permissions.query({ name: 'microphone' }).then((p) => p.state).catch(() => 'n/a'));
  await page.getByRole('button', { name: 'Aktifkan mikrofon' }).click();
  await page.waitForFunction(() => /Mikrofon aktif/.test(document.querySelector('.mic-panel')?.textContent ?? ''), null, { timeout: 10000 }).catch(() => {});
  check('status berubah menjadi aktif', /Mikrofon aktif/.test(await status(page)), await status(page));
  check('tombol berganti menjadi Matikan mikrofon', await page.getByRole('button', { name: 'Matikan mikrofon' }).isVisible());
  await page.waitForTimeout(1200);
  const lvl = await page.locator('.mic-panel [aria-label="Level suara"]').getAttribute('aria-valuenow');
  check('indikator level suara hidup (nilai terbaca)', lvl !== null && Number.isFinite(Number(lvl)), String(lvl));
  await page.getByRole('button', { name: 'Matikan mikrofon' }).click();
  check('dimatikan: status kembali mati', /Mikrofon mati/.test(await status(page)), await status(page));
  check('tombol kembali Aktifkan mikrofon', await page.getByRole('button', { name: 'Aktifkan mikrofon' }).isVisible());
  // tes mikrofon: menyalakan sementara, lalu mematikan lagi
  await page.getByRole('button', { name: /Tes mikrofon/ }).click();
  await page.waitForFunction(() => /Puncak \d+%/.test(document.querySelector('.mic-panel')?.textContent ?? ''), null, { timeout: 15000 }).catch(() => {});
  check('tes mikrofon menampilkan hasil', /Puncak \d+%/.test(await page.locator('.mic-panel').innerText()));
  check('setelah tes, mikrofon dimatikan lagi', /Mikrofon mati/.test(await status(page)), await status(page));
  // pengaturan tersimpan
  await page.locator('.mic-panel input[aria-label="Sensitivitas"]').fill('2');
  await page.waitForTimeout(900);
  await page.reload();
  await openMouthPanel(page);
  const sens = await page.locator('.mic-panel input[aria-label="Sensitivitas"]').inputValue();
  check('sensitivitas tersimpan setelah muat ulang', Number(sens) === 2, sens);
  check('mikrofon tetap mati setelah muat ulang', /Mikrofon mati/.test(await status(page)));
  check('tidak ada error JavaScript', errors.length === 0, errors.join('|'));
  await ctx.close();
  await browser.close();
}

console.log('== Mikrofon: izin ditolak');
{
  const browser = await chromium.launch({ args: ['--use-fake-device-for-media-stream'] }); // tanpa fake-ui: izin tidak diberikan
  const { ctx, page, errors } = await session(browser, { grant: false, init: () => {
    const orig = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async (c) => { if (c && c.audio) { const e = new Error('ditolak'); e.name = 'NotAllowedError'; throw e; } return orig(c); };
  } });
  await page.getByRole('button', { name: 'Aktifkan mikrofon' }).click();
  await page.waitForFunction(() => /Izin mikrofon ditolak/.test(document.querySelector('.mic-panel')?.textContent ?? ''), null, { timeout: 10000 }).catch(() => {});
  check('izin ditolak: pesan jelas tampil', /Izin mikrofon ditolak/.test(await page.locator('.mic-panel').innerText()));
  check('aplikasi tetap berfungsi (toolbar terlihat)', await page.locator('nav.ws-toolbar').isVisible());
  check('tombol bisa dicoba lagi', await page.getByRole('button', { name: 'Aktifkan mikrofon' }).isEnabled());
  check('tidak ada error JavaScript', errors.length === 0, errors.join('|'));
  await ctx.close();
  await browser.close();
}

console.log('== Mikrofon: perangkat tanpa mikrofon / tanpa dukungan');
{
  const browser = await chromium.launch();
  const { ctx, page, errors } = await session(browser, { grant: false, init: () => {
    Object.defineProperty(navigator, 'mediaDevices', { value: undefined, configurable: true });
  } });
  const txt = await page.locator('.mic-panel').innerText();
  check('tanpa dukungan: pesan jelas dan tombol nonaktif', /tidak mendukung mikrofon/i.test(txt) && (await page.getByRole('button', { name: 'Aktifkan mikrofon' }).isDisabled()), txt.slice(0, 200));
  check('panel mulut lain tetap bisa dipakai (pilihan bentuk mulut)', await page.getByRole('button', { name: 'Senyum' }).first().isVisible());
  check('tidak ada error JavaScript', errors.length === 0, errors.join('|'));
  await ctx.close();
  await browser.close();
}

console.log('== Mikrofon: tidak ada mikrofon (NotFoundError)');
{
  const browser = await chromium.launch();
  const { ctx, page, errors } = await session(browser, { grant: false, init: () => {
    navigator.mediaDevices.getUserMedia = async () => { const e = new Error('x'); e.name = 'NotFoundError'; throw e; };
  } });
  await page.getByRole('button', { name: 'Aktifkan mikrofon' }).click();
  await page.waitForFunction(() => /Mikrofon tidak ditemukan/.test(document.querySelector('.mic-panel')?.textContent ?? ''), null, { timeout: 10000 }).catch(() => {});
  check('mikrofon tidak ditemukan: pesan jelas', /Mikrofon tidak ditemukan/.test(await page.locator('.mic-panel').innerText()));
  check('tidak ada error JavaScript', errors.length === 0, errors.join('|'));
  await ctx.close();
  await browser.close();
}

console.log(failed ? `\n${failed} pemeriksaan GAGAL` : '\nSemua pemeriksaan lulus');
process.exit(failed ? 1 : 0);
