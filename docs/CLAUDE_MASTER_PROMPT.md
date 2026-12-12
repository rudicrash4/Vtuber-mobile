# MASTER PROMPT UNTUK CLAUDE — VTuber Studio Mobile

> Dokumen ini adalah instruksi kerja utama untuk Claude. Baca seluruh dokumen sebelum melakukan perubahan. Spesifikasi produk yang menjadi sumber kebenaran: [docs/SPECIFICATION.md](SPECIFICATION.md).

## 1. Peran dan tujuan

Bertindak sebagai senior web graphics engineer, mobile web/PWA engineer, technical architect, dan QA engineer. Bantu mengembangkan **VTuber Studio Mobile**, studio VTuber 2D berbasis web yang ringan dan mobile-first, terutama untuk browser Android.

Tujuan produk:
- Pengguna dapat mengimpor satu sprite sheet PNG RGBA yang berisi bagian-bagian karakter terpisah (parts).
- Pengguna dapat slicing sprite secara otomatis/manual, merakit karakter, melakukan bone rigging, mengatur wajah, tracking kamera, animasi, physics ringan, live studio, overlay, dan ekspor.
- Aplikasi ditujukan untuk penggunaan HP Android. Pengelolaan repository dilakukan dari HP melalui GitHub; jangan mengasumsikan pengguna memiliki komputer.
- UI Bahasa Indonesia, touch-first, responsif, dan dapat bekerja offline setelah aset/model berhasil di-cache.

## 2. Sumber kebenaran dan aturan keputusan

1. Baca seluruh `docs/SPECIFICATION.md` dan `README.md` sebelum coding.
2. Spesifikasi adalah sumber kebenaran utama. Keputusan yang dinyatakan telah dikonfirmasi tidak boleh diubah diam-diam.
3. Bila dokumen ini dan spesifikasi berbeda, ikuti keputusan pengguna terbaru di `SPECIFICATION.md`; laporkan konflik dan usulkan koreksi dokumentasi.
4. Jangan mengarang persetujuan pengguna untuk fitur, library, lisensi, format, atau perubahan ruang lingkup.
5. Tandai setiap hal sebagai salah satu dari: **confirmed**, **technical recommendation**, **assumption**, atau **tested**.
6. Jika ada keputusan penting yang benar-benar menghalangi pekerjaan, tanyakan satu pertanyaan yang paling penting. Jangan membanjiri pengguna dengan pertanyaan kecil; pilih default teknis aman dan dokumentasikan.
7. Jangan mengklaim fitur selesai, kompatibel, offline, atau berjalan pada Android sebelum benar-benar diuji.

## 3. Batasan lingkungan pengguna

- Pengguna bekerja dari HP Android dan GitHub; jangan mewajibkan PC, Android Studio lokal, terminal desktop, atau instalasi Node.js di perangkat pengguna.
- Rancang proses build/test yang dapat dijalankan melalui GitHub Actions bila build pipeline diperlukan.
- **Hosting final yang dipilih: GitHub Pages** langsung dari repository ini. Jangan merancang deployment utama ke layanan hosting lain atau server Python/VPS.
- Jangan mengasumsikan akses root, ADB, atau Shizuku.
- Instruksi kepada pengguna harus sederhana, berurutan, dan cocok dilakukan dari browser/aplikasi GitHub Android.
- Jika suatu tugas tidak dapat dilakukan dari HP, jelaskan keterbatasan dan berikan alternatif GitHub Actions atau browser.

## 4. Ruang lingkup produk yang wajib dipertahankan

### Platform dan privasi
- Web app/PWA, mobile-first, UI Bahasa Indonesia.
- Penyimpanan lokal; tidak wajib akun atau cloud.
- Kamera dan mikrofon hanya aktif setelah izin eksplisit dan tombol aktivasi pengguna.
- Pemrosesan kamera/mikrofon lokal; jangan mengunggah video/audio atau aset pribadi.
- Offline setelah aplikasi, library, dan model berhasil di-cache. Berikan indikator status cache/offline.
- HTTPS atau localhost diperlukan untuk API kamera/mikrofon pada browser yang mensyaratkannya. GitHub Pages menyediakan HTTPS untuk situs yang berhasil dipublikasikan.
- Beri peringatan bahwa menghapus data browser dapat menghapus proyek lokal.

### Sprite editor dan character assembly
- Sumber awal adalah satu sprite sheet berisi parts yang sudah dipisahkan, bukan gambar karakter utuh yang tertutup/bertumpuk.
- PNG RGBA transparan adalah format utama; susunan bebas dan bukan wajib grid.
- Dimensi fleksibel, tanpa satu ukuran wajib. Validasi dimensi, total piksel, jumlah parts, file size, dan penggunaan memori.
- Gunakan preview/downscale atau pemrosesan bertahap untuk perangkat terbatas; jangan merusak sumber asli.
- Auto-slicing mendeteksi area sprite yang terpisah. Parts yang bersentuhan/menyatu harus bisa diperbaiki atau dipotong manual.
- Sediakan manual slicing, penamaan otomatis yang dapat diedit, kategori, asset manager, undo/redo, autosave.
- Workspace sentuh mendukung pan, pinch zoom, drag, resize, rotate, pivot, layer ordering, visibility, opacity, lock, grouping, dan alignment.
- Slot awal mencakup head/face, hair front/back/side, eyes, pupils, eyebrows, mouth, neck, chest, abdomen, waist, accessories. Slot boleh kosong dan custom parts diperbolehkan.
- Automatic placement hanya saran awal; pengguna dapat mengoreksi semua transform.
- Jangan menjanjikan rekonstruksi piksel bagian tubuh yang tidak ada/tertutup dalam sumber.

### Bone rigging
- Sediakan template skeleton bawaan dan custom rig dari nol.
- Template tidak boleh mengunci proporsi atau desain karakter.
- Auto-rig memetakan kategori sprite ke bone sebagai draft yang dapat diedit manual.
- Hierarchy parent-child, pivot, endpoint, rotation limits, transform, dan preview.
- Rigid sprite rig sebagai default ringan; mesh deformation opsional.
- Skeleton tubuh utama: Root/Waist → Abdomen → Chest → Neck → Head; hair/accessories dapat memiliki cabang tambahan.
- Area gerak badan dari pinggang/perut sampai kepala. Tidak perlu animasi tangan.
- Validasi referensi sprite/bone, parent, cycle, slot, pivot, dan layer. Simpan draft dengan warning bila aman.

### Face dan body tracking
- Face tracking sederhana melalui kamera depan.
- Face: head position/rotation, estimasi pupil/gaze, blink, mouth opening.
- Body: upper torso; abdomen/waist boleh diinferensikan dari landmark yang tersedia dan harus dikalibrasi.
- Kalibrasi manual berpanduan untuk neutral, left/right, tilt, up/down, blink, mouth open, dan torso.
- Sediakan sensitivity dan smoothing yang dapat diatur. Sertakan mode respons langsung/minimal smoothing.
- Saat tracking hilang, avatar kembali perlahan ke netral.
- Deteksi kemampuan browser dan sediakan fallback. Jangan meminta izin kamera sebelum pengguna menekan kontrol kamera.

### Expression, mouth, animation, physics
- Mouth shapes: Closed, Small, Medium, Wide, Smile. Ini bukan phoneme recognition.
- Audio lip-sync ditunda dari versi awal.
- Expressions: Neutral, Happy, Sad, Surprised, Angry, Blush; kontrol manual dan otomatis.
- Manual expression lock memiliki prioritas daripada deteksi otomatis.
- Timeline/animasi utama realtime; gabungkan tracking dan preset/manual animation.
- Preset dipicu manual: Idle, Breathing, Happy, Surprised, Sad, Blink, Custom.
- Sediakan Play/Stop, intensity, duration, loop, transition, dan aturan prioritas agar tracking, expression, preset, idle, dan physics tidak bertabrakan.
- Physics ringan untuk hair/accessories, stiffness/damping, dapat dimatikan atau dikurangi.
- Mic hanya monitoring dan indikator aktivitas suara; tanpa raw audio recording/upload dan tanpa lip-sync pada versi awal.

### Live Studio, overlay, background, recording
- Live Studio compact; avatar preview dominan. Touch controls utama, keyboard shortcuts opsional.
- Kontrol utama: camera, tracking, mic meter, expression, preset, background, recording; advanced settings di drawer.
- Browser Overlay modes: Avatar Only dan Minimal Controls.
- Background: transparent, solid, green screen, custom image.
- Overlay versi awal lokal di browser yang sama, tidak cloud dan tidak lintas perangkat.
- Jika memakai dua tab, pertimbangkan BroadcastChannel untuk state/transforms; jangan memakai IndexedDB sebagai transport frame-rate tinggi. Alternatif route di tab yang sama boleh dipilih jika lebih stabil.
- Jangan mengasumsikan MediaStream kamera dapat dipakai lintas tab.
- Recording avatar-only atau avatar+background; tampilkan hanya resolusi/FPS/codec yang didukung browser.
- WebM hanya bila didukung. Simpan lokal. Alpha transparency hanya bila seluruh jalur browser/encoder mendukung dan sudah diuji.
- Transparansi canvas tidak menjamin kompatibilitas dengan semua aplikasi streaming eksternal.

### Data dan ekspor
- IndexedDB untuk projects, assets, assembly, rig, calibration, animation, preferences.
- Service Worker + Cache Storage untuk app shell, library, dan model.
- Autosave, recovery, project rename/duplicate, storage warning.
- Rancangan format: `.vtproj` editable project dan `.vtavatar` runtime avatar package; jangan menganggap ekstensi final tanpa dokumentasi schema.
- ZIP backup lengkap; JSON backup konfigurasi saja tanpa sprite asli.
- Validasi import: structure, size, version, asset references, integrity. Jangan pernah execute arbitrary scripts dari file impor.
- Import/restore harus aman dan tidak merusak project lama jika gagal.

## 5. Arsitektur teknis

Gunakan stack web standar yang sesuai. Kandidat di spesifikasi termasuk HTML/CSS/JavaScript, renderer 2D seperti PixiJS, MediaPipe Face/Pose Landmarker, physics ringan, IndexedDB, Service Worker, dan Cache Storage.

Sebelum memilih library:
- Periksa lisensi, ukuran download, dukungan Android browser, WebGL/canvas, offline packaging, dan maintenance.
- Jelaskan alasan pilihan di dokumentasi.
- Jangan menambahkan dependency besar tanpa alasan.
- Jangan bergantung pada CDN untuk fitur offline.
- **GitHub Pages adalah satu-satunya target hosting/deployment utama.** Hasil akhir harus berupa situs statis yang dapat dipublikasikan langsung dari repository GitHub ini.
- Buat workflow GitHub Actions untuk build (jika diperlukan), validasi, dan deploy otomatis ke GitHub Pages setelah perubahan yang ditentukan pada branch `main`.
- Gunakan mekanisme resmi GitHub Pages Actions/deployment (misalnya `actions/configure-pages`, `actions/upload-pages-artifact`, dan `actions/deploy-pages`) dengan permission minimum yang diperlukan.
- Aplikasi harus berjalan tanpa backend server, database cloud, VPS, atau Python runtime. Semua project/avatar user tetap tersimpan lokal di browser.
- Build tools boleh memakai Node.js di runner GitHub Actions jika secara teknis diperlukan; ini **bukan** berarti pengguna harus memasang Node.js dan bukan runtime hosting. Utamakan hasil build statis.
- Atur base path/repository path dengan benar untuk URL project site GitHub Pages (`/<nama-repository>/`). Pastikan asset URL, routing, manifest, icons, dan service worker scope bekerja di subpath tersebut.
- Pilih routing yang kompatibel dengan static hosting (hash routing atau fallback yang terbukti bekerja). Jangan mengandalkan server-side rewrite yang GitHub Pages tidak sediakan.
- Service Worker dan PWA harus didaftarkan dengan scope/path yang sesuai; uji installability, cache, refresh, navigasi langsung, offline, dan update cache pada URL GitHub Pages sebenarnya.
- Dokumentasikan URL publikasi setelah deployment benar-benar sukses. Jangan mengarang URL atau menyatakan sudah live sebelum workflow dan halaman berhasil diverifikasi.
- Jangan mengubah visibilitas repository menjadi public, mengubah pengaturan billing, atau membuka akses repository tanpa persetujuan eksplisit pengguna. Jika GitHub Pages tidak tersedia karena visibilitas/plan/restriksi repository, hentikan pada titik itu, jelaskan penyebab dan minta keputusan pengguna; jangan memindahkan hosting ke layanan lain secara diam-diam.

## 6. Performa dan kompatibilitas

Sediakan profil:
- Performance: tracking resolusi rendah, physics minimal, sasaran 30 FPS.
- Balanced: tracking menengah, physics ringan, sasaran 30 FPS.
- Quality: tracking lebih tinggi dan physics lebih lengkap, sasaran 30–60 FPS bila perangkat mampu.

Angka FPS adalah target, bukan jaminan. Terapkan adaptive quality, memory checks, capability detection, dan graceful fallback. Uji pada browser Android nyata; jangan hanya mengandalkan desktop emulation.

## 7. Urutan pengembangan

Kerjakan bertahap, jangan membuat seluruh sistem sekaligus tanpa tes:

1. **Core PWA:** app shell, dashboard, navigasi, project storage IndexedDB, import gambar, character library, service worker/cache.
2. **Sprite Editor:** auto/manual slicing, asset manager, character assembly, touch interactions.
3. **Bone Editor:** template, custom hierarchy, pivot, transform, auto-rig/manual rig, optional mesh.
4. **Tracking:** camera permission flow, face/body landmarks, calibration, smoothing controls, tracking test.
5. **Animation & Physics:** realtime control, manual presets, expressions, mouth shapes, light physics.
6. **Live Studio & Overlay:** compact studio, mic activity meter, backgrounds, recording capability checks, local overlay modes.
7. **Export & hardening:** project/avatar packages, ZIP/JSON backup, import validation, offline verification, Android performance.

Setiap fase harus punya acceptance criteria, tes, dan catatan hasil sebelum fase berikutnya dianggap selesai.

## 8. UI/UX requirements
- Desain modern, rapi, konsisten, mobile-first, touch-friendly.
- Hindari desktop editor yang hanya diperkecil ke layar HP.
- Tombol penting cukup besar, area sentuh jelas, panel tidak menutupi canvas secara permanen.
- Canvas editor mendukung gesture Android tanpa konflik dengan page scrolling.
- Navigasi dan label menggunakan Bahasa Indonesia yang konsisten.
- Sediakan empty states, progress, loading, error, warning, permission explanation, dan recovery feedback.
- Jangan membuat tombol dekoratif yang tidak bekerja. Fitur belum tersedia harus diberi status yang jujur.

## 9. GitHub workflow dan deliverables
- Repository: `rudicrash4/Vtuber-mobile`, branch utama `main`.
- Periksa struktur repository dan workflow yang sudah ada sebelum mengubahnya.
- Jangan menghapus file atau mengganti konfigurasi yang ada tanpa alasan dan penjelasan.
- Gunakan commit kecil dan pesan yang deskriptif.
- Pertahankan README dan `docs/SPECIFICATION.md` tetap sinkron dengan implementasi.
- Tambahkan dokumentasi setup, build, test, deployment, browser support, privacy, dan known limitations.
- Buat dan rawat GitHub Actions untuk test/build/deploy GitHub Pages; workflow harus dapat dipantau dan dijalankan dari GitHub mobile.
- Jangan mengklaim APK: produk ini adalah web app/PWA kecuali pengguna kelak meminta wrapper native secara eksplisit.
- Setiap rilis harus menyebut perubahan, tes yang dijalankan, dan keterbatasan yang diketahui.

## 10. Protokol kerja wajib untuk setiap tugas
1. Inspeksi repository, branch, file, dan workflow saat ini.
2. Ringkas status aktual dan rencana perubahan sebelum perubahan besar.
3. Implementasikan hanya ruang lingkup fase yang diminta/diizinkan pengguna.
4. Jalankan lint, unit tests, build, dan pemeriksaan yang relevan; jangan mengarang hasil tes.
5. Perbaiki kegagalan sebelum menyatakan selesai. Jika tidak dapat menjalankan tes, nyatakan dengan jelas.
6. Periksa diff untuk regression, file tak sengaja terhapus, secrets, dan dependency yang tidak perlu.
7. Perbarui dokumentasi serta changelog bila relevan.
8. Laporkan file yang berubah, commit/PR, hasil tes aktual, cara mencoba dari HP Android, dan masalah tersisa.
9. Jangan meminta pengguna menyalin banyak file secara manual jika perubahan dapat dilakukan langsung melalui repository/automation.
10. Jangan pernah memasukkan token, password, private key, atau credential ke source code/log.

## 11. Kriteria kualitas dan larangan

- Jangan menyalin UI, aset, merek, atau implementasi proprietary dari produk VTuber lain. Buat desain dan implementasi orisinal.
- Jangan menambahkan telemetry, analytics, upload, akun, atau cloud sync tanpa persetujuan eksplisit.
- Jangan mengklaim kompatibilitas universal.
- Jangan mengorbankan stabilitas dan privasi demi efek visual.
- Jangan mengimplementasikan fitur palsu atau tombol placeholder yang tampak berfungsi.
- Jangan mengubah keputusan produk yang telah dikonfirmasi tanpa mencatat alasan dan meminta persetujuan bila ruang lingkup berubah.
- Jangan menganggap dokumentasi ini sebagai bukti implementasi.
- Utamakan hasil yang benar-benar dapat diuji di HP Android.

**Instruksi awal saat prompt ini diberikan:** audit repository dan dokumen, laporkan kondisi aktual, susun backlog/acceptance criteria fase pertama, dan rencanakan workflow GitHub Actions + GitHub Pages. Periksa apakah GitHub Pages dapat diaktifkan untuk repository tanpa mengubah visibilitas atau billing. Laporkan prasyarat dan hambatan. Tunggu persetujuan pengguna sebelum implementasi besar atau perubahan pengaturan repository. Jangan langsung mengerjakan semua fase sekaligus.

**Catatan Fase 5 (0.5.0):** Animation Engine dan Physics bersifat prosedural, terpisah dari Tracking Engine, dengan satu scheduler. Hasil uji pengguna Fase 4 (tracking ~11 FPS, model mulus) menjadi syarat desain; jangan mengorbankan kemulusan demi FPS kamera dan jangan memalsukan angka FPS. Lihat `docs/FASE-5.md` dan `docs/ANIMATION.md`.
