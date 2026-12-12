# Fase 4: Face & Body Tracking (0.4.0)

## Audit Fase 1–3
Fase 1–3 sudah di-merge dan diuji pengguna. Yang dipakai ulang: shell `workspace`, `createStage`, model rig (`rig.ts`, pose = delta rotasi, batas rotasi), store IndexedDB `meta` (tanpa migrasi), router hash, `icons.ts`.

## Arsitektur
`kamera (CameraManager) → TrackingEngine (satu loop) → Detector (MediaPipe) → extractFeatures → CalibrationSession/normalize → TrackingPipeline (One-Euro, lost/recover, ekspresi) → mapper (RuntimePose) → applyRuntime (non-destruktif) → kanvas`.
- Model dimuat **sebelum** kamera; start dapat dibatalkan; hidden tab → stop; `dispose()` saat meninggalkan halaman.
- Kembali ke netral setelah berhenti memakai `requestAnimationFrame` (bug ditemukan uji browser: callback video tidak terpanggil setelah stream dilepas).
- Detektor tetap di memori selama halaman Lacak terbuka (restart cepat) dan ditutup saat pindah halaman.

## Pustaka dan lisensi
- `@mediapipe/tasks-vision` 0.10.21, Apache-2.0 (WASM disalin dari paket saat build).
- `face_landmarker.task` (3.758.596 B) dan `pose_landmarker_lite.task` (5.777.746 B), Apache-2.0 menurut model card Hugging Face litert-community. `public/models/NOTICE.txt` dan `manifest.json` dibuat oleh `scripts/fetch-tracking-assets.mjs`.
- Tanpa CDN runtime; aset same-origin dan di-cache (CacheFirst `vts-tracking-assets-v1`).

## Hasil tes (jujur)
**Dijalankan di sandbox pengembangan:**
- Tes unit (harness tsx dengan shim vitest, bukan Vitest asli): tracking — features 16, filters 6, calibration 20, expression 10, mapper 25, pipeline 19, engine 29, storage 6; Fase 1–3 — validation 14, geometry 17, slicing 14, history 6, viewport 4, placement 5, assemblyOps 17, listing 8, rig 31, rigTemplates 12. Semua lulus.
- Uji browser Chromium (kamera palsu bawaan Chromium + detektor MediaPipe **palsu** terkendali): 56 pemeriksaan lulus — kamera tidak menyala otomatis, Mulai/Berhenti, kamera benar-benar mati (Berhenti, pindah halaman, tombol kembali, tab tersembunyi), izin ditolak, model gagal (kamera tidak dinyalakan), tracking hilang/pulih, kunci ekspresi manual, avatar bergerak (kepala/mulut/badan), rangka tidak berubah, avatar kembali netral, kalibrasi tersimpan/pulih/reset, pengaturan tersimpan, tanpa data video/landmark di IndexedDB, viewport 360/390/430/1280 tanpa overflow dan target sentuh ≥ 44 px, tanpa error konsol.
- Catatan uji: tahap kalibrasi 5–6 (atas/bawah) tidak tercakup oleh detektor palsu (tanpa kanal pitch); dicakup tes unit. Skala kedip sprite dicakup tes unit mapper (di sprite uji mata tertutup rambut).

**TIDAK diuji:** model/WASM MediaPipe asli (sandbox tanpa jaringan), kamera fisik, GPU delegate, kecepatan/FPS nyata, perangkat Android apa pun (termasuk Galaxy A07), cache offline model dengan Service Worker asli. Jalur `mediapipe.ts` dan `scripts/fetch-tracking-assets.mjs` hanya akan terverifikasi oleh CI (build) dan uji manual Anda.

## Di luar lingkup
Lip-sync audio, pengenalan suara, RTMP/OBS, akun cloud, backend, avatar 3D, Live2D Cubism, rekaman penuh.
