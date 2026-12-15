# Fase 6.1 — PSD Importer di Pustaka

Status: **spesifikasi implementasi; belum menjadi fitur aplikasi**.
Target: menambahkan impor Adobe Photoshop `.psd` langsung dari halaman **Pustaka**. Fitur ini adalah sumber aset tambahan; alur PNG/Sprite Sheet yang sudah ada tidak boleh rusak.

## 1. Tujuan dan pengalaman pengguna

Pengguna membuka **Pustaka → Import PSD**, memilih file PSD dari penyimpanan perangkat, meninjau struktur layer, memperbaiki pemetaan bagian tubuh bila diperlukan, lalu mengimpor layer terpilih sebagai aset PNG transparan ke proyek aktif.

Mode kerja adalah **hybrid**:
- Otomatis: baca struktur PSD, nama layer, grup, urutan, visibilitas, posisi, ukuran, dan gunakan aturan nama untuk menyarankan kategori bagian.
- Manual: pengguna dapat memperbaiki kategori, nama, grup, pilihan layer, serta hubungan bagian yang tidak dikenali.
- Jangan pernah mengklaim AI vision atau pemisahan anatomi otomatis. Versi awal memakai metadata/nama/struktur PSD, bukan model AI.

## 2. Alur UI

1. Tombol **Import PSD** tersedia di halaman Pustaka berdampingan dengan impor PNG yang sudah ada.
2. Pemilih file Android menerima `.psd`; format lain ditolak dengan pesan yang jelas.
3. Layar analisis menampilkan nama file, dimensi dokumen, jumlah layer/grup, ukuran file, dan progres.
4. Layar pemetaan menampilkan pohon grup/layer dengan thumbnail jika dapat dibuat, nama asli, visibilitas, kategori yang disarankan, dan status pilihan impor.
5. Pengguna dapat:
   - memilih/membatalkan pilihan layer dan grup;
   - memperluas/meringkas grup;
   - mengubah nama hasil;
   - mengubah kategori/slot (head, face, eyes, pupils, eyebrows, mouth, hair front/back/side, neck, chest, abdomen, waist, accessories, custom);
   - mengabaikan layer dekorasi/background;
   - meninjau preview komposit dan preview layer individual;
   - membatalkan sebelum menulis ke IndexedDB.
6. Layar konfirmasi menunjukkan estimasi jumlah aset dan kebutuhan memori.
7. Setelah impor sukses, aset dan bagian muncul di Pustaka dan bisa langsung ditambahkan ke model aktif melalui alur Assembly yang sudah ada.

Semua teks UI menggunakan Bahasa Indonesia dan kontrol sentuh minimal 44 px. Pada lebar 360 px, pohon layer dan preview tetap dapat digunakan tanpa scroll halaman utama; gunakan panel/bottom sheet yang sesuai pola workspace yang ada.

## 3. Persyaratan parsing PSD

- Parser harus berjalan di browser Web/PWA (tanpa server, backend, API key, Node runtime di perangkat, atau CDN).
- Evaluasi library PSD TypeScript/JavaScript yang kompatibel dengan browser, ukuran bundle, aktivitas pemeliharaan, lisensi, kemampuan membaca layer/group dan mengekspor piksel layer. Pertimbangkan `ag-psd` sebagai kandidat, tetapi verifikasi versi, lisensi, dan kemampuan aktual sebelum memilih.
- Dependensi dibundel saat build dan dimuat malas hanya ketika PSD Importer dibuka.
- Baca hierarki grup/layer, nama, urutan tumpukan, visibility, opacity, posisi/offset, dimensi, dan piksel layer yang tersedia.
- Ekspor setiap layer terpilih sebagai PNG RGBA dengan kanvas dokumen yang sama atau metadata offset ekuivalen. Pertahankan koordinat asli sehingga susunan karakter tidak bergeser.
- Pertahankan parent/group path dan urutan tumpukan dalam metadata sumber.
- Jangan meratakan seluruh PSD menjadi satu gambar kecuali sebagai preview komposit.
- Jangan mengubah file PSD asli.
- Blend mode, clipping mask, adjustment layer, smart object, efek layer, teks, vector shape, dan fitur Photoshop khusus mungkin tidak dapat direproduksi sempurna. Deteksi bila memungkinkan, jelaskan keterbatasan pada preview, dan jangan diam-diam menganggap hasil sama dengan Photoshop.
- Layer tersembunyi tidak diimpor secara default, tetapi dapat dipilih manual.
- Grup dapat diperlakukan sebagai wadah; jangan otomatis membuat aset duplikat dari grup dan anak-anaknya sekaligus.
- Jika parser tidak dapat mengekstrak piksel layer tertentu, tampilkan status dan alasan, lalu izinkan pengguna melewatinya.

## 4. Pemetaan otomatis

Gunakan aturan deterministik dan dapat diuji berdasarkan nama layer serta path grup. Normalisasi huruf besar/kecil, spasi, tanda hubung, underscore, dan alias umum, termasuk akhiran kiri/kanan seperti `_L`, `_R`, `Left`, `Right`.

Contoh:
- `head`, `kepala`, `face`, `wajah` → Head/Face sesuai konteks.
- `eye_l`, `left eye`, `mata kiri` → Eye Left.
- `pupil_r`, `right pupil` → Pupil Right.
- `hair_front`, `rambut depan` → Hair Front.
- `neck`, `leher` → Neck.
- `chest`, `dada` → Chest.
- `stomach`, `abdomen`, `perut` → Abdomen.
- `background`, `bg`, `sketch`, `reference`, `guide` → saran abaikan, bukan penghapusan otomatis.

Aturan tidak boleh menebak dari piksel anatomi. Nama yang tidak dikenal tetap kategori Custom/Belum dipetakan. Semua saran dapat diubah sebelum impor.

## 5. Integrasi data dan penyimpanan

Audit implementasi Fase 6 terlebih dahulu. Jangan mengasumsikan struktur DB dari dokumen lama; gunakan tipe dan API Store yang benar-benar ada di branch target.

- Simpan hasil layer sebagai aset PNG melalui jalur penyimpanan aset yang sudah ada, lalu buat Parts dengan kategori dan metadata sumber PSD.
- Setiap layer hasil impor mendapat ID stabil sendiri; semua referensi layer menggunakan ID aset/bagian sesuai kontrak saat ini.
- Simpan metadata sumber seperlunya: nama file sumber, path grup/layer, urutan, offset/dimensi dokumen. Jangan menyimpan seluruh file PSD mentah secara default.
- Gunakan transaksi IndexedDB atau strategi staging + commit agar kegagalan tidak meninggalkan impor setengah jadi.
- Batalkan/rollback jika decoding, validasi, atau penyimpanan gagal.
- Jangan mengubah assembly atau rig model aktif secara otomatis. Setelah impor, pengguna menambahkan bagian ke Assembly secara eksplisit.
- Jangan mengubah atau menghapus aset lama, dan jangan merusak multi-model Fase 6.
- Jika perlu perubahan skema, buat migrasi idempoten dan tes data lama. Hindari migrasi bila metadata bisa ditambahkan secara kompatibel.

## 6. Batas ukuran dan performa Android

- Gunakan validasi file/dimensi/piksel/memori yang sudah ada sebagai dasar; audit batas aktual sebelum menetapkan angka.
- PSD berukuran besar dapat menghabiskan RAM berkali-kali ukuran file. Jangan memuat/mendekode semua layer menjadi bitmap penuh sekaligus.
- Proses layer satu per satu atau dalam batch kecil; lepaskan ImageBitmap/canvas/buffer sementara setelah encoding.
- Tampilkan progres, tombol Batal, dan penanganan tab/perangkat kehabisan memori.
- Jangan membekukan UI: gunakan worker hanya bila parser dan bundling browser benar-benar mendukungnya; fallback main thread harus memberi progres dan membatasi pekerjaan per batch.
- Terapkan batas jumlah layer, dimensi, total piksel, dan perkiraan memori yang realistis. Pesan harus menyarankan PSD lebih kecil atau impor sebagian layer bila batas terlampaui.
- Uji file dengan banyak layer, layer tersembunyi, grup bertingkat, dan dokumen besar pada viewport ponsel. Pengujian performa A07 fisik tetap checklist pengguna; jangan mengklaim telah lulus bila belum diuji.

## 7. Privasi dan keamanan

- Seluruh parsing dan konversi dilakukan lokal di browser.
- Tidak ada upload ke server, telemetry, akun, atau API eksternal.
- Validasi input sebagai data pasif; jangan menjalankan skrip/embedded content.
- Bersihkan object URL, canvas, bitmap, worker, dan buffer saat batal, sukses, atau halaman ditutup.
- Jangan log isi gambar atau data pribadi.

## 8. Pengujian wajib

### Unit tests
- Normalisasi nama dan alias kategori.
- Mapping kiri/kanan dan nama yang ambigu.
- Struktur grup bersarang, urutan, visibility, opacity, offset.
- Pemilihan layer/grup dan pencegahan impor ganda parent + child.
- Konversi layer ke PNG dengan alpha dan ukuran dokumen yang benar.
- Batas file/dimensi/jumlah layer/total piksel/perkiraan memori.
- Pembatalan, kegagalan parser, rollback penyimpanan, dan cleanup resource.
- Integrasi aset/parts dan tidak berubahnya model/assembly/rig yang sudah ada.

### Fixture/integration
- PSD sederhana berisi beberapa layer.
- PSD dengan grup bersarang.
- Layer tersembunyi dan layer kosong.
- Nama layer tidak dikenal.
- Layer dengan offset negatif/di luar kanvas jika parser mengizinkan.
- PSD dengan fitur Photoshop yang tidak didukung, untuk memastikan warning.
- Uji tidak mengubah jalur impor PNG dan proyek lama.

### UI/E2E
- 360 px, 390 px, 430 px, landscape, dan desktop.
- Alur batal, mapping manual, impor sebagian, impor sukses, error format/ukuran.
- Pustaka menampilkan hasil dan aset dapat dipakai di model aktif.

Jalankan seluruh tes proyek, typecheck, build produksi, pemeriksaan base path `/Vtuber-mobile/`, dan workflow GitHub Actions.

## 9. Dokumentasi dan batasan rilis

- Tambahkan `docs/FASE-6.1-PSD-IMPORT.md` sebagai laporan implementasi setelah fitur selesai (ubah status dokumen ini dari spesifikasi menjadi hasil aktual).
- Perbarui README, CHANGELOG, dan SPECIFICATION hanya sesuai kemampuan yang benar-benar diuji.
- Naikkan versi patch/minor secara konsisten setelah memeriksa konvensi repo dan fase rilis; jangan mengklaim dukungan PSB.
- Cantumkan lisensi parser yang dipilih dan atribusi/notice yang diwajibkan.
- Laporkan batas PSD yang didukung dan fitur Photoshop yang tidak didukung secara eksplisit.

## 10. Workflow

1. Audit README, dokumen fase, arsitektur, tipe model/asset/part, Store, UI Pustaka, validasi PNG, dan tes aktual di branch `main`.
2. Implementasikan hanya PSD Importer di Pustaka; jangan mengubah tracking, animation, bone, atau UX workspace yang tidak terkait.
3. Buat branch fitur baru dan PR ke `main`; jangan merge otomatis.
4. PR harus menyebut library dan lisensi yang dipilih, batas dukungan PSD, hasil tes CI, hasil viewport 360 px, serta hal yang belum diuji pada Android fisik.
5. Jangan mengklaim fitur siap sebelum GitHub Actions sukses.
