# VTuber Studio Mobile

Studio VTuber 2D berbasis web yang mobile-first, ditujukan terutama untuk browser Android dan PWA. Target hosting final: **GitHub Pages** langsung dari repository ini.

## Status

- **Fase 1 (Core PWA)** — sudah di-merge dan ter-deploy ke GitHub Pages. Detail: [docs/FASE-1.md](docs/FASE-1.md).
- **Fase 2 (Sprite Editor)** — sudah di-merge. Detail: [docs/FASE-2.md](docs/FASE-2.md).
- **Fase 3 (Bone Editor) + redesain UX editor + ikon SVG (0.3.0)** — sudah di-merge dan diuji pengguna. Detail: [docs/FASE-3.md](docs/FASE-3.md).
- **Fase 4 (Face & Body Tracking, 0.4.0)** — sudah di-merge dan dicoba pengguna di Android (laporan pengguna: kamera tracking sekitar 11 FPS, gerak model tetap mulus). Detail: [docs/FASE-4.md](docs/FASE-4.md) dan [panduan tracking](docs/TRACKING.md).
- **Fase 5 (Animation & Physics, 0.5.0)** — sudah di-merge. Diuji di Chromium headless (detektor dan kamera palsu) dan tes unit; **belum diuji di Android fisik dengan model MediaPipe asli**. Detail: [docs/FASE-5.md](docs/FASE-5.md) dan [arsitektur animasi](docs/ANIMATION.md).
- **Fase 5.1 (UX mobile, startup kamera, arsitektur, 0.5.1)** — di PR, menunggu review. Detail: [docs/FASE-5.1.md](docs/FASE-5.1.md), [ARCHITECTURE](docs/ARCHITECTURE.md), [PLATFORM-ADAPTERS](docs/PLATFORM-ADAPTERS.md), [CAMERA-LIFECYCLE](docs/CAMERA-LIFECYCLE.md)
- **Fase 6 (Multi-model, Pustaka aset, Gizmo, Bone Editor, perbaikan tracking, 0.6.0)** — di PR, menunggu review. Detail: [docs/FASE-6.md](docs/FASE-6.md). Diuji di tes unit dan Chromium headless; **belum diuji di Android fisik**.
- **Fase 6.4 (0.6.5)** — di PR, menunggu review: mulut multi-tekstur, lip sync mikrofon, Hair Rig, pupil/alis, `.vtmodel` v2. Lihat [docs/FASE-6.4.md](docs/FASE-6.4.md). **Belum diuji di Android fisik.**
- **Fase 6.3 (0.6.4)** — di PR, menunggu review: tracking lebih stabil, Eye/Head Rig, kedip otomatis dan tracking terpisah, ekspor/impor `.vtmodel`. Detail: [docs/FASE-6.3-RIG.md](docs/FASE-6.3-RIG.md) dan [docs/VTMODEL.md](docs/VTMODEL.md). Diuji unit + Chromium headless; **belum diuji di Android fisik**, FPS perangkat belum diukur.
- **0.6.3** — diagnostik startup (tahap, log error, Salin Log), startup tahan gagal, uji browser otomatis; lihat CHANGELOG. Penyebab macet "Memuat aplikasi" pada 0.6.2 belum direproduksi; log dari perangkat akan memastikannya.
- **Fase 6.2 (0.6.2)** — perbaikan scroll panel Bagian di Rakit dan PSD sebagai satu aset karakter; detail di [docs/FASE-6.2-PSD-LAYERED.md](docs/FASE-6.2-PSD-LAYERED.md); belum diuji di Android fisik.
- **Fase 6.1 (Impor PSD ke Pustaka, 0.6.1)** — sudah di-merge. Detail: [docs/FASE-6.1-PSD-IMPORT.md](docs/FASE-6.1-PSD-IMPORT.md). Diuji di tes unit dan Chromium headless; **belum diuji di Android fisik**. Memakai library [ag-psd](https://github.com/Agamnentzar/ag-psd) (MIT); lihat catatan lisensi di dokumen fase.


Sudah ada di kode:
- App shell dan navigasi (Beranda, Proyek, Pustaka, Rakit, Tulang, Lacak, Animasi, Pengaturan), UI Bahasa Indonesia.
- Proyek lokal di IndexedDB: buat, ganti nama, duplikat, hapus, dan pemulihan proyek terakhir.
- Impor sprite sheet PNG dengan validasi (ukuran file, dimensi, total piksel, estimasi memori).
- **Impor PSD (0.6.1–0.6.2):** tombol "Impor PSD" di Pustaka; daftar layer berhirarki, pilih layer, ganti nama/kategori, pratinjau. Satu PSD = satu kartu aset dengan pratinjau komposisi dokumen; "Tambah ke Rakitan" memasukkan semua layer pada posisi, urutan, opacity, visibilitas, dan grup PSD (tiap layer tetap bagian terpisah untuk rigging). PSD saja (bukan PSB). Efek/mask/blend/clipping/teks/vektor tidak diterapkan (ada peringatan).
- **Slicer:** deteksi otomatis bagian terpisah, gambar/pindah/ubah ukuran kotak, pecah, gabung, rapatkan, undo/redo, autosave.
- **Manajer bagian:** pratinjau, ganti nama, kategori slot, hapus.
- **Rakit karakter:** layer dengan geser, rotasi, skala, pivot, urutan, visibilitas, opasitas, kunci, kelompok, perataan, dan saran penempatan awal; gestur pan dan pinch zoom.
- **Editor canvas-first** (Slicer, Rakit, Tulang): kanvas selalu terlihat, toolbar bawah tetap, panel bottom sheet yang dapat dibuka/ditutup/diubah tingginya (ponsel) atau kolom kiri-kanan (layar lebar), daftar dengan thumbnail, pencarian, filter, dan urutan.
- **Ikon SVG inline** di seluruh UI (tanpa emoji dan tanpa CDN ikon).
- **Bone Editor (Fase 3):** template rangka bawaan, rig dari nol, hirarki induk-anak tervalidasi, pivot/endpoint, rotasi dan batas rotasi, auto-rig draf dari kategori sprite, mapping layer ke bone yang bisa diperbaiki manual, pratinjau pose dan animasi uji, autosave (IndexedDB v3).
- **Face & Body Tracking (Fase 4):** kamera lokal (hanya setelah tombol Mulai), MediaPipe Face/Pose Landmarker dilayani dari situs sendiri, kepala/mata/mulut/ekspresi/badan menggerakkan avatar lewat transform runtime (rangka tidak diubah), kalibrasi 9 tahap, mode Langsung/Halus, profil performa, pemulihan saat tracking hilang. Tanpa backend dan tanpa unggah video.
- **Animasi & Physics (Fase 5):** halaman `#/animasi` dengan preset (idle, napas, kedip, senang, terkejut, sedih, preset kustom), ekspresi dan bentuk mulut (otomatis/manual/kunci), physics rambut dan aksesori pada bone, profil performa, panel metrik nyata. Runtime tunggal dengan satu scheduler; avatar tetap mulus saat tracking hanya ~11 FPS karena interpolasi berdasarkan waktu.
- Service Worker + manifest PWA dan indikator status online/offline.
- CI (typecheck, unit test, build) dan deploy otomatis ke GitHub Pages.

Belum ada: animasi, Live Studio, overlay, recording, ekspor/backup. Fitur tersebut belum tersedia di aplikasi dan tidak ditampilkan sebagai tombol palsu.

## Dokumentasi

- [Spesifikasi Produk Lengkap](docs/SPECIFICATION.md)
- [Master Prompt Claude](docs/CLAUDE_MASTER_PROMPT.md)
- [Fase 1: acceptance criteria, hasil tes, checklist Android](docs/FASE-1.md)
- [Fase 2: Sprite Editor, acceptance criteria, hasil tes, checklist Android](docs/FASE-2.md)
- [Fase 3: Bone Editor, redesain UX, ikon SVG, hasil tes, checklist Android](docs/FASE-3.md)
- [Fase 4: Face & Body Tracking, arsitektur, hasil tes, checklist Android](docs/FASE-4.md)
- [Fase 5: Animation & Physics, hasil tes, checklist Android](docs/FASE-5.md)
- [Arsitektur Animation Engine dan Physics](docs/ANIMATION.md)
- [Panduan Face & Body Tracking (pengguna)](docs/TRACKING.md)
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
