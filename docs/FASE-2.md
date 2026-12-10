# Fase 2 — Sprite Editor

Label: **confirmed** = keputusan pengguna di spesifikasi; **rekomendasi teknis** = pilihan implementasi; **asumsi**; **tested** = benar-benar dijalankan (dengan keterangan lingkungannya).

## Ruang lingkup (confirmed, SPECIFICATION bagian 6 dan 9.1)

Auto/manual slicing, Asset Manager, Character Assembly, interaksi sentuh. Bone rigging, tracking, animasi, dan seterusnya termasuk fase berikutnya dan sengaja tidak dikerjakan.

## Keputusan desain

| Topik | Keputusan | Label |
|-------|-----------|-------|
| Deteksi otomatis | Connected-component 8 arah berbasis run per baris, dibaca per pita 256 baris agar memori kecil pada sheet besar; ambang alpha, area minimum, dan jarak gabung dapat diatur | rekomendasi teknis |
| Bagian yang menempel | Tidak dipisah otomatis; dipisah/diperbaiki manual lewat Pecah, Gambar, dan Gabung | confirmed (9.1) |
| Sumber sprite | Tidak pernah diubah. Bagian hanya menyimpan kotak (x, y, w, h) pada sheet asli; potongan digambar saat render | confirmed |
| Penamaan | Nama otomatis `bagian-N` (urutan baca) hanya saran; dapat diedit. Kategori default `custom`, tidak ditebak dari bentuk | confirmed (9.1) |
| Kategori/slot | Rambut belakang/depan/samping, kepala, mata, pupil, alis, mulut, leher, dada, perut, pinggang, aksesori, kustom. Slot boleh kosong | confirmed |
| Penempatan otomatis | "Susun otomatis" hanya saran awal (kepala di titik asal, detail wajah di sekitarnya, badan ditumpuk ke bawah); semua transform dapat dikoreksi | confirmed |
| Model layer | Pivot per layer (default tengah), rotasi, skala X/Y (negatif = cermin), opasitas, visibilitas, kunci, kelompok. Urutan awal mengikuti z kategori | rekomendasi teknis |
| Seleksi layer di kanvas | Utamakan piksel tidak transparan di titik ketukan, cadangan kotak pembatas | rekomendasi teknis |
| Batas | Maks 2000 bagian per sprite sheet; skala 0,05-20 | rekomendasi teknis |
| Penyimpanan | IndexedDB v2: store `parts` dan `assemblies`; autosave 0,5 detik setelah perubahan dan saat meninggalkan halaman | rekomendasi teknis |

## Acceptance criteria dan status

| # | Kriteria | Status |
|---|----------|--------|
| 1 | Deteksi otomatis memisahkan area terpisah dengan kotak yang akurat; noise dapat disaring | **Tested** unit (14 tes) dan browser |
| 2 | Bagian menempel dapat diperbaiki manual (pecah, gambar, gabung, rapatkan) | **Tested** browser: pecah, gambar, rapatkan (kasus tanpa piksel), pindah. Gabung dan pecah horizontal **belum diuji di browser** (geometri diuji unit) |
| 3 | Kotak dapat dipindah dan diubah ukuran dengan sentuh; undo/redo | **Tested** browser: pindah, undo, redo. Ubah ukuran dari sudut **belum diuji di browser** (geometri diuji unit) |
| 4 | Asset Manager: pratinjau, ganti nama, kategori, hapus | **Tested** browser. "Ganti" sprite belum ada |
| 5 | Rakitan: geser, rotasi, skala, pivot, urutan, visibilitas, opasitas, kunci | **Tested** browser (rotasi dan skala lewat handle, pivot tanpa menggeser tampilan, kunci mencegah geser) |
| 6 | Kelompok dan perataan | **Tested** browser (geser satu anggota menggeser kelompok; rata kiri) |
| 7 | Gestur: pan, pinch zoom, roda mouse | **Tested** dengan sentuhan sintetis (CDP) pada halaman uji gestur; pinch, pan satu jari, ketukan, pembatalan drag alat. Roda mouse belum diuji |
| 8 | Autosave dan pemulihan | **Tested** browser: simpan otomatis, reload memulihkan proyek dan rakitan |
| 9 | Integritas data: duplikat memetakan ulang id, hapus berantai | **Tested** browser (duplikat, hapus aset) |
| 10 | Migrasi DB v1 ke v2 | Tes unit `db.v2.test.ts` ada; berjalan di CI. **Tidak diuji di browser** (uji browser memakai database baru) |
| 11 | Berjalan di Android nyata | **Belum diuji** |

## Hasil pengujian aktual

Lingkungan penyusun (tanpa akses npm, jadi dependency tidak terpasang):

- **Tes unit murni:** 75 tes lulus (validasi 14, geometri 17, slicing 14, history 6, viewport 4, placement 5, operasi layer 15), dijalankan lewat `tsx` dengan shim `vitest` minimal. Ini bukan Vitest asli.
- **Typecheck TypeScript** dengan stub untuk paket yang tidak terpasang: bersih (selain error `implicit any` yang hanya berasal dari stub `idb`).
- **Uji alur di Chromium headless:** 50 pemeriksaan lulus, 0 console error. Aplikasi di-bundle dengan `esbuild` dan memakai shim tipis `idb` di atas IndexedDB asli browser, viewport 412x915 dengan sentuhan. Sheet uji sintetis (8 bagian terpisah dan 1 pasangan menempel). Ini bukan Android nyata, bukan build Vite/Workbox, dan Service Worker tidak ikut diuji.
- Skrip uji browser belum masuk repository. Kandidat pekerjaan berikutnya: e2e Playwright di CI.

Verifikasi yang sebenarnya untuk tes Vitest, `db.v2.test.ts`, dan build produksi terjadi saat workflow CI berjalan di PR ini.

## Checklist uji manual di Chrome Android (dilakukan pengguna setelah deploy)

1. Buka situs, buat proyek, impor sprite sheet PNG transparan dengan beberapa bagian terpisah.
2. Di Pustaka tekan **Slicing**, lalu **Deteksi otomatis**. Pastikan jumlah dan kotak bagian masuk akal.
3. Ubah ukuran dari sudut kotak, **Pecah** satu kotak, **Gabung** dua kotak, **Gambar** kotak baru, lalu **Undo**.
4. Beri nama dan kategori beberapa bagian. Tutup tab, buka lagi: bagian harus tetap ada.
5. Buka **Rakit**: **Susun otomatis**, lalu geser layer dengan satu jari, cubit dua jari untuk zoom, geser kanvas dengan dua jari.
6. Putar dan skala lewat handle ungu, atur pivot, kelompokkan dua layer, ratakan, kunci satu layer.
7. Pastikan halaman tidak ikut ter-scroll saat menyeret di atas kanvas, dan tombol cukup besar untuk jari.
8. Coba sheet besar (mis. 4000x4000) dan catat apakah deteksi terasa lambat atau gagal. Hasil ini menentukan batas ukuran di spesifikasi bagian 7.
9. Catat versi Chrome, model perangkat, dan masalah yang ditemukan.

## Keterbatasan yang diketahui

- Hit-test layer memakai piksel di titik ketukan; bagian sangat tipis sulit diketuk. Pilih lewat tab Layer sebagai cadangan.
- Layer yang saling menutupi: layer paling depan yang terpilih. Sembunyikan layer penutup atau pilih lewat tab Layer.
- Kelompok tidak bersarang; hanya satu tingkat.
- Mesh deformation, bone, dan keyframe belum ada (fase berikutnya).
- Rename/hapus memakai dialog bawaan browser (`prompt`/`confirm`).
- Deteksi ulang menggantikan seluruh bagian sheet dan menghapus layer yang memakainya (ada konfirmasi).
- Belum ada pintasan keyboard di editor.
- Belum ada `package-lock.json` (lihat DEPLOYMENT.md).
