# Fase 6 — Multi-model, Pustaka aset, Gizmo, Bone Editor (0.6.0)

Status: di PR, menunggu review. Diuji: tes unit (shim lokal + CI), Chromium headless dengan detektor/kamera palsu. **Belum diuji di Android fisik atau MediaPipe asli.**

## Yang ada
1. **Multi-model.** Panel Bagian (Rakit) memuat bagian "Model: ...": Baru, Gandakan, Ganti nama, Hapus (konfirmasi), pilih model aktif. Rakit, Tulang, Lacak, dan Animasi memakai model aktif.
2. **Pustaka aset per sprite sheet** (ciutkan/buka, cari, filter sheet/kategori, thumbnail, sumber, indikator dipakai, pilih banyak, seret ke kanvas lewat ikon pindah).
3. **Gizmo:** Pilih, Pindah, Putar, Skala, Pivot, Snap. Dua jari tetap untuk geser/zoom kanvas.
4. **Pilih tembus:** ketuk berulang di titik sama, atau mode Tembus (daftar layer di titik itu).
5. **Bone:** hierarki bisa diciutkan; seret ikon pindah ke bone lain; penanda hijau/merah; siklus ditolak; posisi dunia dipertahankan; Induk di Properti sebagai jalur sentuh alternatif.
6. **Tracking:** perbaikan kepala terlepas (translasi di akar rantai); kompensasi putaran kepala pada pupil + sakelar balik arah.
7. **Kamera:** startup paralel, pratinjau segera, pose malas, DetectorManager, telemetri (izin, getUserMedia, pratinjau, muat model, hasil pertama, FPS tracking dan render terpisah) sudah ada sejak 5.1; diaudit, tidak diubah.

## Migrasi proyek lama
DB v3 -> v4. Saat proyek dibuka, jika belum punya model, dibuat "Model 1" berisi salinan rakitan dan rig lama. Store `assemblies`/`rigs` lama tidak dihapus (cadangan). Teruji: tes CI `db.models.test.ts` dan e2e Chromium dari DB v3 yang di-seed.

## Pengujian yang benar-benar dijalankan
- Tes unit lokal (shim): `core/models`, `core/selection`, `core/rig` (canReparent), `core/tracking/gaze` (gaze kiri/kanan terpisah, blink, FK/sendi nonaktif), mapper, runtime, physics, dll. lulus. Tes `db*.test.ts` dan `icons.test` tidak bisa jalan lokal (tanpa paket `idb`/`__dirname`); dijalankan di CI.
- Chromium e2e: Lacak 58/58, Animasi 76/76, Fase 6 53/53 (migrasi, pustaka, pilih tembus, mode transformasi, multi-model, hierarki bone, tata letak 360/390/430).
- Hasil CI: lihat PR.

## Belum / batasan
- Seret layer ke bone (di hierarki) belum ada.
- Penyebab "mata berlawanan" adalah hipotesis (kompensasi yaw); perlu dicoba di perangkat. Kalibrasi arah pandang yang sudah ada tetap berlaku.
- One-Euro per kanal: sudah ada pemulusan per kanal; evaluasi lanjutan (outlier, wajah hilang) tidak diubah di fase ini.
- Yaw kepala dan mulut tidak diklaim.
- Ekspor/impor `.vtproj`: belum.
- Gizmo memakai handle yang ada (rotasi/skala) + mode seret; bukan gizmo ganda penuh.

## Lisensi referensi
Konsep UI/alur terinspirasi niam-n/minecraft-vtuber dan Misakago/langcore-live2d-studio; tidak ada kode/aset disalin.

## Coba di Android
Buka situs Pages, proyek lama: Rakit > Model > (otomatis Model 1). Coba Baru/Gandakan, seret bagian dari pustaka, mode Tembus, hierarki di Tulang, Lacak > pengaturan pupil.
