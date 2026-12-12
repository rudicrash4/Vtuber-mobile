# Panduan Face & Body Tracking (0.4.0)

## Fitur
Avatar 2D mengikuti kepala, mata, mulut, ekspresi, dan badan Anda lewat kamera. Semua diproses di browser Anda; tidak ada server, akun, atau unggah video.

## Menyalakan kamera
1. Siapkan proyek: sprite diiris (Slicer), dirakit (Rakit), dan diberi rangka (Tulang). Tanpa rangka, avatar tidak bergerak (halaman menampilkan peringatan).
2. Buka **Lacak**. Kamera **tidak** menyala otomatis.
3. Tekan **Mulai**. Browser meminta izin kamera. Model dimuat dulu (unduhan pertama sekitar 9 MB), baru kamera menyala.
4. Tekan **Berhenti** untuk mematikan kamera. Kamera juga mati saat Anda pindah halaman atau tab tidak aktif.

## Kalibrasi (tidak wajib)
Panel **Kalibrasi** punya 9 tahap: Netral, Lihat kiri, Lihat kanan, Miringkan kepala, Lihat atas, Lihat bawah, Kedip, Buka mulut, Gerak badan. Tiap tahap punya instruksi, indikator berhasil/gagal, dan tombol ulangi. Hasil disimpan di perangkat; **Reset kalibrasi** menghapusnya.

## Pengaturan
Mode Langsung/Halus, penghalusan, sensitivitas (keseluruhan, kepala, mata, mulut, badan), rentang gerak (porsi batas rotasi bone), waktu pemulihan saat tracking hilang, ekspresi manual (mengunci ekspresi, menang atas otomatis), ambang ekspresi, pemetaan sprite mulut, dan saklar per bagian (wajah, badan, cermin, kepala, mata, mulut, dst).

## Pengujian di Android (Chrome)
1. Buka situs, buka Lacak, tekan Mulai, izinkan kamera.
2. Pastikan wajah terdeteksi (chip "Terlacak"), gerakkan kepala, kedip, buka mulut.
3. Mundur agar bahu terlihat untuk tracking badan.
4. Tutup kamera dengan tangan: harus muncul "Tracking hilang", lalu pulih saat wajah terlihat.
5. Coba profil Performa bila terasa lambat. Catat perangkat, versi Chrome, FPS yang tampil.
6. Tekan "Unduh untuk offline", muat ulang dalam mode pesawat (butuh Service Worker aktif; kunjungan kedua).

## Batasan
- Arah pandang, ekspresi, dan perkiraan pinggul adalah **estimasi**; "merona" hanya manual.
- Tidak ada lip-sync audio atau pengenalan suara.
- Inferensi di thread utama; perangkat entry-level dapat lambat. FPS profil adalah sasaran, bukan jaminan.
- Butuh HTTPS (GitHub Pages memenuhi), `getUserMedia`, dan WebAssembly; GPU opsional (fallback CPU).
- Cache offline model baru ada setelah unduhan pertama dan Service Worker aktif.

## Privasi
Video tidak direkam, disimpan, atau dikirim. Hanya pengaturan dan kalibrasi (angka) disimpan di IndexedDB perangkat; landmark dan blendshape mentah tidak disimpan.
