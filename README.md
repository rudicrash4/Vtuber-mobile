# VTuber Studio Mobile

Studio VTuber 2D berbasis web yang mobile-first, ditujukan terutama untuk browser Android dan PWA. Target hosting final: **GitHub Pages** langsung dari repository ini.

## Status

- **Fase 1 (Core PWA)** — sudah di-merge dan ter-deploy ke GitHub Pages. Detail: [docs/FASE-1.md](docs/FASE-1.md).
- **Fase 2 (Sprite Editor)** — kode sudah ada, diuji di Chromium headless (belum di Android nyata). Detail dan keterbatasan: [docs/FASE-2.md](docs/FASE-2.md).

Sudah ada di kode:
- App shell dan navigasi (Beranda, Proyek, Pustaka, Rakit, Pengaturan), UI Bahasa Indonesia.
- Proyek lokal di IndexedDB: buat, ganti nama, duplikat, hapus, dan pemulihan proyek terakhir.
- Impor sprite sheet PNG dengan validasi (ukuran file, dimensi, total piksel, estimasi memori).
- **Slicer:** deteksi otomatis bagian terpisah, gambar/pindah/ubah ukuran kotak, pecah, gabung, rapatkan, undo/redo, autosave.
- **Manajer bagian:** pratinjau, ganti nama, kategori slot, hapus.
- **Rakit karakter:** layer dengan geser, rotasi, skala, pivot, urutan, visibilitas, opasitas, kunci, kelompok, perataan, dan saran penempatan awal; gestur pan dan pinch zoom.
- Service Worker + manifest PWA dan indikator status online/offline.
- CI (typecheck, unit test, build) dan deploy otomatis ke GitHub Pages.

Belum ada: bone rigging, tracking, animasi, Live Studio, overlay, recording, ekspor/backup. Fitur tersebut belum tersedia di aplikasi dan tidak ditampilkan sebagai tombol palsu.

## Dokumentasi

- [Spesifikasi Produk Lengkap](docs/SPECIFICATION.md)
- [Master Prompt Claude](docs/CLAUDE_MASTER_PROMPT.md)
- [Fase 1: acceptance criteria, hasil tes, checklist Android](docs/FASE-1.md)
- [Fase 2: Sprite Editor, acceptance criteria, hasil tes, checklist Android](docs/FASE-2.md)
- [Deployment ke GitHub Pages](docs/DEPLOYMENT.md)
- [Changelog](CHANGELOG.md)

## Pengembangan

Pengguna tidak perlu memasang apa pun di HP. Build, tes, dan deploy berjalan di GitHub Actions. Untuk pengembang yang memakai komputer:

```bash
npm install
npm run dev        # server pengembangan
npm run lint       # typecheck TypeScript
npm test           # unit test (Vitest)
npm run build      # build statis ke dist/
npm run preview    # pratinjau hasil build
```

Base path default adalah `/Vtuber-mobile/`. Untuk nama repository lain, set `VITE_BASE` (mis. `VITE_BASE=/nama-repo/ npm run build`).

## Prinsip

- Mobile-first dan ringan.
- Pemrosesan kamera/mikrofon lokal setelah izin eksplisit (belum dipakai di Fase 1).
- Tanpa akun, cloud, telemetry, atau backend.
- Tidak mengklaim kompatibilitas fitur yang belum diuji.
- Keputusan produk ada di `docs/SPECIFICATION.md`; asumsi dan hasil uji ditandai terpisah.

## Privasi

Semua proyek dan aset disimpan lokal di browser (IndexedDB). Menghapus data browser atau situs dapat menghapus proyek secara permanen. Tidak ada data yang dikirim ke server.
