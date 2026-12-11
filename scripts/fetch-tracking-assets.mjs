// Menyiapkan aset tracking untuk build: menyalin WASM MediaPipe dari paket npm dan mengunduh model
// (.task) dari sumber resmi, lalu menulis manifest (ukuran + sha256). Hasil ditaruh di public/ dan
// ikut ter-deploy ke GitHub Pages (same-origin, tanpa CDN). Berkas hasil tidak di-commit.
//
// SKIP_TRACKING_ASSETS=1 melewati langkah ini (mis. di lingkungan tanpa internet); situs tetap
// berjalan dan aplikasi menampilkan pesan jelas bahwa aset tracking tidak tersedia.

import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const pub = join(root, 'public');
const wasmOut = join(pub, 'mediapipe', 'wasm');
const modelOut = join(pub, 'models');

if (process.env.SKIP_TRACKING_ASSETS === '1') {
  console.log('[tracking-assets] dilewati (SKIP_TRACKING_ASSETS=1)');
  process.exit(0);
}

const pkgDir = join(root, 'node_modules', '@mediapipe', 'tasks-vision');
if (!existsSync(join(pkgDir, 'package.json'))) {
  console.error('[tracking-assets] @mediapipe/tasks-vision belum terpasang. Jalankan npm install.');
  process.exit(1);
}
const pkg = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8'));

// Sumber model: repositori litert-community di Hugging Face (lisensi Apache-2.0, sesuai model card).
// Ukuran acuan dari model card; toleransi 25% agar pembaruan kecil tidak menggagalkan build.
const MODELS = [
  {
    id: 'face',
    file: 'face_landmarker.task',
    url: 'https://huggingface.co/litert-community/MediaPipe-FaceLandmarker/resolve/main/face_landmarker.task',
    approx: 3758596,
    license: 'Apache-2.0',
  },
  {
    id: 'pose',
    file: 'pose_landmarker_lite.task',
    url: 'https://huggingface.co/litert-community/MediaPipe-PoseLandmarker-Lite/resolve/main/pose_landmarker_lite.task',
    approx: 5777746,
    license: 'Apache-2.0',
  },
];

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

async function download(url) {
  let last;
  for (let i = 1; i <= 4; i++) {
    try {
      const res = await fetch(url, { redirect: 'follow' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return Buffer.from(await res.arrayBuffer());
    } catch (e) {
      last = e;
      console.warn(`[tracking-assets] unduhan gagal (${i}/4): ${e.message}`);
      await new Promise((r) => setTimeout(r, 2000 * i));
    }
  }
  throw last;
}

mkdirSync(wasmOut, { recursive: true });
mkdirSync(modelOut, { recursive: true });

const files = [];

// 1) WASM + loader dari paket npm (versi terkunci di package.json)
cpSync(join(pkgDir, 'wasm'), wasmOut, { recursive: true });
for (const name of readdirSync(wasmOut).sort()) {
  const p = join(wasmOut, name);
  if (!statSync(p).isFile()) continue;
  files.push({ path: `mediapipe/wasm/${name}`, kind: 'wasm', bytes: statSync(p).size, sha256: sha256(readFileSync(p)), license: 'Apache-2.0', source: `@mediapipe/tasks-vision@${pkg.version}` });
}
if (!files.some((f) => f.path.endsWith('.wasm'))) {
  console.error('[tracking-assets] tidak ada berkas .wasm di paket @mediapipe/tasks-vision');
  process.exit(1);
}

// 2) Model
for (const m of MODELS) {
  const dest = join(modelOut, m.file);
  let buf = existsSync(dest) ? readFileSync(dest) : null;
  if (!buf || Math.abs(buf.length - m.approx) > m.approx * 0.25) {
    console.log(`[tracking-assets] mengunduh ${m.file} ...`);
    buf = await download(m.url);
    writeFileSync(dest, buf);
  }
  if (buf.length < m.approx * 0.75 || buf.length > m.approx * 1.25 || buf[0] === 0x3c) {
    console.error(`[tracking-assets] ${m.file} tidak valid (ukuran ${buf.length}, acuan ${m.approx}).`);
    process.exit(1);
  }
  files.push({ path: `models/${m.file}`, kind: 'model', id: m.id, bytes: buf.length, sha256: sha256(buf), license: m.license, source: m.url });
}

const manifest = { version: 1, mediapipeVersion: pkg.version, files };
writeFileSync(join(modelOut, 'manifest.json'), JSON.stringify(manifest, null, 2));
writeFileSync(
  join(modelOut, 'NOTICE.txt'),
  `Aset tracking pihak ketiga (Apache License 2.0):\n- @mediapipe/tasks-vision ${pkg.version} (Google LLC)\n- face_landmarker.task, pose_landmarker_lite.task (Google LLC; litert-community)\nLisensi: https://www.apache.org/licenses/LICENSE-2.0\n`,
);
const total = files.reduce((s, f) => s + f.bytes, 0);
console.log(`[tracking-assets] siap: ${files.length} berkas, ${(total / 1048576).toFixed(1)} MiB (MediaPipe ${pkg.version})`);
for (const f of files) console.log(`  ${f.path}  ${f.bytes}  ${f.sha256.slice(0, 12)}`);
