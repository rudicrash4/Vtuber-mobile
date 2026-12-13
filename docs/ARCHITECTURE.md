# Arsitektur (Fase 5.1)

Status: **terimplementasi dan dijaga oleh tes** (`src/architecture.test.ts`). Produk tetap Web App/PWA di GitHub Pages. Tidak ada kode Android Native.

## 1. Lapisan dan struktur modul
```
src/
  core/                 Core Engine: murni, tanpa DOM, dapat diuji tanpa UI
    model.ts project.ts rig.ts rigTemplates.ts autoRig.ts geometry.ts placement.ts
    assemblyOps.ts history.ts slicing.ts validation.ts categories.ts viewport.ts
    animation/          engine, blend, physics, runtime, scheduler (logika), clips, settings, types
    tracking/           pipeline, mapper, features, filters, calibration, expression, settings, types,
                        engine (siklus kamera+detektor), camera (CameraManager), detector, detectorManager, timings
  platform/
    ports.ts            KONTRAK platform (tipe saja): MetaStore, CameraSource, VideoSurface, FilePort, RuntimeCapabilities
    web/                implementasi Web: camera, env (rAF/visibilitas), capabilities, files, mediapipe, assets, detectors
  storage/              db.ts (IndexedDB), animationStore.ts, trackingStore.ts
  views/ workspace.ts ui.ts dom.ts sheet.ts canvasKit.ts gestures.ts router.ts main.ts ...   Lapisan UI
```
| Lapisan | Tanggung jawab | Tidak boleh |
|---|---|---|
| Core | model karakter, hierarki bone, rigging, scheduler/animasi, physics, pemetaan tracking, ekspresi, status runtime, logika siklus kamera/detektor | DOM, `window`, `navigator`, `fetch`, IndexedDB, mengimpor UI/storage/platform web |
| Platform ports | kontrak kemampuan perangkat | mengimpor apa pun |
| Platform web | implementasi Web API dari kontrak | bergantung pada halaman/workspace tertentu |
| Storage | IndexedDB, data proyek, autosave per halaman, kunci meta | bergantung pada UI atau platform web |
| UI | render, input, navigasi, panel, status engine | menghitung rigging, physics, atau tracking (itu di core) |

## 2. Aturan ketergantungan (ditegakkan oleh tes)
1. UI boleh memakai Core, Storage, Platform.
2. Core hanya boleh mengimpor Core dan `platform/ports` (tipe).
3. Core tidak mengakses DOM secara langsung (tes memindai `document`, `window`, `navigator`, `fetch`, `indexedDB`, `requestAnimationFrame`, `HTMLVideoElement`, dst.).
4. `platform/ports.ts` tidak mengimpor apa pun.
5. `platform/web` tidak bergantung pada workspace atau halaman.
6. Storage tidak bergantung pada UI maupun platform web.
7. Komunikasi antarlapisan lewat kontrak: Core menerima ports lewat konstruktor (mis. `TrackingEngine(camera, pipeline, video, detectors, env)`, `FrameScheduler(env, ...)`, `CameraManager(source)`).
Berkas `*.test.ts` dikecualikan dari aturan (tes boleh merakit implementasi web).

## 3. Storage
- `Store` (IndexedDB, DB `vtuber-studio`, **versi 3, tidak berubah di 5.1 sehingga tidak ada migrasi**) mengimplementasikan `MetaStore`.
- Store: `projects`, `assets` (byte PNG asli, `ArrayBuffer`), `parts`, `assemblies`, `rigs`, `meta`.
- Kunci meta (dijaga tes agar tidak berganti): `tracking.settings`, `tracking.calibration`, `animation.settings.<projectId>`, `animation.presets`, serta proyek aktif.
- Autosave: tertunda (debounce), tidak per frame; data runtime (landmark/video/pose frame) tidak pernah disimpan.
- Tipe data proyek dan aturan murni (`Project`, `SpriteAsset`, `pruneAssembly`, batas) ada di `core/project.ts`; `storage/db.ts` mengekspor ulang agar impor lama tetap berlaku.

## 4. Asset dan identitas (audit)
- Asset, bagian, dan assembly memakai `crypto.randomUUID()`; bagian merujuk `assetId`, layer merujuk `partId`. Tidak ada referensi ke URL sementara; `blob:` URL hanya dibuat untuk pratinjau UI dan dicabut saat halaman ditinggalkan.
- Menggandakan proyek memetakan ulang semua id (asset/part) agar salinan berdiri sendiri.
- Impor PNG divalidasi (`core/validation.ts`: tipe, ukuran, dimensi, dekode) sebelum disimpan; sumber tidak diubah.
- Belum ada: paket ekspor/impor proyek. Aset belum dapat dipindahkan antar-perangkat selain lewat format di bagian 5 (rencana Fase 7).

## 5. Format proyek (`.vtproj`, `.vtavatar`): usulan, BELUM diimplementasikan
Format belum stabil, jadi hanya didokumentasikan; tidak ada perubahan format yang bersifat breaking. Usulan agar bisa dibaca runtime web dan Android:
- Wadah: ZIP (`.vtproj`), isi `manifest.json` + `project.json` + `assets/<assetId>.png`.
- `manifest.json`: `{ "format": "vtproj", "formatVersion": 1, "appVersion": "0.6.0", "createdAt": ISO, "project": {id,name} }`.
- `project.json`: `parts[]`, `assemblies[]`, `rigs[]`, `animation` (pengaturan per proyek + preset kustom), semua rujukan dengan id yang sama seperti di IndexedDB; tidak ada URL, tidak ada kode.
- `.vtavatar` = subset hanya-baca (aset + parts + assembly + rig) untuk dibagikan.
- Aturan: `formatVersion` naik bila struktur berubah; pembaca menolak versi lebih baru dengan pesan jelas dan memigrasi versi lebih lama; impor tidak pernah mengeksekusi skrip; semua nilai disanitasi (pola `sanitize*` yang sudah ada).
- Pemetaan ke data sekarang: 1:1 dengan store `assets/parts/assemblies/rigs`, sehingga tidak diperlukan migrasi DB untuk menerapkannya.

## 6. Siap dan belum untuk porting Android Native
Siap (murni, tanpa DOM, teruji unit): model karakter, rig/bone/hierarki, `computeWorld`/`applyPose`, animasi dan blending, physics, pemetaan tracking, pipeline (filter, kalibrasi, ekspresi), scheduler (logika), logika siklus kamera/detektor, aturan data proyek. Kontrak `ports.ts` menetapkan batasnya.
Belum (perlu implementasi native): `CameraSource` Android, detektor (MediaPipe Android), penyimpanan (Room/SQLite pengganti IndexedDB), `FilePort`, rendering canvas (`canvasKit`/draw loop masih Canvas 2D), UI. Tidak ada klaim bahwa porting sudah dilakukan.

## 7. Model, Pustaka aset, dan Character Runtime (Fase 6)
- **Asset Library** = `assets` + `parts` per proyek (sumber bersama, tidak terikat model). **Model Assembly** = `models` + `model_assemblies` + `model_rigs` (per `modelId`). **Character Runtime** (`AvatarRuntime`) menerima rakitan + rig model aktif; ia tidak tahu soal pustaka.
- Kontrak: layer merujuk `partId`; bagian merujuk `assetId`. Penghapusan bagian/aset memangkas layer dan ikatan di semua model (`pruneModels`).
- Kode murni di `core/models.ts` (aturan nama, batas, salin, pengelompokan per sheet), `core/selection.ts` (pilih bergilir, snap), `core/rig.ts#canReparent`.
- Migrasi: `Store.ensureModels` (transaksi tunggal, idempoten) menyalin rakitan/rig lama ke "Model 1".
- **Usulan `.vtproj` multi-model** (belum diimplementasikan): `project.json` memuat `models: [{id,name,assembly,rig}]`, `assets/<assetId>.png` tunggal dirujuk semua model; `formatVersion` naik ke 2 dengan pembaca yang menerima versi 1 (satu model).
- Android Native / Floating Avatar nanti memakai `core/` yang sama lewat adapter platform; belum ada kode overlay.
