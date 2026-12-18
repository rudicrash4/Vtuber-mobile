# Fase 6.2 — PSD sebagai aset karakter berlapis

Status: **diimplementasikan (0.6.2)**, menunggu review PR. Bagian implementasi di bawah; rancangan awal dipertahankan sebagai acuan. Pembeda dari rancangan: penyimpanan tetap atlas + bagian per layer (lihat Batasan).

## Laporan implementasi
- `src/core/psdPlacement.ts` (murni, teruji): PSD → layer rakitan pada koordinat dokumen, urutan, opacity, visibilitas, grup bersarang; tidak menimpa/menggandakan.
- `src/psdPreview.ts` + kartu Pustaka: satu kartu per aset PSD, pratinjau komposisi dokumen.
- Rakit: tombol Tambah semua layer PSD; Susun otomatis dan Tambah memakai posisi PSD; tombol geser per baris dihapus; header panel tidak lagi memakan area gulir.
- Batasan tersisa: atlas > 4096 px menjadi beberapa kartu; mask/blend/clipping/efek tidak diterapkan; pratinjau komposit mengabaikan blend mode; belum Android fisik.


## Tujuan

PSD yang diimpor harus menjadi satu entri aset karakter di Pustaka, bukan sekumpulan sprite sheet atlas. Dokumen PSD dan hierarki layer/grup dipertahankan sebagai struktur karakter yang dapat dipetakan dan dirakit.

## Perilaku yang diwajibkan

1. **Satu aset PSD di Pustaka**
   - Satu file PSD menghasilkan satu kartu aset.
   - Pratinjau kartu menampilkan komposisi gabungan PSD sesuai tampilan dokumen.
   - Informasi dokumen, ukuran kanvas, layer, grup, urutan, visibilitas, opacity, dan posisi layer tetap tersedia.
   - Layer tidak diratakan menjadi satu bitmap untuk proses rigging.

2. **Struktur layer dipertahankan**
   - Setiap layer piksel yang didukung tetap menjadi bagian independen.
   - Grup PSD dipertahankan sebagai hubungan induk/anak dan urutan tumpukan.
   - Posisi asli layer pada kanvas PSD dipertahankan.
   - Layer tersembunyi tetap tersimpan sebagai tersembunyi.
   - Fitur Photoshop yang belum didukung harus diberi peringatan eksplisit.

3. **Pemetaan nama dan kategori**
   - Pengguna dapat mengganti nama layer dan menentukan kategori bagian.
   - Pemetaan tidak mengubah nama asli atau struktur sumber PSD.
   - ID internal stabil dan terpisah dari nama yang dapat diedit pengguna.

4. **Perakitan otomatis**
   - Saat aset PSD dipilih untuk Assembly, bagian yang dipetakan dimasukkan sekaligus.
   - Posisi, ukuran, urutan tumpukan, visibilitas, opacity, dan relasi grup dari PSD dipakai sebagai dasar penempatan.
   - Transform awal memakai koordinat dokumen PSD, bukan saran penempatan generik berdasarkan kategori.
   - Tiap layer tetap dapat dipilih, dipindah, diubah pivot, dan diikat ke bone secara independen.
   - Penambahan tidak boleh menimpa rakitan atau rig yang sudah ada.

5. **Penyimpanan dan kompatibilitas**
   - Penyimpanan dilakukan atomik.
   - Proyek lama yang memakai PNG atlas tetap dapat dibuka.
   - Migrasi IndexedDB bersifat aditif dan tidak menghapus aset lama.
   - Bundle membawa struktur layer, metadata posisi, dan data piksel; tidak menyimpan referensi blob sementara dari sesi parser.

6. **Antarmuka mobile**
   - Daftar layer dan grup dapat digulir dengan sentuhan pada layar sempit.
   - Header dan tombol aksi bawah tetap terlihat; daftar menjadi area scroll utama.
   - Gestur sentuh tidak memblokir scroll vertikal.

## Strategi implementasi

- Tambahkan model domain PSD bundle yang bebas DOM dan IndexedDB.
- Pisahkan parser PSD, penyimpanan bundle, preview komposit, dan adapter Assembly.
- Simpan data piksel per layer sebagai aset lokal dengan ID, metadata dokumen, dan pohon layer.
- Buat konversi PSD bundle ke bagian/layer Assembly yang deterministik dan teruji.
- Pertahankan jalur impor PNG dan pembukaan proyek lama.
- Muat parser secara malas agar ukuran awal PWA tidak membengkak.

## Kriteria penerimaan

- PSD berisi beberapa layer dan grup muncul sebagai satu kartu di Pustaka.
- Preview Pustaka memperlihatkan komposisi dokumen, bukan strip atlas.
- Struktur grup, urutan, posisi, ukuran, visibilitas, dan opacity layer tetap tersedia.
- Mengganti nama/kategori tidak mengubah struktur dan koordinat sumber.
- Satu aksi menambahkan semua bagian yang dipetakan ke Assembly pada koordinat PSD yang benar.
- Tiap bagian dapat dipilih dan di-rig secara terpisah.
- Nested group dan layer tersembunyi tetap mempertahankan status/relasinya.
- Panel daftar layer dapat digulir pada viewport Android kecil.
- Tes unit, typecheck, build, dan tes browser lulus; uji Android dicatat terpisah.

## Batasan

- Ini bukan integrasi Live2D Cubism SDK dan bukan format MOC3.
- Efek Photoshop, adjustment, smart object, clipping, mask, blend mode, teks, dan vektor hanya didukung jika hasilnya dapat direproduksi dengan benar; selain itu tampilkan batasan.
- File PSD tidak dikirim ke server. Parsing dan penyimpanan dilakukan lokal.
