# Changelog

## [Belum dirilis] — Fase 2: Sprite Editor (0.2.0)

### Ditambahkan
- **Slicer** (`#/slicer?aset=ID`): deteksi otomatis berbasis connected-component per pita baris (hemat memori), pengaturan ambang alpha, area minimum, dan jarak gabung; kotak manual (gambar, pindah, ubah ukuran dari sudut), pecah vertikal/horizontal, gabung, rapatkan ke piksel solid, undo/redo, autosave.
- **Manajer bagian** (`#/bagian`): pratinjau, ganti nama, kategori slot, hapus.
- **Rakit karakter** (`#/rakit`): layer dengan geser, rotasi, skala, pivot, urutan, visibilitas, opasitas, kunci, kelompok, perataan, undo/redo, autosave, dan "Susun otomatis" sebagai saran penempatan awal.
- Gestur kanvas: pan satu jari, pinch zoom dua jari, roda mouse; seleksi layer memakai alpha piksel.
- Kategori/slot awal: rambut belakang/depan/samping, kepala, mata, pupil, alis, mulut, leher, dada, perut, pinggang, aksesori, kustom.
- Pustaka: tombol Slicing, ganti nama aset, jumlah bagian per sprite sheet.
- Navigasi bawah menjadi 5 item (tambah Rakit); query hash pada router.

### Diubah
- Skema IndexedDB naik ke v2 (store `parts` dan `assemblies`) dengan migrasi dari v1. Duplikat proyek menyalin bagian dan rakitan dengan id dipetakan ulang; hapus aset/proyek membersihkan bagian dan layer terkait.

### Keterbatasan yang diketahui
- Belum diuji di Android nyata; uji alur dijalankan di Chromium headless dengan viewport ponsel (lihat `docs/FASE-2.md`).
- Bagian yang menempel tidak dipisah otomatis; gunakan Pecah atau gambar manual.
- Fitur "ganti" gambar sprite belum ada.

## Fase 1: Core PWA (0.1.0)

### Ditambahkan
- Scaffold Vite + TypeScript dengan base path GitHub Pages `/Vtuber-mobile/`.
- App shell, router hash, dan empat halaman (Beranda, Proyek, Pustaka, Pengaturan) berbahasa Indonesia.
- Penyimpanan IndexedDB untuk proyek dan aset sprite sheet, termasuk duplikasi dan penghapusan berantai.
- Validasi impor PNG (ukuran file, dimensi, total piksel, estimasi memori, peringatan alpha/gambar besar).
- Service Worker dan manifest PWA (`vite-plugin-pwa`), ikon, dan indikator online/offline.
- Workflow GitHub Actions: `ci.yml` (typecheck, test, build) dan `deploy.yml` (deploy ke GitHub Pages + verifikasi HTTP).
- Dokumentasi: README, `docs/FASE-1.md`, `docs/DEPLOYMENT.md`.

### Diubah
- `docs/SPECIFICATION.md` bagian 4: menghapus opsi "server Python sederhana" agar konsisten dengan keputusan GitHub Pages sebagai satu-satunya target hosting.

### Keterbatasan yang diketahui
- Belum diuji di Android nyata; build dan Vitest asli belum dijalankan di lingkungan penyusun.
- Belum ada `package-lock.json`.
- Fitur setelah Fase 1 (slicing, rigging, tracking, animasi, Live Studio, ekspor) belum ada.
