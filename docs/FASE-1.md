# Fase 1 — Core PWA

Label: **confirmed** = keputusan pengguna di spesifikasi; **rekomendasi teknis** = pilihan implementasi; **asumsi**; **tested** = benar-benar dijalankan.

## Ruang lingkup (confirmed, dari SPECIFICATION bagian 6)

Dashboard, navigasi, IndexedDB, impor gambar, Character Library, service worker.

## Acceptance criteria dan status

| # | Kriteria | Status |
|---|----------|--------|
| 1 | Scaffold Vite + TypeScript, `base` `/Vtuber-mobile/`, `npm run build` sukses | Kode ada. Build **belum dijalankan** (lihat bagian hasil uji) |
| 2 | Navigasi hash (Beranda, Proyek, Pustaka, Pengaturan), UI Bahasa Indonesia, target sentuh ≥ 48px | Kode ada. Belum diuji di perangkat |
| 3 | CRUD proyek (buat, ganti nama, duplikat, hapus) tersimpan di IndexedDB; ada peringatan penghapusan data browser | Kode ada. Logika data diuji lewat `db.test.ts`, belum dijalankan |
| 4 | Impor PNG dengan validasi ukuran, dimensi, total piksel, estimasi memori; file asli tidak diubah | Validasi header **tested** (14 tes). Alur impor di browser belum diuji |
| 5 | Pustaka aset: daftar, pratinjau (latar kotak-kotak untuk transparansi), hapus | Kode ada. Belum diuji di perangkat |
| 6 | Autosave dan pemulihan: tiap perubahan langsung ditulis ke IndexedDB; proyek terakhir dibuka kembali | Kode ada. Belum diuji |
| 7 | Service Worker + manifest + ikon; scope `/Vtuber-mobile/`; indikator online/offline | Kode ada. Install, offline, dan update cache belum diuji |
| 8 | CI: typecheck, unit test, build pada PR dan push ke `main` | Workflow ada. Belum pernah berjalan |
| 9 | Dokumentasi dan changelog | Ada |

Catatan cakupan: "autosave" di Fase 1 berarti perubahan proyek/aset langsung persisten. Belum ada state editor yang perlu diautosave (muncul di Fase 2). Tombol dan fitur untuk fase berikutnya sengaja tidak ditampilkan.

## Batas impor (rekomendasi teknis, dapat diubah di `src/validation.ts`)

- Ukuran file maks 20 MB, sisi maks 8192 px, total maks 36 juta piksel.
- Peringatan untuk gambar > 16 juta piksel atau estimasi memori terdekode > 64 MB, dan untuk PNG tanpa kanal alpha.
- Angka ini adalah titik awal konservatif, belum dikalibrasi dengan perangkat Android nyata (spesifikasi bagian 7 butir 1 masih terbuka).

## Hasil pengujian aktual

Dijalankan di lingkungan penyusun PR (tanpa akses npm, jadi dependency tidak ter-install):

- `validation.test.ts`: **14 dari 14 lulus**, dijalankan lewat `tsx` dengan shim `vitest` minimal. Ini bukan Vitest asli.
- Typecheck TypeScript parsial dengan stub untuk paket yang tidak terpasang: kode view, router, dan `main` lolos. Tersisa 5 error `implicit any` di `db.ts` yang berasal dari stub `idb`, bukan dari kode.
- **Belum dijalankan:** `npm install`, `npm run build`, `db.test.ts` (butuh `idb` dan `fake-indexeddb`), Vitest asli, dan seluruh pengujian di browser/Android.

Verifikasi sebenarnya terjadi saat workflow CI pertama berjalan di PR ini.

## Checklist uji manual di Chrome Android (dilakukan pengguna setelah deploy)

1. Buka `https://rudicrash4.github.io/Vtuber-mobile/` (setelah deploy hijau). Halaman Beranda tampil.
2. **Proyek**: buat proyek, ganti nama, duplikat, hapus. Tutup tab, buka lagi: proyek aktif terakhir pulih.
3. **Pustaka**: impor sprite sheet PNG transparan. Pratinjau tampil; coba juga file non-PNG dan file sangat besar, harus ditolak dengan pesan jelas.
4. **Offline**: muat situs sekali dengan koneksi, tunggu badge "siap offline", aktifkan mode pesawat, muat ulang, dan buka `#/proyek` langsung. Aplikasi harus tetap terbuka.
5. **Install**: menu Chrome → Instal aplikasi / Tambahkan ke layar utama. Buka dari ikon; tampil tanpa bilah alamat.
6. **Update**: setelah deploy berikutnya, muat ulang dua kali dan pastikan versi baru aktif.
7. Catat hasil, versi Chrome, dan model perangkat. Hasil ini yang membuat item di tabel di atas boleh berstatus tested.

## Keterbatasan yang diketahui

- Rename dan hapus memakai dialog bawaan browser (`prompt`/`confirm`); belum ada dialog kustom.
- Belum ada `package-lock.json` (lihat DEPLOYMENT.md).
- Ikon adalah placeholder orisinal sederhana.
- Tidak ada backup/ekspor sampai fase 7; hapus data browser berarti proyek hilang.
