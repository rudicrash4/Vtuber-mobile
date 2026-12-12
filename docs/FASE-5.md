# Fase 5: Animation & Physics (0.5.0)

Status: **di PR, menunggu review. Tidak di-merge otomatis.**

## Ruang lingkup selesai (terimplementasi)
- Halaman `#/animasi`; Animation Engine prosedural; preset Idle, Napas, Kedip, Senang, Terkejut, Sedih, kustom.
- Ekspresi dan mulut (otomatis/manual/kunci); physics rambut/aksesori; profil performa; panel metrik nyata.
- Runtime tunggal dipakai bersama halaman Lacak; satu scheduler; pembersihan saat pindah halaman.
- Penyimpanan IndexedDB (`meta`), tanpa migrasi.

## Belum / di luar ruang lingkup
Live Studio, overlay, rekaman, lip-sync audio, pengenalan suara, RTMP/OBS, ekspor `.vtproj`/`.vtavatar`, backend, 3D, Live2D. Web Worker untuk inferensi: rencana.

## Hasil tes (jujur)
- Tes unit (shim lokal, bukan Vitest asli): animasi 18+16+20+11+19+6, tracking dan Fase 1-3 lulus. `icons.test` tidak dapat dijalankan di shim lokal (`__dirname`); pemindaian emoji manual bersih. Tes DB membutuhkan `idb` (tidak terpasang di sandbox). Hasil Vitest/CI asli: lihat PR.
- Chromium headless dengan detektor dan kamera palsu: halaman Animasi 62 lulus; regresi halaman Lacak 56 lulus. Viewport 360/390/430/1280.
- Simulasi: tes `runtime.test.ts` memakai ~11 pembaruan tracking per detik dengan render lebih cepat.
- **Tidak diuji:** Android fisik, MediaPipe asli, FPS nyata di perangkat.

## Cara mencoba di Android
1. Buka situs hasil deploy (setelah PR di-merge dan Pages berhasil) atau build preview.
2. Menu Animasi: pilih proyek berisi avatar rakitan dan rig. Avatar harus bergerak sendiri (napas/idle) tanpa kamera.
3. Preset: Putar Senang/Terkejut/Sedih; coba intensitas, durasi, loop, Jeda/Lanjut/Stop.
4. Ekspresi: kunci Marah; peringatan muncul bila tidak ada sprite Marah.
5. Physics: aktifkan, ubah kekakuan/peredam, geser kepala lewat tracking dan lihat rambut bergoyang.
6. Performa: pilih profil, bandingkan FPS render dan FPS tracking; mulai Kamera dan periksa model tetap mulus walau FPS tracking rendah.
7. Pindah halaman: kamera mati dan tidak ada loop tersisa.
Laporkan angka di panel Performa dan perangkat yang dipakai.
