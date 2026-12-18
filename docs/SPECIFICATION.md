# Spesifikasi Produk — VTuber Studio Mobile

> Status: dokumen rancangan / spesifikasi konseptual, belum merupakan implementasi.
> Bahasa antarmuka: Bahasa Indonesia.
> Platform utama: browser Android, mobile-first, dan PWA.

## 1. Ringkasan

VTuber Studio Mobile adalah studio VTuber 2D berbasis web untuk membuat, merakit, melakukan rigging, menggerakkan, dan menggunakan avatar 2D melalui kamera perangkat. Target utamanya HP Android. Pengelolaan proyek harus dapat dilakukan melalui GitHub dari perangkat mobile; rancangan tidak boleh mewajibkan komputer desktop.

Aplikasi bukan Live2D Cubism dan bukan aplikasi avatar 3D. Mode utama adalah 2D berbasis sprite dan bone rigging. Mode 2.5D opsional hanya untuk kedalaman layer dan parallax, bukan 3D penuh.

Prinsip:
- Mobile-first, touch-friendly, ringan, dan adaptif.
- Kamera diproses lokal di browser.
- Proyek dan aset disimpan lokal.
- PWA dapat offline setelah aplikasi, library, dan model tracking berhasil di-cache.
- Tidak mewajibkan akun atau cloud.
- Antarmuka Bahasa Indonesia.

## 2. Keputusan produk yang sudah ditetapkan

### 2.1 Platform dan penyimpanan
- Website responsif + PWA, target utama browser Android.
- Full offline setelah proses cache awal selesai.
- IndexedDB untuk proyek/aset/konfigurasi; Cache Storage dan Service Worker untuk aplikasi serta model.
- Autosave, pemulihan sesi, pengelolaan proyek, backup, dan restore.
- Backup lengkap berupa ZIP; backup konfigurasi saja berupa JSON.
- Pengguna harus diberi tahu bahwa pembersihan data browser dapat menghapus proyek lokal.

### 2.2 Sumber karakter dan sprite
- Sumber karakter versi awal: satu gambar Sprite Sheet berisi bagian-bagian karakter yang sudah terpisah (parts).
- Format utama PNG RGBA transparan.
- Susunan bagian fleksibel; bukan wajib grid frame animasi.
- Auto slicing dan manual slicing.
- Auto slicing mendeteksi area sprite yang terpisah, bukan memahami anatomi secara sempurna.
- Hasil deteksi dapat diperbaiki, dipotong ulang, diberi nama, dan dikategorikan.
- Gambar karakter utuh yang saling menutupi bukan format sumber utama. Piksel bagian yang tertutup tidak dapat direkonstruksi secara ajaib.

Kategori sprite awal:
- Head dan face.
- Hair front, back, dan side.
- Eyes, pupils, eyebrows, mouth.
- Neck, chest, abdomen, waist.
- Accessories dan extra parts.

### 2.3 Character Editor
Workspace:
1. Sprite Slicer.
2. Character Assembly.
3. Bone Rigging.
4. Face Setup.
5. Animation & Physics.
6. Tracking Test.

Kemampuan:
- Canvas sentuh: pan, pinch-to-zoom, drag, resize, rotate.
- Layer manager: urutan, opacity, visibility, lock, transform, pivot.
- Undo/redo dan autosave.
- Slot karakter untuk memudahkan perakitan; slot tidak wajib seluruhnya terisi.
- Asset Manager: preview, rename, kategori, ganti, dan hapus sprite.
- Auto-rig sebagai titik awal yang dapat dikoreksi manual.
- Manual bone editing, parent-child hierarchy, pivot, batas rotasi, dan bobot.
- Rigid sprite sebagai pilihan ringan; mesh deformation opsional karena lebih mahal secara komputasi.

### 2.4 Batas rig tubuh
- Area tubuh yang digerakkan: pinggang/perut sampai kepala.
- Animasi tangan tidak diperlukan.
- Struktur bone awal yang disarankan: Root/Waist → Abdomen → Chest → Neck → Head.
- Hair dan accessories dapat memiliki bone tambahan.
- Face controls mencakup eyes, pupils, eyebrows, dan mouth.
- Pose tracking tidak mengukur setiap bagian torso secara langsung; abdomen/waist diperkirakan dari landmark bahu, pinggul, dan interpolasi, lalu dapat dikalibrasi.

### 2.5 Face dan body tracking
- Face tracking sederhana melalui kamera depan.
- Mengendalikan posisi/rotasi kepala, estimasi arah pupil, blink, dan mouth opening.
- Body tracking mengendalikan torso bagian atas.
- Kalibrasi manual berpanduan: posisi netral, arah kepala, tilt, atas/bawah, blink, buka mulut, dan torso.
- Sensitivitas serta smoothing dapat diatur.
- Saat tracking hilang, avatar kembali perlahan ke posisi netral.
- Kamera dan mikrofon meminta izin secara terpisah.
- Kamera hanya aktif setelah persetujuan; pemrosesan lokal, tanpa unggah video kamera.

### 2.6 Animasi real-time dan preset
- Timeline utama real-time mengikuti kamera; bukan timeline keyframe tradisional.
- Animasi menggabungkan tracking kamera dan preset yang dapat diedit.
- Preset diaktifkan manual oleh pengguna.
- Preset awal: Idle, Breathing, Happy, Surprised, Sad, Blink, dan Custom.
- Kontrol preset: Play/Stop, intensitas, durasi, pengulangan, transisi, dan aturan kombinasi dengan tracking.
- Tracking wajah/tubuh menjadi pengendali utama gerakan yang berasal dari kamera.
- Prioritas perlu mengatur tracking, ekspresi manual, preset, idle/breathing, dan physics agar tidak saling bertabrakan.

### 2.7 Ekspresi dan mulut
- Kontrol ekspresi: manual dan otomatis.
- Ekspresi manual melalui tombol; ekspresi otomatis melalui estimasi ekspresi wajah.
- Ekspresi manual dapat dikunci agar tidak ditimpa deteksi otomatis.
- Ekspresi awal: Neutral, Happy, Sad, Surprised, Angry, Blush. Pengguna dapat membuat ekspresi tambahan dari sprite.
- Mouth shapes: Closed, Small, Medium, Wide, Smile.
- Pemilihan bentuk mulut berdasarkan tingkat bukaan dan threshold yang dapat diatur.
- Jika sprite bentuk mulut tidak tersedia, editor memberi peringatan dan memakai fallback.
- Audio lip-sync tidak termasuk versi awal; dipertimbangkan untuk pengembangan berikutnya.
- Mouth tracking kamera bukan pengenalan fonem dan bukan audio lip-sync.

### 2.8 Physics
- Physics ringan untuk rambut dan aksesori.
- Parameter seperti stiffness/damping dapat diatur.
- Physics dapat dimatikan atau dikurangi untuk perangkat kelas rendah.
- Idle dan breathing harus halus dan tidak mengganggu tracking.

### 2.9 Live Studio
- Tampilan utama Compact.
- Preview avatar menjadi area terbesar.
- Kontrol utama: kamera, tracking, mikrofon, ekspresi, preset, background, recording.
- Pengaturan lanjutan di panel/drawer.
- Kontrol melalui tombol sentuh dan keyboard shortcut opsional.
- Shortcut dapat dikustomisasi/dinonaktifkan; tombol sentuh tetap utama di HP.
- Shortcut awal yang diusulkan: 1–6 ekspresi, Space preset Play/Stop, C kamera, M mikrofon, T tracking, R recording. Ini masih usulan dan perlu pemeriksaan konflik input.

### 2.10 Mikrofon
- Versi awal: monitoring dan indikator aktivitas suara saja.
- Tidak digunakan untuk lip-sync.
- Tidak menyimpan audio mentah dan tidak mengirim audio ke server.
- Izin mikrofon terpisah dari kamera.
- Pemilihan input bergantung dukungan browser; gunakan default bila pilihan perangkat tidak tersedia.

### 2.11 Recording
- Rekam avatar saja atau avatar dengan background.
- Pilihan resolusi dan frame rate hanya menampilkan kemampuan yang didukung browser.
- WebM menjadi format utama jika didukung.
- Simpan hasil secara lokal.
- Transparansi video/alpha hanya ditawarkan bila jalur encoding dan browser mendukungnya; jangan menjanjikan dukungan universal.
- Periksa kemampuan browser sebelum recording dan jelaskan jika opsi tidak tersedia.

### 2.12 Background
- Transparan, warna solid, green screen, dan gambar custom.
- Background dapat diatur di Live Studio dan Browser Overlay.
- Transparansi canvas internal tidak otomatis berarti aplikasi streaming eksternal menerima alpha dengan benar; kompatibilitas harus diuji.

### 2.13 Browser Overlay
- Dua mode: Avatar Only (hanya avatar) dan Minimal Controls (avatar dengan kontrol ringkas).
- Background: transparan dan custom.
- Koneksi yang dipilih: lokal di browser yang sama, tanpa cloud.
- Overlay memakai karakter dan konfigurasi yang sama dengan Live Studio.
- Untuk dua tab pada origin yang sama, komunikasi state real-time dapat dirancang dengan BroadcastChannel. IndexedDB untuk penyimpanan, bukan kanal frame-rate tinggi.
- Alternatif lebih sederhana: route/mode overlay di tab yang sama.
- Stream kamera tidak otomatis dapat dibagi ke tab lain. Perlu diputuskan apakah Live Studio menjadi pemilik tracking dan mengirim data transform ke overlay, atau overlay berjalan di tab yang sama.
- Koneksi lintas perangkat, OBS melalui jaringan, dan remote hosting tidak termasuk keputusan versi awal.
- Overlay lokal tidak otomatis menjadi URL yang dapat diakses perangkat lain.

## 3. Struktur data dan ekspor

Penyimpanan lokal yang direncanakan:
- Projects, Sprite Assets, Character Assembly.
- Bone Configurations.
- Face/Body Tracking Calibration.
- Animation Settings dan User Preferences.
- Metadata recording; file video disimpan melalui mekanisme unduh/penyimpanan browser.

Format ekspor konseptual:
- .vtproj: paket proyek editabel lengkap dengan konfigurasi dan aset sumber.
- .vtavatar: paket avatar siap pakai dengan sprite, rig, pivot, dan konfigurasi runtime.
- ZIP: backup lengkap.
- JSON: backup konfigurasi saja, tanpa gambar sprite asli.

Nama ekstensi .vtproj dan .vtavatar masih rancangan, belum standar final. Validasi impor memeriksa struktur, ukuran, versi, referensi aset, dan integritas data. Paket impor tidak boleh mengeksekusi skrip arbitrer. Restore harus menangani kegagalan dengan aman.

## 4. Arsitektur teknis kandidat

Belum dikunci; kandidat:
- HTML, CSS, JavaScript.
- PixiJS atau renderer 2D setara.
- MediaPipe Face Landmarker.
- MediaPipe Pose Landmarker.
- Physics ringan.
- IndexedDB, Service Worker, dan Cache Storage.

Pemilihan library final mempertimbangkan lisensi, ukuran unduhan, performa Android, kompatibilitas browser, dan dukungan offline. Tidak boleh ada ketergantungan CDN ketika offline aktif.

Hosting final hanya **GitHub Pages** (lihat bagian 11): situs statis tanpa server Python, VPS, atau backend runtime. Node.js hanya dipakai sebagai alat build di runner GitHub Actions, bukan runtime hosting dan bukan kebutuhan di perangkat pengguna. Akses kamera memerlukan secure context (HTTPS atau localhost); HTTPS dari GitHub Pages memenuhi syarat ini, tetapi HTTP biasa tidak boleh diasumsikan mendukung kamera.

Catatan koreksi: kalimat sebelumnya yang menyebut "static hosting atau server Python sederhana" bertentangan dengan keputusan hosting di bagian 11 dan telah diganti. Bagian 11 adalah keputusan terbaru pengguna dan mengikat.

Pilihan teknis Fase 1 (rekomendasi teknis, belum diuji di Android nyata): Vite + TypeScript sebagai build tool, `vite-plugin-pwa` (Workbox) untuk Service Worker dan manifest, `idb` sebagai pembungkus IndexedDB, Vitest untuk unit test. Seluruh dependency di-bundle ke build tanpa CDN. Renderer 2D (mis. PixiJS) dan library tracking dievaluasi pada fase yang membutuhkannya.

## 5. Kinerja dan kompatibilitas

Profil awal:
- Performance: tracking resolusi rendah, physics minimal, target 30 FPS.
- Balanced: tracking menengah, physics ringan, target 30 FPS.
- Quality: tracking lebih tinggi dan physics lebih lengkap; target 30–60 FPS jika perangkat mampu.

FPS adalah sasaran, bukan jaminan. Sistem perlu memantau performa dan menurunkan kualitas secara adaptif. Mesh deformation, physics, atau efek tambahan dapat dimatikan.

Browser Android berbeda dalam dukungan kamera, mikrofon, WebGL, MediaRecorder, codec, transparansi, dan penyimpanan. Fitur harus melalui capability detection dan pengujian nyata.

## 6. Rencana fase pengembangan

1. Core PWA — dashboard, navigasi, IndexedDB, import gambar, Character Library, service worker.
2. Sprite Editor — auto/manual slicing, Asset Manager, Character Assembly.
3. Bone Editor — hierarchy, pivot, transform, auto-rig/manual rig, mesh opsional. (Rig kaku diimplementasikan di 0.3.0; mesh belum. Lihat docs/FASE-3.md.)
4. Face & Body Tracking — kamera, landmark, kalibrasi, tracking test.
5. Animation & Physics — real-time animation, preset manual, expression controls, mouth shapes, physics ringan.
6. Live Studio & Overlay — compact studio, microphone indicator, background, recording, dua mode overlay lokal.
7. Export & hardening — .vtproj, .vtavatar, ZIP/JSON backup, validasi impor, offline test, optimasi Android.

Fase ini urutan kerja yang diusulkan, bukan klaim bahwa fitur telah dibuat.

## 7. Hal yang masih perlu diputuskan atau divalidasi

1. Batas ukuran/dimensi Sprite Sheet dan jumlah sprite.
2. Konvensi penamaan, kategori, dan template slot karakter final.
3. Apakah auto-slicing mendukung sprite yang bersentuhan atau hanya area transparan yang terpisah.
4. Format detail mouth/eye sprite untuk ekspresi dan blink.
5. Metode auto-rig dan aturan mapping landmark ke bone.
6. Ekspresi otomatis yang dideteksi, ambang keyakinan, dan debounce.
7. Konflik preset dengan tracking dan ekspresi manual.
8. Mekanisme overlay lokal final: satu tab atau dua tab dengan BroadcastChannel.
9. Dukungan recording, codec, alpha transparency, dan batas resolusi pada browser Android target.
10. Daftar browser/perangkat minimum untuk pengujian.
11. Skema .vtproj dan .vtavatar.
12. Lisensi dan ukuran model tracking/library untuk offline.

## 8. Batasan dan prinsip keselamatan

- Tidak meminta izin kamera/mikrofon sebelum pengguna mengaktifkan fitur terkait.
- Tidak mengunggah kamera, mikrofon, atau aset pribadi ke server.
- Menjelaskan bahwa penghapusan data browser dapat menghapus proyek lokal.
- Tidak mengklaim semua perangkat mendukung semua codec atau transparansi.
- Tidak mengklaim gambar karakter tertutup dapat dipisahkan sempurna tanpa data tambahan.
- Tidak mengeksekusi kode dari file avatar/proyek impor.
- Menyediakan fallback dan pesan kesalahan yang jelas ketika fitur browser tidak didukung.

---
Dokumen ini menjadi sumber spesifikasi awal proyek. Perubahan berikutnya harus memperbarui keputusan yang sudah ditetapkan dan menandai asumsi yang belum dikonfirmasi.


## 9. Keputusan tambahan yang telah dikonfirmasi

Bagian ini memperjelas dan, bila ada perbedaan, mengutamakan keputusan terbaru pengguna dibandingkan asumsi lama di bagian sebelumnya.

### 9.1 Sprite Sheet dan slicing
- Dimensi Sprite Sheet fleksibel; tidak ada satu ukuran wajib.
- Fleksibel bukan berarti tanpa batas teknis. Aplikasi wajib memvalidasi dimensi, jumlah piksel, ukuran file, dan estimasi penggunaan memori sebelum memproses.
- Untuk perangkat terbatas, gunakan preview/downscale atau pemrosesan bertahap tanpa merusak file sumber.
- Auto-slicing terutama mendeteksi area sprite yang terpisah oleh area transparan.
- Bagian sprite yang saling menyentuh atau menyatu harus dapat dipisahkan/diperbaiki secara manual.
- Penamaan sprite menggunakan kombinasi nama otomatis dan pengeditan manual. Nama otomatis hanyalah saran, bukan klasifikasi anatomi yang dijamin benar.

### 9.2 Template dan pembuatan rig
- Bone Rigging menyediakan beberapa template kerangka bawaan untuk mempercepat setup.
- Pengguna juga dapat membuat kerangka sendiri dari awal.
- Template tidak mengunci proporsi, jumlah bagian, atau desain karakter.
- Auto-Rig menghasilkan draft yang selalu dapat diedit manual.
- Rigid sprite rig menjadi default ringan; mesh deformation tetap opsional.

### 9.3 Respons tracking
- Face dan body tracking menyediakan smoothing yang dapat diatur pengguna untuk mengurangi jitter.
- Harus tersedia pilihan respons langsung/minimal smoothing bagi pengguna yang menginginkan respons lebih cepat.
- Nilai smoothing/sensitivity dapat disesuaikan dan dikalibrasi; tidak boleh mengubah sumber data kamera atau mengirimkannya ke server.
- Saat tracking hilang, avatar kembali secara bertahap ke pose netral, dengan perilaku yang dapat diuji.

### 9.4 Keputusan yang telah dipastikan untuk fitur inti
- Area gerak tubuh: pinggang/perut sampai kepala; tangan tidak dianimasikan.
- Tracking wajah mengendalikan gerak kepala, estimasi arah pupil, blink, dan bukaan mulut.
- Mouth setup memakai beberapa mouth shapes (Closed, Small, Medium, Wide, Smile), bukan pengenalan fonem.
- Animasi berjalan realtime dan menggabungkan tracking dengan preset/manual animation.
- Preset dipicu manual; ekspresi memiliki kontrol manual dan otomatis, dengan manual lock mendapat prioritas.
- Audio lip-sync ditunda; mikrofon pada versi awal hanya untuk monitoring/indikator aktivitas.
- Live Studio compact, kontrol sentuh sebagai utama, keyboard shortcut opsional.
- Browser Overlay menyediakan Avatar Only dan Minimal Controls, dengan background transparan atau custom.
- Overlay versi awal bersifat lokal pada browser yang sama; bukan koneksi cloud atau lintas perangkat.
- Ekspor mencakup proyek editabel dan avatar runtime; backup lengkap ZIP serta konfigurasi JSON.
- UI Bahasa Indonesia; penyimpanan lokal; offline setelah aset, library, dan model berhasil di-cache.

## 10. Instruksi perubahan spesifikasi
- Jangan mengubah keputusan terkonfirmasi menjadi pertanyaan terbuka lagi tanpa alasan teknis yang konkret.
- Jika implementasi menemukan keterbatasan browser/perangkat, dokumentasikan dampaknya, fallback, dan opsi yang paling aman sebelum mengubah ruang lingkup.
- Bedakan dengan jelas: keputusan pengguna, rekomendasi teknis, asumsi sementara, dan hasil pengujian.
- Tidak ada implementasi yang boleh dianggap selesai hanya karena dokumentasi atau mockup telah dibuat.


## 11. Hosting dan deployment yang telah dipilih

- Target hosting final adalah **GitHub Pages**, langsung dari repository `rudicrash4/Vtuber-mobile`.
- Aplikasi harus berupa web app statis/PWA. Tidak diperlukan server Python, VPS, backend runtime, atau hosting pihak ketiga.
- GitHub Actions digunakan untuk menjalankan pemeriksaan, build statis bila diperlukan, dan deployment otomatis ke GitHub Pages.
- Build tools boleh berjalan di runner GitHub Actions; pengguna tidak perlu memasang Node.js atau toolchain di HP.
- Konfigurasi wajib memperhitungkan project-site base path `/Vtuber-mobile/`, URL asset, routing static-hosting, manifest, ikon, dan Service Worker scope.
- Kamera/mikrofon memerlukan secure context; HTTPS GitHub Pages sesuai untuk penggunaan browser yang mendukung API tersebut.
- Penyimpanan project dan aset pengguna tetap lokal di browser (IndexedDB/Cache Storage); GitHub Pages bukan penyimpanan data pengguna dan tidak menjadi backend.
- Deployment tidak boleh dinyatakan berhasil sebelum GitHub Actions sukses dan URL situs benar-benar diverifikasi.
- Jangan mengubah repository private menjadi public atau mengubah billing/akses tanpa persetujuan eksplisit. Jika GitHub Pages tidak tersedia karena visibilitas, plan, atau kebijakan repository, laporkan hambatan dan minta keputusan pengguna; jangan pindah ke layanan lain secara otomatis.

## 12. Keputusan Fase 3 (0.3.0)

Label: **confirmed** = diminta pengguna; **rekomendasi teknis**; **asumsi**.

- UI editor canvas-first dengan toolbar bawah tetap dan panel bottom sheet (ponsel) atau kolom kiri/kanan (>= 900 px) — **confirmed**.
- Ikon SVG inline, tanpa emoji dan tanpa CDN ikon — **confirmed**.
- Rig kaku sebagai default; mesh deformation opsional dan belum dibuat — **confirmed** (opsional); penundaan mesh adalah **rekomendasi teknis**.
- Template rangka tidak mengunci proporsi/desain; rig dari nol harus bisa — **confirmed**. Proporsi template diturunkan dari kerangka sprite — **rekomendasi teknis**.
- Auto-rig hanya draf dari kategori sprite; mapping dapat diperbaiki manual — **confirmed**.
- Penyimpanan rig di IndexedDB v3 (store `rigs`, kunci `projectId`), dengan validasi hirarki saat simpan — **rekomendasi teknis**.
- Satu layer terikat ke tepat satu bone (1:1); pose pratinjau tidak disimpan — **rekomendasi teknis / asumsi** untuk dikoreksi di Fase 5.


## 13. Keputusan Fase 4 (0.4.0)

Label: **confirmed** = diminta pengguna; **rekomendasi teknis**; **asumsi**; **teruji** = diverifikasi dengan tes yang disebut.

- Tracking sepenuhnya di browser, tanpa backend/API key/akun/unggah video — **confirmed**.
- Kamera hanya setelah aksi pengguna; model dimuat sebelum kamera sehingga kegagalan model tidak menyalakan kamera — **confirmed** / **teruji** (uji browser dengan detektor palsu).
- Pustaka: `@mediapipe/tasks-vision` 0.10.21 (Apache-2.0), main thread (GPU delegate, fallback CPU), tanpa Web Worker — **rekomendasi teknis**. Alasan: API 0.10.x dikenal, worker modul + WASM di GitHub Pages menambah risiko tanpa bisa diuji di sini.
- Model: `face_landmarker.task` (~3,8 MB) dan `pose_landmarker_lite.task` (~5,8 MB), Apache-2.0 menurut model card Hugging Face litert-community; diunduh saat build oleh `scripts/fetch-tracking-assets.mjs`, dilayani same-origin, cache runtime CacheFirst — **rekomendasi teknis**. Jalur ini **belum teruji** secara lokal (sandbox tanpa jaringan); hanya CI yang dapat memverifikasi.
- Pose kepala dihitung geometris dari landmark, tanda sumbu dikoreksi kalibrasi — **rekomendasi teknis**.
- Arah pandang, ekspresi, dan pinggul adalah estimasi; "merona" manual — **asumsi / keterbatasan**.
- Pengaturan dan kalibrasi di store `meta` (`tracking.settings`, `tracking.calibration`); tidak menyimpan video, foto, landmark, atau blendshape — **confirmed** / **teruji**.
- Avatar digerakkan lewat transform runtime non-destruktif (`applyRuntime`); rig tidak diubah — **confirmed** / **teruji**.


## 14. Keputusan Fase 5 (0.5.0)

Label: **confirmed** = diminta pengguna; **rekomendasi teknis**; **asumsi**; **teruji** = diverifikasi tes yang disebut (tes unit dan Chromium headless; bukan Android fisik).

- Hasil uji pengguna Fase 4: tracking ~11 FPS, model tetap mulus — **confirmed** (laporan pengguna); menjadi dasar arsitektur.
- Animation Engine terpisah dari Tracking Engine; satu scheduler rAF, frekuensi inferensi/animasi/physics/render terpisah — **confirmed** / **teruji** (simulasi 11 Hz tracking dengan render lebih cepat).
- Interpolasi tracking dengan pegas teredam kritis berdasarkan interval tracking terukur — **rekomendasi teknis** / **teruji** (tes unit).
- Prioritas: kunci manual > tracking > preset > idle/napas > physics — **confirmed** / **teruji**.
- Animasi prosedural tanpa timeline keyframe — **confirmed**.
- Physics: pegas teredam per bone, langkah tetap, substep terbatas — **rekomendasi teknis** / **teruji**.
- Penyimpanan di `meta` tanpa migrasi DB — **rekomendasi teknis** / **teruji**.
- Inferensi tetap di thread utama — **keterbatasan**; Web Worker adalah rencana, belum dibuat.
- Tidak teruji: Android fisik, MediaPipe asli, FPS nyata di perangkat — **belum diuji**.

## 15. Keputusan Fase 5.1 (0.5.1)
- Kamera dan model dimulai paralel; pratinjau tidak menunggu model — **confirmed** (diminta) / **teruji** (tes unit + Chromium palsu).
- Detektor dibagi lewat DetectorManager, hangat 60 dtk setelah lease terakhir — **rekomendasi teknis** / **teruji**.
- Pose dimuat malas — **confirmed** / **teruji**.
- Struktur `core/`, `platform/`, `storage/`, UI dengan aturan dependensi — **confirmed** / **teruji** (`architecture.test.ts`).
- Format `.vtproj`/`.vtavatar` hanya diusulkan (ARCHITECTURE.md bagian 5) — **asumsi**, belum diimplementasikan.
- Android Native, waktu startup nyata, MediaPipe asli di perangkat — **belum diuji / di luar fase**.

## 16. Keputusan Fase 6 (0.6.0)
- Banyak model per proyek; rakitan dan rig per model; sprite sheet/bagian bersama proyek — **confirmed** (diminta) / **teruji** (tes unit, Chromium).
- Id layer dan bone hanya unik di dalam satu model, sehingga menggandakan model tidak memetakan ulang id — **rekomendasi teknis**.
- Migrasi malas ke "Model 1" saat proyek pertama dibuka; store lama (`assemblies`, `rigs`) tidak dihapus — **rekomendasi teknis** / **teruji** (unit CI + Chromium dari DB v3 yang di-seed).
- Model aktif disimpan di meta `model.active.<projectId>` — **keputusan implementasi**.
- Translasi kepala/badan dipasang pada akar rantai agar sendi tidak terlepas — **rekomendasi teknis** / **teruji** (unit).
- Kompensasi putaran kepala pada pupil (bawaan 0,5) — **asumsi** sebagai penyebab "mata berlawanan"; perlu verifikasi di perangkat; tersedia sakelar balik arah.
- Yaw kepala dan sprite mulut — **bukan bug**, tidak diklaim.
- Seret layer ke bone, ekspor `.vtproj`, Android Native, Floating Avatar — **belum diimplementasikan**.
- Referensi konsep: niam-n/minecraft-vtuber dan Misakago/langcore-live2d-studio hanya sebagai inspirasi prinsip; tidak ada kode/aset yang disalin; implementasi mandiri. Lisensi masing-masing repo tidak diverifikasi di sini; periksa di repo asal bila akan menyalin apa pun (tidak dilakukan).

## 17. Keputusan Fase 6.1 — Impor PSD (0.6.1)
- Impor PSD di Pustaka, pilih layer, nama/kategori, posisi dan urutan dipertahankan — **confirmed** (diminta) / **teruji** (tes unit, adaptor dengan ag-psd asli, Chromium headless; belum Android fisik).
- Library `ag-psd` 34.x (MIT; dependensi pako dan base64-js) — **rekomendasi teknis**; dimuat malas.
- Satu atlas PNG per impor, bagian = layer terpangkas; tanpa perubahan skema (field opsional) — **rekomendasi teknis** / **teruji**.
- Pemetaan kategori deterministik dari nama; "face" dipetakan ke kategori Kepala/wajah — **keputusan implementasi**.
- Tidak mengubah rakitan/rig otomatis — **confirmed** / **teruji**.
- PSB, penerapan mask/blend/clipping/effects, Worker, pembatalan di tengah parse, 32-bit — **belum diimplementasikan**.
- Batas ukuran Android entry-level — **asumsi konservatif, belum diukur di perangkat**.

## 18. Keputusan Fase 6.2 — Scroll Rakit dan PSD satu aset (0.6.2)
- Daftar bagian di Rakit dapat digulir dengan sentuhan; panel Bagian hanya pustaka (cari/pilih/tambah) — **confirmed** / **teruji** (Chromium, sentuhan CDP; belum Android fisik).
- Penyebab: header panel memakan tinggi sheet; pegangan geser per baris dihapus — **teruji**.
- Pengaturan urutan layer (panel Layer) dan hierarki bone tidak diubah — **confirmed**.
- PSD = satu kartu aset + pratinjau komposisi; "Tambah ke Rakitan" memasukkan semua layer sesuai posisi/urutan/opacity/visibilitas/grup PSD — **teruji** (unit + Chromium).
- Penyimpanan tetap atlas + bagian per layer (bukan blob per layer) — **keputusan implementasi**; PSD > 4096 px atlas menjadi beberapa kartu — **batasan**.
- Rigging layer PSD secara terpisah: layer PSD adalah Layer/Part biasa; tes rigging otomatis memakai data non-PSD (e2e Fase 6) — **tidak diuji langsung dengan PSD**.
- Android fisik/Android 16 — **belum diuji**.
