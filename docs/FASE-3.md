# Fase 3 — Bone Editor, redesain UX editor, ikon SVG (0.3.0)

Label: **confirmed** = permintaan pengguna; **rekomendasi teknis**; **asumsi**; **tested** = benar-benar dijalankan (dengan keterangan lingkungan).

## Ruang lingkup
Sesuai permintaan pengguna: (A) redesain Slicer dan Rakit, (B) ikon SVG, (C) Bone Editor. Tracking wajah/tubuh dan fitur Fase 4 **sengaja tidak dikerjakan**.

## Keputusan desain
| Topik | Keputusan | Label |
|---|---|---|
| Shell editor | `workspace.ts`: header (kembali, judul, status simpan, Undo/Redo, menu), kanvas, toolbar bawah tetap, bottom sheet dengan pegangan (seret, ketuk, panah atas/bawah) dan tinggi pilihan pengguna disimpan di localStorage | confirmed + rekomendasi |
| Layar lebar | >= 900 px: panel kiri (bagian/layer/tulang), kanvas tengah, inspector kanan; panel dapat disembunyikan | confirmed |
| Scroll | Halaman tidak di-scroll; hanya daftar/inspector | confirmed |
| Ikon | `src/icons.ts`, SVG inline `currentColor`, aria-label; tes memindai emoji | confirmed |
| Model rig | Rig kaku: bone = pivot + endpoint (panjang di sumbu X lokal), posisi/rotasi relatif induk; layer terikat 1:1 ke bone | rekomendasi |
| Batas rotasi | Min/maks per bone, membatasi pose pratinjau | confirmed |
| Template | tubuh-penuh, tubuh-rambut, setengah-badan, kepala-saja; proporsi dari kerangka sprite; dapat dimodifikasi bebas | confirmed + rekomendasi |
| Auto-rig | Draf dari kategori; rambut/aksesori satu bone per layer menggantung dari kepala | confirmed (draf) |
| Validasi | id ganda, induk hilang, induk diri sendiri, siklus, angka/batas tidak valid, ikatan ganda/hilang, maks 200 bone | rekomendasi |
| DB | v3, store `rigs`; migrasi `<3` hanya membuat store | rekomendasi |

## Acceptance criteria dan status
| # | Kriteria | Status |
|---|---|---|
| 1 | Slicer canvas-first, daftar bagian dengan thumbnail/cari/filter/urut, inspector, aksi cepat | **Tested** Chromium headless |
| 2 | Rakit: daftar layer (visibilitas, kunci, grup), seleksi dua arah, reorder sentuh, transform, multi-select, perataan | **Tested** Chromium headless |
| 3 | Responsif 360/390/430 px: tanpa overflow horizontal, target sentuh >= 44 px, panel tidak menutupi toolbar/kanvas | **Tested** Chromium headless (viewport, bukan perangkat nyata) |
| 4 | Layar lebar 1280x800: 3 kolom, panel dapat disembunyikan | **Tested** Chromium headless |
| 5 | Tidak ada emoji sebagai ikon | **Tested** (tes pemindai ditulis; dijalankan di CI. Pemindaian regex manual bersih) |
| 6 | Bone dari template dan dari nol; hirarki; pivot/endpoint; rotasi dan batas | **Tested** unit (31 tes rig, 12 tes template/auto-rig) + browser |
| 7 | Auto-rig draf dan mapping manual | **Tested** unit + browser |
| 8 | Pratinjau pose dan animasi uji (tidak disimpan) | **Tested** browser |
| 9 | Autosave dan pemulihan rig setelah reload | **Tested** browser |
| 10 | Migrasi DB v2 ke v3, validasi saat simpan, duplikat/hapus proyek | Tes `db.v3.test.ts` ditulis; **berjalan di CI, belum dijalankan lokal** |
| 11 | Berjalan di Android nyata | **Belum diuji** |

## Hasil pengujian aktual
Lingkungan penyusun tanpa akses npm (dependency tidak terpasang):
- Unit murni lewat `tsx` + shim `vitest` (bukan Vitest asli): rig 31, template/auto-rig 12, listing 8, operasi layer 17 lulus; suite fase 1-2 lainnya lulus pada sesi sebelumnya.
- Typecheck dengan stub paket: bersih (selain noise `implicit any` dari stub `idb`).
- E2E Playwright/Chromium headless (bundle `esbuild`, shim `idb` di atas IndexedDB asli): **114 pemeriksaan lulus, 0 gagal, 0 error konsol** (slicer, rakit, tulang, 360/390/430 px, layar lebar). Putaran pertama menemukan bug UX (header panel terlalu tinggi menutupi daftar) yang diperbaiki; empat kegagalan berikutnya berasal dari ekspektasi tes yang salah, bukan aplikasi, dan tes diperbaiki.
- Bukan Android nyata, bukan build Vite/Workbox; Service Worker tidak diuji. Skrip e2e belum masuk repository.
- Build produksi, Vitest asli, `db.test/db.v2/db.v3` diverifikasi oleh CI pada PR ini.

## Checklist uji manual di Chrome Android
1. Buka Slicer: pastikan kanvas terlihat, panel bisa ditarik/ditutup, daftar bisa dicari/difilter.
2. Rakit: ketuk layer di kanvas dan di daftar, seret pegangan untuk urutan, mode Banyak, kelompokkan.
3. Tulang: pilih template, seret untuk menambah bone, ubah pivot/endpoint, atur batas rotasi, geser slider pose, tekan Uji.
4. Auto-rig, lalu perbaiki Mapping.
5. Tutup tab dan buka lagi: rig tetap ada. Periksa kenyamanan sentuhan dan tombol yang tertutup panel/keyboard.
6. Catat versi Chrome, perangkat, masalah.

## Keterbatasan
- Rig kaku; tanpa mesh/bobot. Satu layer = satu bone. Pose tidak disimpan.
- Reorder layer dinonaktifkan saat filter aktif.
- Sebagian dialog masih `prompt`/`confirm`.
- Belum ada pintasan keyboard; belum ada `package-lock.json`.
