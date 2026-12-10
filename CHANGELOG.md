# Changelog

## [Belum dirilis] — Fase 1: Core PWA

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
