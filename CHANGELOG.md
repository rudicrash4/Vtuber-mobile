# Changelog

## [0.6.5] — Mulut multi-tekstur, lip sync mikrofon, Hair Rig, pupil/alis, .vtmodel v2

Rincian: `docs/FASE-6.4.md`, `docs/VTMODEL.md`.

- Mouth Multi-Texture: slot Sedih dan vokal A/I/U/E/O opsional, fallback ke bentuk terdekat, crossfade tanpa berkedip.
- Lip sync mikrofon lokal (level suara saja): tombol aktif/mati, level langsung, tes, sensitivitas, ambang derau, respons; izin hanya saat diaktifkan; sumber dilepas saat dimatikan/keluar/latar belakang. Adapter `AudioInputSource` + `core/audio`.
- Hair Rig: kekuatan per kelompok rambut, ikatan otomatis rambut tak terikat ke bone sekelompok/kepala.
- Pupil: pegas teredam kritis + gerakan mikro; slider tanggap dan mikro.
- Alis: kiri/kanan mandiri (browTilt), opsi mandiri.
- `.vtmodel` versi 2: `config.json` (rig, mulut, ekspresi, physics rambut, lip sync) dengan sanitasi dan migrasi; paket v1 tetap dapat diimpor.
- Uji: unit baru (mulut, lipSync, mic, pupil, physics, vtmodel config), e2e `e2e/mic.mjs`, `e2e/vtmodel.mjs` diperluas.
- Batasan: belum diuji di Android fisik; vokal hanya manual; bukan deformasi mesh.

## [0.6.4] — Stabilisasi tracking, Eye/Head Rig, kedip, dan model .vtmodel

Rincian penyebab dan parameter: `docs/FASE-6.3-RIG.md`; format paket: `docs/VTMODEL.md`.

### Tracking
- Penstabil per kanal (zona mati lunak, pita tahan, batas laju) + slider **Stabilitas**; One Euro disetel agar efektif pada 5–12 FPS; posisi kepala dari pusat wajah (bukan hidung); rampa saat wajah pulih; smoothing default 0,55 → 0,65.
- Pose MediaPipe adaptif: frekuensinya dibatasi agar biayanya ≲25% waktu (FPS wajah tidak jatuh di HP lambat).

### Rig
- Face Rig hirarkis (`faceRig.ts`): Eye X/Y, Open, Squint, Smile, Angle, Pupil Size, Brow + Angle; pupil di koordinat lokal mata dan dibatasi geometri mata; paralaks 2.5D kepala (Head X/Y/Z dengan batas dan deformasi ringan).
- `BlinkController`: kedip otomatis dan kedip tracking terpisah (histeresis, tanpa kedip palsu saat wajah hilang, tidak macet tertutup); kecepatan dan pratinjau kedip.
- Ekspresi multi-parameter dengan transisi halus.

### Model
- **Ekspor/Impor `.vtmodel`** di halaman Rakit: ZIP tervalidasi (batas ukuran, anti path traversal, CRC, versi + migrasi), impor atomik sebagai model baru; gagal tidak mengubah data.

### Pembersihan
- Dihapus: kedip otomatis lama di `AnimationEngine` (digantikan `BlinkController`; parameter `random`/`clock`), `findNode` (psd/tree), `childrenOf` (rig) — tanpa rujukan.

### Uji
- Unit baru: stabilitas, kedip, face rig, vtmodel (zip/format), penyimpanan (`db.vtmodel.test.ts`, CI); browser: `e2e/vtmodel.mjs` di CI.

### Batasan
- Belum diuji di Galaxy A07 / Android 16 fisik; FPS perangkat belum diukur; CI hijau bukan bukti berjalan di Android.
- Bukan deformasi mesh; hasil bergantung pemisahan layer PSD.

## [0.6.3] — Diagnostik startup dan startup yang tahan gagal

Laporan: situs GitHub Pages versi 0.6.2 berhenti pada tulisan "Memuat aplikasi" (juga di Incognito/browser lain).

### Status diagnosis (jujur)
- **Penyebab pasti belum dapat direproduksi di lingkungan pengembangan** (Pages dan registry npm tidak dapat diakses dari sini; build Vite sesungguhnya tidak bisa dijalankan). Yang sudah dibuktikan: build produksi (minify, code splitting, base `/Vtuber-mobile/`, `idb` asli, `ag-psd`) membuka aplikasi sampai siap di Chromium; tidak ada siklus impor; tidak ada akses API browser pada tingkat modul; migrasi DB v3 → v4 dan pembuatan DB baru normal; semua berkas rujukan `index.html` ada.
- Karena itu perubahan ini membuat kegagalan startup **terlihat dan terlaporkan**: pada perangkat yang bermasalah, layar kini menampilkan tahap yang gagal, error asli beserta stack, dan tombol Salin Log, sehingga penyebab sebenarnya dapat dipastikan dari log tersebut.

### Ditambahkan
- Skrip diagnostik inline di `index.html` (klasik, tidak bergantung bundel): mencatat tahap startup, `window.error`, kegagalan memuat `<script>`, `unhandledrejection`; menampilkan panel gagal dengan tahap, error, stack, info lingkungan, tombol **Salin Log**, **Muat ulang**, dan **Bersihkan cache aplikasi** (hanya Service Worker dan Cache Storage; IndexedDB/proyek tidak disentuh).
- Penjaga waktu 20 detik: bila belum siap, memeriksa berkas JS utama (HTTP status dan content-type) lalu menampilkan panel, tidak lagi diam pada "Memuat aplikasi".
- `main.ts` bertahap dengan status: Memuat JavaScript, Membuka database, Memeriksa proyek terakhir, Menyiapkan navigasi, Memuat halaman awal, Aplikasi siap. Tiap tahap berbatas waktu (database 10 dtk, halaman awal 15 dtk).
- `Store.open` menerima hook `blocked`/`blocking`/`terminated`: pembaruan skema yang tertahan tab lain dicatat, dan tab yang menahan menutup koneksinya agar tab baru tidak macet. Tidak ada data yang dihapus.
- Pendaftaran Service Worker dipindah ke sesudah aplikasi siap dan dibungkus try/catch: kegagalan SW tidak menghalangi aplikasi.
- Kegagalan memulihkan proyek terakhir tidak lagi fatal (dicatat sebagai peringatan).
- `src/core/boot.ts` (+ tes): `withTimeout`, `describeError`, `formatReport`, `dbFailureHint`.
- **Uji browser otomatis** `e2e/startup.mjs` (Playwright/Chromium), dijalankan di CI terhadap build Vite (`vite preview`, base `/Vtuber-mobile/`) dan di workflow Deploy terhadap situs Pages yang baru ter-deploy: berkas build ada, JS/CSS dilayani benar, startup mencapai "siap", halaman utama tampil, tanpa error konsol; SW diblokir atau registrasi SW melempar error tetap siap; IndexedDB melempar error, IndexedDB macet karena koneksi versi lama (skenario nyata), JS utama gagal dimuat, JS melempar error, dan JS yang tidak pernah memanggil siap semuanya menampilkan panel gagal + Salin Log; migrasi v3 → v4 tidak menghapus proyek lama.

### Batasan
- Belum diuji di Samsung Galaxy A07 / Android 16 fisik; uji browser di CI memakai Chromium desktop.
- Pembaruan versi: bila tab lama masih terbuka dengan versi database lebih lama, tab baru menunggu sampai batas waktu, lalu panel menjelaskan agar tab lama ditutup.

## [0.6.2] — Perbaikan scroll Rakit dan PSD sebagai satu aset karakter

### Diperbaiki
- **Scroll daftar bagian di Rakit (HP):** header panel (pemilih model, pencarian, tombol pilih-banyak, filter) memakan hampir seluruh tinggi bottom sheet sehingga area gulir hanya ±39 px pada 360×640. Kini hanya bilah cari yang tetap; pemilih model dan alat pilih-banyak ikut menggulir di dalam daftar; area filter dibatasi 45% tinggi panel; `touch-action: pan-y` pada area gulir. Pada HP landscape pendek (lebar ≥ 640 px, tinggi ≤ 500 px) panel tampil di samping kanvas, bukan bottom sheet. Diverifikasi dengan sentuhan nyata (CDP touchStart/Move/End) di Chromium.
- Tombol geser per baris pada daftar bagian dihapus (memakai `preventDefault` + pointer capture sehingga mengganggu gestur scroll).

### Dihapus (hanya di panel Bagian/Pustaka Rakit)
- Fitur "seret bagian ke kanvas" lewat pegangan per baris. Panel Bagian kini hanya pustaka untuk mencari, memilih, dan menambahkan (tombol Tambah, Pilih banyak, Susun otomatis).
- **Tidak diubah:** pengaturan urutan layer di panel Layer Rakit, serta hierarki/urutan bone di Bone Rigging.

### Ditambahkan / diubah (PSD)
- Satu file PSD tampil sebagai **satu kartu aset (label PSD)** di Pustaka dengan **pratinjau komposisi dokumen** (layer digambar pada posisi, urutan, opacity, dan visibilitas PSD), bukan strip atlas. Tombol Slicing disembunyikan untuk aset PSD agar metadata layer tidak rusak.
- **Tambah ke Rakitan** (kartu Pustaka) dan **Tambah semua layer PSD** (panel Bagian Rakit): semua layer masuk sekaligus pada koordinat dokumen (pusat dokumen = 0,0), urutan tumpukan, opacity, visibilitas, dan grup (path induk, termasuk grup bersarang) dari PSD. Setiap layer tetap bagian independen (tidak diratakan) yang dapat dipilih dan di-rig sendiri. Tidak menimpa rakitan/rig yang ada dan tidak menggandakan layer yang sudah ada. Logika murni di `src/core/psdPlacement.ts`.
- Impor PSD tidak lagi mengubah rakitan otomatis; penambahan terjadi saat pengguna menambahkan aset PSD ke Rakitan.
- Metadata `PartSource.hidden` (opsional; aset PSD 6.1 lama dianggap terlihat).
- Tes: `psdPlacement.test.ts`, pipeline (hidden), e2e Chromium (scroll sentuh, kartu PSD, komposit, tambah ke rakitan, refresh).

### Batasan
- Penyimpanan tetap atlas PNG per impor + bagian per layer (bukan satu blob per layer); PSD yang atlasnya melebihi 4096 px dipecah menjadi beberapa aset sehingga tampil sebagai beberapa kartu.
- Efek Photoshop, adjustment, smart object, clipping, mask, blend mode, teks, dan vektor tidak diterapkan ke piksel (peringatan ditampilkan saat impor). Pratinjau komposit mengabaikan blend mode.
- Grup PSD menjadi kelompok rakitan: menggeser satu anggota menggeser seluruh kelompok (dapat dipisahkan).
- Belum diuji di Android fisik.

## [0.6.1] — Fase 6.1: Impor PSD ke Pustaka

### Ditambahkan
- Tombol **Impor PSD** di Pustaka (di samping impor PNG): membaca struktur layer/grup, daftar berhirarki (lipat/buka, centang tiga keadaan), pratinjau per layer, pilih layer, ganti nama dan kategori, tampilkan layer tersembunyi, estimasi memori, progres dan tombol Batal.
- Saran kategori deterministik dari nama layer/grup (Kepala, Mata, Pupil, Alis, Mulut, Rambut depan/belakang/samping, Leher, Dada, Perut, Pinggang, Aksesori, Kustom). Bukan deteksi visual/AI.
- Hasil: satu aset PNG atlas transparan per impor (dipecah bila > 4096 px) + satu bagian per layer terpilih, dipangkas ke piksel tidak transparan. Posisi dokumen, urutan tumpukan, path grup, opacity dan blend mode asli disimpan sebagai metadata opsional pada bagian (`source`) dan aset (`origin`) tanpa migrasi skema.
- Penyimpanan atomik `Store.addAssetsWithParts` (satu transaksi; gagal = tidak ada yang tersimpan). Rakitan dan rig tidak diubah.
- Peringatan eksplisit: blend mode, clipping mask, adjustment layer, smart object, layer effects, teks, vektor, mask, mode warna non-RGB. Piksel tidak dimodifikasi diam-diam.
- Dependensi baru: `ag-psd` (MIT; memuat malas, hanya saat Impor PSD dipakai).

### Batasan
- PSD saja; PSB tidak didukung. Batas: 100 MB, 8192 px sisi, 300 layer, 36 juta piksel per layer, 80 juta piksel total terpilih.
- Pembacaan berkas sinkron: tidak dapat dibatalkan di tengah parse (hanya antar layer/tahap); tidak memakai Worker.
- Mask, blend, clipping, effects tidak diterapkan ke piksel; 16-bit dikonversi ke 8-bit; 32-bit tidak didukung.
- Belum diuji di Android fisik.

## [Belum dirilis] — Fase 6: Multi-model, Pustaka aset, Gizmo, Bone Editor (0.6.0)

### Ditambahkan
- **Banyak model per proyek:** buat, ganti nama, gandakan, hapus (dengan konfirmasi), dan ganti model aktif. Tiap model punya rakitan (layer, transform, pivot) dan rig (bone, ikatan) sendiri; perubahan satu model tidak memengaruhi model lain. Sprite sheet dan bagian dipakai bersama tanpa menyalin gambar.
- **Migrasi aman:** IndexedDB v4 (store `models`, `model_assemblies`, `model_rigs`). Proyek lama otomatis mendapat "Model 1" berisi salinan rakitan dan rig lama; store lama dipertahankan sebagai cadangan, tidak dihapus.
- **Pustaka aset** (panel Bagian di Rakit) dikelompokkan per sprite sheet: ciutkan/buka, pencarian, filter sheet dan kategori, thumbnail, nama + sumber, indikator "dipakai di model aktif", pilih banyak, seret ke kanvas.
- **Gizmo transformasi:** mode Pilih, Pindah, Putar, Skala, Pivot, kotak pembatas, pegangan sentuh lebih besar, snap (15 derajat, 0,05, 4 px), nilai numerik di Properti, urungkan/ulangi.
- **Pilihan layer bertumpuk:** ketuk berulang di titik yang sama memilih layer di belakangnya; mode Tembus menampilkan daftar semua layer di titik itu. Memilih tidak mengubah urutan dan tidak menyembunyikan layer penutup.
- **Hierarki bone:** ciutkan cabang, seret bone ke induk baru dengan penanda valid/tidak valid, area kosong = akar; siklus dan induk sendiri ditolak; posisi dunia dipertahankan; alternatif sentuh lewat kolom Induk di Properti.
- **Tracking:** pengaturan "Balik arah pandang pupil" dan "Imbangan putaran kepala pada pupil".

### Diperbaiki
- **Kepala terlepas dari leher/badan saat tracking:** translasi kepala/badan kini dipasang pada bone akar rantai, sehingga seluruh rantai bergerak kaku; gerak kepala relatif dinyatakan sebagai rotasi.
- **Pupil tampak bergerak berlawanan dengan wajah:** pandangan dari blendshape relatif terhadap kepala; kini dikompensasi sebagian dengan yaw (bawaan 0,5, dapat diatur). Penyebab ini adalah hipotesis dari analisis kode dan belum diverifikasi di perangkat.
- Toolbar ruang kerja dapat digeser horizontal pada layar sempit (tombol tidak saling menimpa); tombol panel tetap terlihat.

### Berubah
- `Store.getAssembly/saveAssembly/getRig/saveRig` kini berdasarkan `modelId` (bukan `projectId`). Penduplikasian/penghapusan proyek, penghapusan aset/bagian memproses semua model.

### Belum / batasan
- Seret layer ke bone di hierarki belum ada (pengikatan lewat panel pemetaan yang sudah ada).
- Yaw kepala dan mulut tidak diubah (bukan bug).
- Ekspor/impor `.vtproj` belum diimplementasikan (usulan multi-model di ARCHITECTURE.md).
- Belum diuji di Android fisik dan MediaPipe asli.

## [Belum dirilis] — Fase 5.1: UX mobile, startup kamera, arsitektur (0.5.1)

### Diubah
- **Animasi:** toolbar ringkas (Jeda/Lanjut, Stop, Kamera, Pengaturan); semua panel dalam satu bottom sheet bertab; pratinjau karakter dominan dan selalu pas dengan area tersisa; tinggi panel diingat; HUD lebih sederhana; banner galat kamera dengan Coba lagi.
- **Startup kamera:** kamera dan model dimulai paralel; pratinjau tampil tanpa menunggu MediaPipe; enumerasi perangkat dan query izin di latar belakang; model pose dimuat malas; kegagalan model setelah kamera menyala menghentikan stream dan menawarkan Coba lagi.
- **Detektor** dikelola `DetectorManager` tingkat aplikasi (satu instans, lease, hangat 60 dtk antar-halaman).
- **Arsitektur:** modul dipindah ke `src/core/` (tanpa DOM), `src/platform/` (kontrak `ports.ts` + implementasi web), `src/storage/`; aturan dependensi diuji (`architecture.test.ts`); `viewport` dipecah (gestur ke UI); tipe proyek ke `core/project.ts`.

### Ditambahkan
- Pengukuran waktu startup (izin, getUserMedia, pratinjau, frame pertama, muat pustaka/model, init detektor, hasil pertama, model badan) di Lacak dan Animasi.
- Dokumen: `docs/ARCHITECTURE.md`, `PLATFORM-ADAPTERS.md`, `CAMERA-LIFECYCLE.md`, `FASE-5.1.md`.

### Tidak berubah
- Skema IndexedDB (versi 3) dan kunci penyimpanan; tidak ada migrasi. FPS tracking tidak diklaim meningkat (hanya waktu startup yang dioptimalkan).

### Belum diuji
- Android fisik, MediaPipe asli, waktu startup nyata.

## [Belum dirilis] — Fase 5: Animation & Physics (0.5.0)

### Ditambahkan
- **Halaman Animasi** (`#/animasi`): avatar rakitan pengguna, kontrol Jeda/Lanjut/Stop, kamera opsional (tracking tetap Fase 4), panel Preset, Ekspresi, Mulut, Physics, Performa (bottom sheet, target sentuh >= 44 px).
- **Animation Engine** prosedural (tanpa timeline keyframe): play/stop/pause/resume, intensitas, durasi, loop, transisi, fade in/out; preset Idle, Napas, Kedip (interval acak), Senang, Terkejut, Sedih, dan preset kustom (gelombang per kanal, disimpan).
- **Blending per kanal** dengan prioritas: kunci ekspresi manual > tracking > preset aktif > idle/napas > physics. Transform runtime saja; rig, pivot, binding, dan transform tersimpan tidak berubah.
- **Ekspresi** (Netral/Senang/Sedih/Terkejut/Marah/Merona) otomatis/manual/kunci dengan transisi; sprite ekspresi yang tidak ada tidak dikarang (peringatan jelas). **Bentuk mulut** (tutup/kecil/sedang/lebar/senyum) manual/otomatis dari tracking/kunci; tanpa lip-sync audio.
- **Physics** bone rambut/aksesori (pegas teredam, langkah tetap, substep terbatas, batas rotasi bone dihormati, pose rest tidak berubah): kekakuan, peredam, gravitasi, inersia, intensitas, per-bone, matikan global.
- **Scheduler tunggal** (satu rAF): dt dibatasi, throttle sesuai profil, tidur saat tidak ada gerakan, berhenti saat tab tersembunyi, bersih saat pindah halaman. Interpolasi tracking berbasis stempel waktu: model tetap mulus walau inferensi kamera ~11 FPS.
- **Panel Performa**: FPS tracking, waktu inferensi, FPS render, update animasi/detik, update physics/detik, waktu frame (terukur, tidak dipalsukan); profil Performa/Seimbang/Kualitas benar-benar mengubah beban kerja.
- Penyimpanan di store `meta` (`animation.settings.<projectId>`, `animation.presets`); autosave tertunda, tidak per frame; tanpa migrasi DB.
- Navigasi bawah 8 item (tambah Animasi). Halaman Lacak kini memakai runtime yang sama (idle/napas ikut aktif).

### Keterbatasan yang diketahui
- Belum diuji di Android fisik maupun dengan model MediaPipe asli; angka 11 FPS berasal dari uji pengguna Fase 4, tes repo hanya mensimulasikan ~11 pembaruan tracking per detik.
- Inferensi masih di thread utama (Web Worker adalah pekerjaan lanjutan) sehingga dapat membatasi FPS render saat inferensi berjalan.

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
