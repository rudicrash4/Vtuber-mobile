# Fase 6.3 — Stabilisasi tracking, Eye Rig, Head Rig

## Penyebab tracking tidak stabil (dari pembacaan kode + uji sintetis; BUKAN dari video nyata)
1. Frekuensi potong One Euro dalam Hz (~2 Hz) memberi koefisien ≈0,56 pada inferensi 10 Hz → derau nyaris tidak diredam pada 5–12 FPS. Kini diturunkan dari slider dengan `minCutoff` lebih rendah dan `beta` kecil (`filters.ts`).
2. Tidak ada zona mati. Kini `stabilizer.ts`: zona mati lunak (kontinu) + pita tahan + batas laju per kanal; slider **Stabilitas**.
3. `headX/headY` berasal dari hidung (bergerak saat menoleh/mengangguk → posisi dan rotasi bercampur). Kini pusat kontur wajah / dahi–dagu.
4. Override mata/pupil/alis memakai koordinat layar → tidak ikut kepala miring. Kini dirotasi ke kerangka lokal kepala (`applyRuntime`).
5. Batas pupil tidak mengikuti geometri mata → kini dihitung dari setengah-lebar mata dikurangi ukuran pupil.
6. Kedip tanpa histeresis; kedip otomatis tergabung dengan tracking → kini `BlinkController` terpisah.
7. FPS 5–12: dugaan kuat inferensi MediaPipe wajah+pose di thread utama. **Belum diukur di perangkat.** Mitigasi: pose adaptif (dibatasi ~25% waktu), pencarian layer terindeks sekali, profil Performa.

Bukti sintetis (noise landmark kecil, bukan video): kode lama menggerakkan karakter hingga |yaw|≈0,046, |headX|≈0,074, |roll|≈0,027; kode baru 0,000 pada 10 Hz dan 30 Hz.

## Parameter Head Rig (Lacak → Atur → Kepala)
| Parameter | Default | Arti |
|---|---|---|
| Yaw maks (X, menoleh) | 14° | batas putar horizontal |
| Pitch maks (Y, mengangguk) | 8° | batas vertikal |
| Roll maks (Z, miring) | 12° | batas kemiringan (kepala 65%, leher 35%) |
| Deformasi 2.5D | 0,6 | paralaks mata/alis/hidung/mulut/rambut/leher; sprite kepala tidak digeser |
| Gerak posisi | 0,2 | seberapa banyak posisi kepala menggeser root |
Sensitivitas dan kalibrasi netral memakai pengaturan tracking yang ada; **Stabilitas** (default 0,5) menskalakan zona mati.

## Parameter Eye/Eyebrow Rig (Lacak → Atur → Mata dan alis; kartu Kedip di Animasi)
- Kanal: Eye X/Y, Open, Squint (menyipit/melebar), Smile, Angle (±12°), Pupil Size, Brow up/down + Brow Angle (±14°).
- **Pupil**: anak dari mata (gerak dalam koordinat lokal mata), dibatasi lingkaran satuan × `pupilRange` (default 0,6) sehingga tetap di dalam mata; ukuran min/maks 0,7–1,35, transisi halus, mode sinkron kiri/kanan atau ukuran kanan terpisah, ukuran manual, ikut ekspresi (terkejut membesar, marah mengecil).
- **Kedip**: dua sumber terpisah. *Tracking*: ambang tutup 0,35 / buka 0,6 (histeresis; menunduk menurunkan ambang), wajah hilang → tidak kedip palsu; pengaman tidak pernah tertutup >3 dtk. *Otomatis*: interval acak (±), 12% kedip ganda, ditunda bila kedip tracking aktif. Keluaran = min(tracking, otomatis). Kecepatan kedip 0,5–2×; **Pratinjau kedip** di kedua halaman.
- **Ekspresi** (Netral/Senang/Sedih/Marah/Terkejut): tiap ekspresi mengatur alis, sudut alis, mata, squint, smile, pupil, mulut, dan sedikit kepala dengan transisi halus.
- Hirarki: mata/pupil/kelopak/alis mengikuti bone kepala (diikat saat runtime bila belum diikat; tidak mengubah data rig tersimpan) → tidak ada transformasi ganda.

## Batasan aset (jujur)
Ini bukan deformasi mesh. Rig memakai transformasi sprite (geser, skala, rotasi) dan paralaks per lapisan. Hasil terbaik bila PSD memisahkan: mata kiri/kanan, pupil, kelopak/bulu mata, alis, hidung, mulut (beberapa bentuk), rambut depan/samping/belakang, leher. Tanpa layer pupil terpisah, Eye X/Y hanya menggeser mata; tanpa kelopak terpisah, "Open" menskala sprite mata. Tidak ada kepala 3D sejati: sudut menoleh besar tampak datar.

## Uji manual (Galaxy A07 / Android 16 — belum dilakukan)
1. Lacak → Mulai; diam 10 detik: karakter tidak bergerak/bergetar. Geser Stabilitas 0→1 dan bandingkan.
2. Tutup wajah/keluar frame: kembali ke netral perlahan; masuk lagi: tanpa lompatan.
3. Miringkan kepala: mata/pupil/alis ikut miring; lirik: pupil tetap di dalam mata.
4. Kedip: matikan/hidupkan Kedip tracking dan otomatis; Pratinjau kedip; tutup mata 4 detik → mata tidak macet tertutup.
5. Cek FPS (kartu Lacak) di profil Performa/Seimbang; catat angkanya.
6. Rakit → Ekspor .vtmodel, lalu Impor; model baru muncul dengan layer, bone, dan binding sama.
