# Fase 5.1: Mobile UX, optimasi startup kamera, pembersihan arsitektur (0.5.1)

Status: di PR, menunggu review. Tidak di-merge otomatis. Tidak ada Android Native.

## Selesai (terimplementasi)
1. **UI Animasi ringkas**: toolbar 4 tombol (Jeda/Lanjut, Stop, Kamera, Pengaturan); semua panel (Preset, Ekspresi, Mulut, Physics, Performa) ada di satu bottom sheet bertab (tab dapat digulir di 360 px); sheet tertutup saat dibuka sehingga pratinjau mengisi layar; tinggi sheet dapat diseret dan diingat; pratinjau selalu pas dengan area tersisa; HUD hanya menampilkan status penting; banner galat kamera dengan tombol Coba lagi. Fitur tidak dihapus. Workspace lain (Slicer, Rakit, Tulang, Lacak) tidak diubah (mode ringkas bersifat opsional).
2. **Startup kamera**: kamera dan model paralel, pratinjau tanpa menunggu model, `listDevices` dan `permissions.query` tidak ditunggu, pose malas, detektor dibagi (DetectorManager) dan tetap hangat antar-halaman, pembatalan aman, retry, pengukuran waktu.
3. **Arsitektur**: `core/` (tanpa DOM), `platform/ports.ts` + `platform/web/`, `storage/`, UI; aturan dependensi diuji; dokumen format proyek yang disarankan.

## Hasil tes (jujur)
- Tes unit (shim lokal, bukan Vitest asli): lihat PR untuk hasil CI Vitest asli.
- Chromium headless (kamera/detektor palsu): halaman Animasi 76 pemeriksaan, halaman Lacak 58 pemeriksaan, pada 360/390/430/1280 dan landscape 740x360.
- **Tidak diuji**: Android Chrome fisik, MediaPipe asli, waktu startup nyata, sentuhan nyata.

## Dampak perilaku yang perlu diketahui
- Detektor tetap hangat 60 dtk setelah pindah halaman (memori/GPU), lalu ditutup.
- Saat model gagal dimuat, kamera kini sempat menyala (paralel) lalu dimatikan; sebelumnya kamera tidak dinyalakan sama sekali.
- Jeda menghentikan gerak baru; easing dan physics yang sedang berjalan mereda dalam beberapa detik.

## Cara menguji di Android
1. Buka Animasi: pratinjau memenuhi layar; sentuh Pengaturan, geser pegangan untuk mengubah tinggi, tutup dan buka lagi (tinggi diingat).
2. Tekan Kamera: pratinjau kamera/tracking harus mulai tanpa menunggu muat model; lihat Pengaturan > Performa > Waktu startup (catat `getUserMedia`, `Pratinjau tampil`, `Hasil tracking pertama`).
3. Berhenti lalu Kamera lagi: `Pemuatan MediaPipe` harus "dipakai ulang". Pindah ke Lacak dan kembali dalam 1 menit: tetap hangat.
4. Matikan jaringan/hapus model (atau uji offline sebelum cache): banner galat dengan Coba lagi.
5. Tekan Kamera berulang cepat: tidak ada galat, lampu kamera padam setelah Berhenti.
Laporkan perangkat dan angka waktu.
