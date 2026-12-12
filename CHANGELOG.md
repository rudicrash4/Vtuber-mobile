# Changelog

## [Belum dirilis] — Fase 4: Face & Body Tracking (0.4.0)

### Ditambahkan
- **Halaman Lacak** (`#/lacak`): kamera hanya menyala setelah tombol Mulai; pratinjau, ganti kamera, status izin/kamera/tracking, galat berbahasa Indonesia, kamera mati saat Berhenti, saat pindah halaman, dan saat tab disembunyikan.
- **Face tracking** (MediaPipe Face Landmarker): posisi/rotasi/miring kepala, perkiraan arah pandang, kedip kiri/kanan, bukaan mata, bukaan/lebar mulut dan bentuk (tutup/kecil/sedang/lebar/senyum), ekspresi otomatis atau manual (kunci manual menang atas otomatis).
- **Body tracking** (Pose Landmarker lite): bahu, pinggul (diperkirakan dari bahu bila tidak terlihat), condong dan rotasi badan.
- **Kalibrasi 9 tahap** (disimpan di IndexedDB, tidak wajib, bisa direset), pengaturan sensitivitas kepala/mata/mulut/badan, penghalusan (One-Euro), rentang gerak, mode Langsung/Halus, profil Performa/Seimbang/Kualitas, pemulihan saat tracking hilang.
- Transform **runtime** pada avatar: rangka dan layer pengguna tidak diubah; batas rotasi bone dihormati; kembali ke netral halus saat berhenti.
- Aset MediaPipe (WASM + model, Apache-2.0) diambil saat build dan dilayani dari situs sendiri; cache offline setelah unduhan pertama (`vts-tracking-assets-v1`); tombol "Unduh untuk offline".
- Navigasi bawah 7 item (tambah Lacak). Penyimpanan pengaturan/kalibrasi di store `meta` (tanpa migrasi DB).

### Keterbatasan yang diketahui
- Belum diuji dengan model MediaPipe asli, kamera fisik, maupun Android; uji browser memakai detektor palsu dan kamera palsu Chromium.
- Arah pandang dan ekspresi adalah perkiraan; "merona" hanya manual; tidak ada lip-sync audio; inferensi di thread utama.
- Target FPS profil adalah sasaran, bukan jaminan.

## [Belum dirilis] — Fase 3: Bone Editor + redesain UX editor (0.3.0)

### Ditambahkan
- **Bone Editor** (`#/tulang`): template bawaan (tubuh penuh, tubuh + rambut, setengah badan, kepala saja) yang proporsinya mengikuti kerangka sprite, rig dari nol, tambah bone dengan seret, hapus (anak dipindah ke induk tanpa mengubah pose dunia, atau hapus beserta anak), ganti induk, pivot dan endpoint (koordinat dunia), panjang, rotasi rest, posisi lokal, batas rotasi, pratinjau pose dan animasi uji (tidak disimpan), mapping layer ke bone (otomatis dari kategori, bisa diubah manual), auto-rig sebagai draf.
- Validasi hirarki (id ganda, induk hilang, induk diri sendiri, siklus, angka/batas tidak valid, maks 200 bone) pada setiap perubahan dan pada penyimpanan.
- **Ikon SVG inline** (`src/icons.ts`) menggantikan semua emoji/simbol dekoratif; tes yang memindai sumber agar emoji tidak masuk lagi.
- Komponen UI bersama: `workspace` (shell editor), `ui` (tombol ikon, kolom angka, toolbar daftar), `listing` (pencarian/filter/urutan).
- Navigasi bawah menjadi 6 item (tambah Tulang).

### Diubah
- **Slicer dan Rakit didesain ulang**: kanvas selalu dapat diakses, toolbar bawah tetap, panel bottom sheet yang dapat dibuka/ditutup/diubah tinggi (ponsel) atau panel kiri/tengah/kanan (layar >= 900 px), tanpa scroll halaman tunggal (scroll hanya di dalam daftar/inspector). Daftar bagian dan layer punya thumbnail, pencarian, filter, urutan; layer dapat diurutkan dengan seret pegangan; layer terpilih otomatis terlihat di daftar; status simpan dan Undo/Redo selalu tampak.
- Skema IndexedDB naik ke **v3** (store `rigs`); migrasi dari v2 tidak menyentuh data lama. Duplikat proyek menyalin rig; hapus proyek menghapus rig.
- Beranda: daftar status memakai ikon SVG dan teks fase terbaru.

### Keterbatasan yang diketahui
- Belum diuji di Android nyata; uji alur memakai Chromium headless (lihat `docs/FASE-3.md`).
- Rig kaku (sprite mengikuti bone); mesh deformation/bobot belum ada. Pose pratinjau tidak disimpan.
- Rename/hapus tertentu masih memakai dialog bawaan browser (`prompt`/`confirm`).

## Fase 2: Sprite Editor (0.2.0)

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
