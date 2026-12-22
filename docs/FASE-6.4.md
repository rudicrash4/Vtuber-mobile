# Fase 6.4 — Hair, Mulut, Lip Sync Mikrofon, Pupil, Alis

Status uji: unit + Chromium headless (CI). **Belum diuji di Galaxy A07 / Android fisik.**

## Mouth Multi-Texture
- Slot: Tutup, Kecil, Sedang, Lebar, Senyum, Sedih, plus vokal opsional A/I/U/E/O. Tidak ada slot yang wajib diisi.
- Pemetaan: otomatis dari nama bagian (kategori Mulut), atau manual di Lacak > Atur > Sprite bentuk mulut (ganti sprite lewat daftar; kosong = otomatis). Slot vokal ada di bagian lipat "opsional".
- Fallback (`MOUTH_FALLBACK`): bentuk tanpa sprite memakai yang terdekat (mis. Sedih → Tutup → Kecil; A → Lebar → Sedang; sprite apa pun terakhir). Satu sprite saja = mode skala lama.
- Perpindahan sprite memudar ~100 ms (`MouthFader`) dan bentuk berganti dengan jeda 80 ms: tidak berkedip.
- Vokal hanya dipilih manual (Animasi > Mulut). Tidak ada pengenalan fonem.
- Ekspresi: Sedih menghasilkan slot Sedih, Senang menghasilkan Senyum saat mulut diam; ekspresi manual tetap bekerja.

## Lip sync mikrofon
- Animasi > Mulut > Lip sync mikrofon. Izin hanya diminta saat menekan "Aktifkan mikrofon" atau "Tes mikrofon"; mikrofon selalu mati saat aplikasi dibuka.
- Hanya level suara (RMS) yang dibaca lewat `AnalyserNode` yang tidak disambung ke keluaran; tidak ada rekaman/penyimpanan/pengiriman audio, tanpa speech recognition atau AI.
- Pengaturan: sensitivitas (0,3–3x), ambang derau (0–60%, dengan histeresis dan tahan 120 ms), respons (naik cepat, turun lebih lambat). Indikator level dan bukaan mulut; tes 3 detik memberi saran ambang.
- Mic hanya membuka mulut: dipakai bila bukaannya lebih besar dari tracking; mulut manual menang atas mikrofon.
- Dilepas penuh (track dihentikan, AudioContext ditutup) saat dimatikan, halaman ditinggalkan, aplikasi ke latar belakang, atau sumber dicabut.
- Galat: tidak didukung, bukan HTTPS, izin ditolak, mikrofon tidak ada/sibuk/dicabut: pesan Indonesia; tracking dan mulut manual tetap jalan.
- Arsitektur: `core/audio` (MicManager, LipSyncProcessor) memakai port `AudioInputSource`; implementasi web di `platform/web/microphone.ts`.

## Hair Rig
- Kelompok (dari nama bone rambut): depan/poni, samping, belakang/kuncir, lainnya; kekuatan per kelompok 0–200% (Animasi > Physics). Intensitas, kekakuan, peredam (kurang = lebih memantul), gravitasi, inersia sudah ada sejak Fase 5.
- Layer rambut yang belum terikat mengikuti bone rambut sekelompok, atau kepala (hanya saat runtime; ikatan tersimpan tidak diubah). Tanpa bone rambut: tidak ada error, physics tidak berbuat apa-apa.
- Stabilitas: karakter diam = gerak tepat 0 dan simulasi tidur; derau ±0,5 px hanya menghasilkan <0,4°. (Zona mati percepatan sempat dicoba dan dibuang karena tidak mengurangi derau.)

## Pupil
Pegas teredam kritis dengan batas kecepatan (akselerasi dan deselerasi halus, tanpa overshoot) + gerakan mikro kecil saat pandangan diam (hanya bila idle/tracking aktif). Slider: kecepatan tanggap, gerakan mikro. Batas geometris mata dan koordinat lokal mata tidak berubah (diuji ulang).

## Alis
Naik/turun, rotasi, dan kiri/kanan mandiri (`browTilt` dari selisih blendshape alis; zona mati stabilizer; bisa dimatikan). Ekspresi senang/sedih/marah/terkejut tetap multi-parameter. Tanpa layer alis: tidak ada perubahan.

## Keterbatasan
- Bukan deformasi mesh; mulut vokal hanya manual.
- Asimetri alis tidak dikalibrasi per pengguna (memakai zona mati); wajah dengan alis asimetris alami bisa tampak miring sedikit.
- Pengaturan rig `.vtmodel` diterapkan ke pengaturan global/per proyek saat ini (bukan per model).
- Level mikrofon, FPS, dan nuansa gerak belum diukur di perangkat nyata.

## Uji manual (Galaxy A07)
1. Animasi > Mulut > Aktifkan mikrofon: izinkan; bicara pelan/keras: level dan mulut mengikuti; diam: mulut menutup halus tanpa berkedip.
2. Tolak izin: pesan jelas muncul dan aplikasi normal. Pindah ke aplikasi lain: indikator mikrofon Android harus padam.
3. Tes mikrofon: hasil dan saran ambang tampil.
4. Isi slot Sedih/Senyum/Lebar: ganti ekspresi dan lihat perpindahan halus; kosongkan slot: bentuk terdekat dipakai.
5. Physics: gerakkan kepala; atur kekuatan per kelompok; diam 10 detik tanpa getaran.
6. Lirik kiri-kanan cepat: pupil melambat halus dan tetap di dalam mata. Angkat satu alis: alis mengikuti satu sisi.
7. Ekspor model, impor kembali (terima penerapan pengaturan): bandingkan.
