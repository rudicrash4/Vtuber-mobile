# Siklus hidup kamera dan detektor

## 1. Urutan startup (setelah pengguna menekan tombol)
```
klik -> TrackingEngine.start()
          |-- CameraManager.start()  --> getUserMedia (segera)  --> stream --> pratinjau diputar (TIDAK menunggu model)
          |        '-- listDevices() di latar belakang (tidak ditunggu)
          '-- DetectorManager.acquire() --> muat pustaka + model wajah (paralel) --> init detektor
                       (bila sudah hangat: dipakai ulang, 0 ms)
kamera siap DAN detektor wajah siap --> tracking mulai (loop frame video)
tracking berjalan --> bila body aktif: model pose dimuat malas di latar belakang (wajah tidak menunggu)
```
- `permissions.query` tidak ditunggu (`void camera.refreshPermission()`).
- Pose Landmarker tidak dimuat saat startup; dimuat saat tracking wajah sudah berjalan dan body diaktifkan. Kegagalan pose = peringatan, tracking wajah tetap berjalan.

## 2. DetectorManager (tingkat aplikasi: `platform/web/detectors.ts` -> `appDetectors`)
- Satu detektor untuk semua halaman (Lacak, Animasi); `acquire()` bersamaan berbagi satu pemuatan (tidak ada detektor ganda).
- Lease berhitung acuan: detektor tidak ditutup selama masih dipakai.
- Setelah lease terakhir dilepas, detektor tetap hangat 60 dtk (navigasi ulang tidak memuat ulang), lalu ditutup; `pagehide` menutup segera.
- Pemuatan gagal membersihkan status sehingga "Coba lagi" memuat ulang.

## 3. Pembersihan
- `CameraManager.start()` memakai generasi: `stop()` atau `start()` baru membatalkan permintaan yang masih menunggu; stream yang terlambat langsung dimatikan; tidak ada galat "busy" akibat tekan berulang.
- Tombol ditekan berulang: tes menjalankan 8x start/stop cepat; hasil akhir tidak ada stream menyala dan tidak ada lease tersisa.
- Model gagal setelah kamera menyala: stream dihentikan, `srcObject` dikosongkan, pesan galat jelas, tombol **Coba lagi** (Lacak: di panel kamera; Animasi: banner di atas kanvas).
- Kamera ditolak: galat langsung tanpa menunggu model; model yang terlambat selesai dilepas.
- Pindah halaman: `engine.dispose()` menghentikan semua track dan melepas lease (detektor tetap hangat untuk halaman berikutnya).
- Tab disembunyikan: pemrosesan dijeda (perilaku Fase 4 tidak berubah).

## 4. Pengukuran waktu (ms sejak tombol ditekan; tampil di Lacak > status dan Animasi > Performa)
| Metrik | Arti |
|---|---|
| Cek status izin | durasi `permissions.query` |
| getUserMedia | durasi `getUserMedia`; **bila izin belum diberikan, mencakup waktu Anda menjawab dialog** (browser tidak memisahkan keduanya) |
| Pratinjau tampil / Frame video pertama | stream terpasang dan diputar / frame pertama (`requestVideoFrameCallback` bila ada) |
| Muat pustaka, Muat model wajah | berjalan bersamaan; tidak dijumlahkan |
| Inisialisasi detektor | pembuatan FaceLandmarker |
| Detektor siap | total sampai detektor siap |
| Hasil tracking pertama | hasil deteksi pertama diproses |
| Muat model badan (malas) | hanya bila body aktif |
Hanya tahap yang benar-benar terjadi yang ditampilkan. FPS render dan FPS tracking tetap dihitung terpisah; **perubahan 5.1 memengaruhi waktu startup, bukan FPS tracking**, dan tidak ada klaim peningkatan FPS.

## 4b. Status pengujian
Diuji: tes unit (urutan paralel, pose malas, retry, spam tombol, manager), Chromium headless dengan kamera dan detektor palsu. **Belum diuji**: kamera Android fisik, MediaPipe asli, waktu startup nyata. Angka startup nyata harus diambil dari panel di perangkat.
