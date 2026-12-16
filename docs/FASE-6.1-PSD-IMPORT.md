# Fase 6.1 — PSD Importer di Pustaka (laporan implementasi, 0.6.1)

Status: diimplementasikan di branch `feature/psd-import-library`, menunggu review. Diuji di tes unit, tes adaptor dengan ag-psd asli, dan Chromium headless. **Belum diuji di Android fisik** (termasuk perangkat entry-level).

## Yang berfungsi (teruji)
- Tombol "Impor PSD" di Pustaka; hanya `.psd` (format lain ditolak dengan pesan jelas; PSB tidak didukung).
- Struktur layer/grup dibaca; daftar berhirarki dengan lipat/buka, centang tiga keadaan (memilih grup = memilih layer anaknya, sehingga tidak ada impor ganda), jumlah layer/grup, ukuran dokumen.
- Pratinjau per layer (didekode sesuai permintaan lalu dilepas).
- Ganti nama dan kategori per layer; saran kategori deterministik dari nama layer/grup (bukan AI).
- Layer tersembunyi tidak dipilih bawaan, tetapi dapat ditampilkan dan dipilih. Layer kosong/adjustment tidak dapat dipilih. Layer bernama background/sketch/guide tidak dipilih bawaan (saran saja).
- Hasil: satu aset PNG atlas transparan + bagian per layer, dipangkas ke piksel terlihat. Metadata: posisi dokumen (`source.left/top`), urutan tumpukan (`source.stack`), path grup, opacity, blend mode, nama asli.
- Penyimpanan atomik (satu transaksi IndexedDB); kegagalan = tidak ada aset setengah jadi. Berkas PSD asli tidak pernah diubah. Rakitan dan rig tidak diubah.
- PNG lama dan proyek lama tidak terpengaruh (field baru opsional; DB tetap v4).

## Peringatan kompatibilitas
Ditampilkan per layer, tanpa mengubah piksel diam-diam: blend mode, clipping mask, adjustment layer (dilewati), smart object (hanya hasil render), layer effects (tidak diekspor), teks, vektor, mask (tidak diterapkan), mode warna non-RGB.

## Batas (asumsi konservatif, belum diukur di perangkat)
Berkas 100 MB; dokumen 8192 px sisi / 64 juta piksel; 300 layer; 36 juta piksel per layer; 80 juta piksel total terpilih; atlas maks 4096 px (dipecah otomatis). Layer didekode satu per satu (dua kali: ukur lalu gambar) dan dilepas segera; satu atlas hidup pada satu waktu.

## Keterbatasan yang diketahui
- Parse berkas sinkron di thread utama: UI dapat terhenti sesaat pada PSD besar dan tidak bisa dibatalkan di tengah parse (hanya antar layer/tahap). Tidak memakai Worker.
- Mask, blend, clipping, effects tidak diterapkan ke piksel; opacity disimpan sebagai metadata, tidak dipanggang. 16-bit dikonversi ke 8-bit (byte tinggi); 32-bit tidak didukung.
- Pengaturan otomatis posisi PSD saat menambah ke rakitan belum ada (posisi tersimpan di metadata).
- Pengukuran waktu/memori di Android fisik belum dilakukan.

## Library dan lisensi
`ag-psd` 34.x, lisensi MIT, © Agamnentzar (https://github.com/Agamnentzar/ag-psd). Dependensi: `pako` (MIT/Zlib), `base64-js` (MIT). Dimuat malas lewat `import()`; hanya `src/platform/web/psdReader.ts` yang mengimpornya. Tidak ada kode yang disalin; berjalan sepenuhnya di perangkat tanpa jaringan.

## Pengujian
- `src/core/psd/psd.test.ts`: kategori, hirarki, urutan, hidden/kosong, seleksi tanpa duplikasi, trim, atlas, batas, pipeline (offset negatif, alpha, rollback, batal, gagal gambar, layer tak terbaca).
- `src/platform/web/psdReader.test.ts`: PSD nyata dibuat dengan ag-psd (grup bersarang, offset, hidden, opacity, alpha, fitur, berkas rusak/terpotong).
- `src/storage/db.psd.test.ts`: transaksi atomik/rollback, tidak menyentuh model/rakitan/rig, PNG lama tetap bekerja (dijalankan di CI).
- E2E Chromium headless (54 pemeriksaan): alur lengkap, piksel atlas, 360/390/430/landscape/desktop, regresi lama (58, 76, 53) tetap hijau. Skrip e2e berada di luar repo; hasil tidak mewakili Android fisik.

## Spesifikasi awal
Persyaratan asli (alur UI, parsing, pemetaan, batas, privasi, tes wajib) mengikuti permintaan Fase 6.1; riwayat spesifikasi ada di git (commit f1666fb).
