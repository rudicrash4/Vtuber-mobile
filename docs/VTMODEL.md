# Format `.vtmodel` (Fase 6.3, versi 2 sejak Fase 6.4)

Paket satu model karakter: tekstur, bagian (sprite), rakitan (layer), dan rig (bone + binding). Satu berkas, tidak di-flatten.
Kode: `src/core/vtmodel/` (murni), `Store.collectModel` / `Store.importModel` (`src/storage/db.ts`), tombol di panel Model halaman **Rakit**.

## Isi paket (ZIP, hanya metode STORED)
| Berkas | Isi |
|---|---|
| `manifest.json` | `format: "vtmodel"`, `formatVersion`, `appVersion`, `createdAt`, nama, jumlah, dan ukuran + CRC32 setiap berkas |
| `model.json` | nama model |
| `assembly.json` | layer (urutan array = urutan z, indeks 0 paling belakang): posisi, rotasi, skala, pivot, opasitas, visibilitas, kunci, grup |
| `rig.json` | template, bone (hirarki `parentId`, posisi, rotasi, panjang, batas) dan binding layer→bone |
| `parts.json` | bagian (kotak pada sprite sheet) dari sheet yang dipakai |
| `assets.json` | metadata sprite sheet |
| `config.json` | **(v2, opsional)** konfigurasi karakter: Eye/Pupil/Eyebrow/Head Rig, pemetaan Mouth Multi-Texture (termasuk Sedih dan vokal), pengaturan ekspresi, Hair Physics (kekuatan per kelompok), kedip, lip sync mikrofon |
| `textures/tNNNN.(png\|jpg\|webp)` | byte gambar asli (tidak di-encode ulang) |

Tidak disimpan: riwayat editor, pengaturan workspace, kalibrasi tracking, pilihan kamera, profil performa, status mikrofon.

## Alur ekspor
Simpan perubahan tertunda → `collectModel` (baca-saja; semua bagian dari sheet yang dipakai) → validasi → `buildPackage` → simpan lewat unduhan browser (`webFiles.saveFile`). Nama: `<nama-model>.vtmodel`.

## Alur impor
Pilih berkas → `parsePackage` (validasi ketat **sebelum** menyentuh database) → `importModel`: satu transaksi IndexedDB (`readwrite` atas assets/parts/models/model_assemblies/model_rigs/projects). Gagal di mana pun → transaksi dibatalkan, data lama tidak berubah. Hasil: **model baru** di proyek aktif (nama unik, mis. "Model X (salinan)"), aset dan bagian diberi UUID baru; id layer dan bone dipertahankan; model baru menjadi model aktif dan langsung bisa diedit.

## Keamanan dan batas
- Tidak ada skrip/kode dari berkas yang dijalankan; semua isi dianggap data tak tepercaya.
- Nama berkas dalam ZIP dibatasi daftar putih (`manifest.json`, …, `textures/tNNNN.ext`); jalur tidak aman (`..`, `/`, `\`, duplikat) ditolak (cegah path traversal).
- ZIP64, multi-disk, terenkripsi, dan metode selain STORED ditolak (deflate hanya bila ada fungsi inflate yang disuntik; aplikasi menyediakannya lewat `DecompressionStream` dengan batas keluaran).
- Batas dicek **sebelum** membaca data: paket 160 MB, tekstur 48 MB, JSON 8 MB, 64 aset, 6000 bagian, 2000 layer, dimensi tekstur 16384, 72 entri.
- CRC32 dan ukuran tiap berkas diverifikasi terhadap manifest; ukuran PNG (IHDR) harus cocok dengan metadata; kotak bagian harus di dalam sheet; rig divalidasi (`validateRig`); binding harus merujuk layer/bone yang ada.
- Versi format lebih baru dari aplikasi ditolak dengan pesan "Perbarui aplikasi". Versi lama dimigrasi lewat tabel `MIGRATIONS` (1→2 tersedia).
- Batas model per proyek (12) dihormati; tombol Impor nonaktif bila penuh.

## Konfigurasi (v2)
Diekspor dari pengaturan saat ini (`extractConfig`). Saat impor, `sanitizeModelConfig` memakai sanitizer yang sama dengan penyimpanan aplikasi (nilai liar dibatasi), membuang referensi ke layer/bone yang tidak ada dalam paket, lalu aplikasi menanyakan apakah konfigurasi diterapkan ke pengaturan saat ini (kamera, profil, kalibrasi tidak diubah). Pengaturan rig tersimpan global/per proyek (bukan per model), sehingga menerapkan konfigurasi menimpa pengaturan yang ada; bila ditolak, model tetap terimpor tanpa pengaturan.

## Kompatibilitas
Format versi 2. Paket versi 1 (0.6.4) tetap dapat diimpor lewat migrasi 1→2 (tanpa konfigurasi); `config.json` yang diselipkan pada paket v1 diabaikan. Paket dari versi lebih baru ditolak dengan pesan "Perbarui aplikasi". Perubahan yang tidak kompatibel menaikkan `formatVersion` dan menambah migrasi. Proyek lama tidak terpengaruh (DB tetap v4).

## Uji
Unit: `src/core/vtmodel/vtmodel.test.ts` dan `config.test.ts` (v2, kompatibilitas v1, konfigurasi liar; zip, round-trip, rusak/dimanipulasi, path traversal, batas ukuran, migrasi); penyimpanan (CI, `fake-indexeddb`): `src/storage/db.vtmodel.test.ts`; browser (CI, Chromium): `e2e/vtmodel.mjs`. Belum diuji di perangkat Android fisik.
