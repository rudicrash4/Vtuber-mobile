# Deployment ke GitHub Pages

Satu-satunya target hosting adalah **GitHub Pages**, dengan deploy otomatis dari GitHub Actions. Tidak ada server, VPS, atau backend.

## Langkah awal (sekali saja, bisa dari HP)

1. Buka repository di browser Android. Bila perlu pilih menu browser → **Situs desktop**.
2. **Settings → Pages → Build and deployment → Source: GitHub Actions**.
3. Merge Pull Request Fase 1 ke `main`. Workflow **Deploy ke GitHub Pages** berjalan otomatis.
4. Pantau di tab **Actions**. Setelah hijau, URL situs muncul di ringkasan job `Deploy` (environment `github-pages`).

URL yang diharapkan untuk project site: `https://rudicrash4.github.io/Vtuber-mobile/`. Status "live" baru boleh dinyatakan setelah workflow sukses dan URL benar-benar terbuka.

Jika Pages belum diaktifkan, langkah `actions/configure-pages` di job `build` akan gagal dengan pesan bahwa situs Pages tidak ditemukan. Aktifkan Pages sesuai langkah 2, lalu jalankan ulang workflow lewat **Actions → Deploy ke GitHub Pages → Run workflow**.

## Workflow

| File | Pemicu | Isi |
|------|--------|-----|
| `.github/workflows/ci.yml` | Pull request, push ke `main`, manual | `npm install`, typecheck, unit test, build, cek aset PWA |
| `.github/workflows/deploy.yml` | Push ke `main`, manual | Pemeriksaan yang sama, lalu `configure-pages`, `upload-pages-artifact`, `deploy-pages`, dan verifikasi HTTP situs |

Permission: `contents: read` secara default; hanya job `deploy` yang mendapat `pages: write` dan `id-token: write`.

Langkah verifikasi di job `Deploy` meminta halaman utama, `manifest.webmanifest`, `sw.js`, dan `icons/icon-192.png`; semuanya harus HTTP 200. Ini hanya membuktikan file terlayani, bukan bahwa PWA bisa di-install atau berjalan offline di Android. Untuk itu pakai checklist di [FASE-1.md](FASE-1.md).

## Base path dan routing

- Vite `base` = `/Vtuber-mobile/` (bisa diubah lewat `VITE_BASE`).
- Routing memakai hash (`#/proyek`), sehingga refresh dan buka-langsung tidak membutuhkan rewrite server.
- Service Worker dan manifest memakai scope `/Vtuber-mobile/`.

## Catatan yang diketahui

- **Belum ada `package-lock.json`.** Lockfile tidak bisa dibuat di lingkungan tempat PR ini disiapkan (tanpa akses npm). Workflow memakai `npm install`, sehingga versi dependency dalam rentang `^` bisa bergeser antar build. Tindak lanjut yang disarankan: buat dan commit lockfile, lalu ganti ke `npm ci`.
- Versi dependency di `package.json` belum pernah di-install dan dibuild oleh penulis PR ini. Build pertama di GitHub Actions adalah pembuktian pertama; bila gagal, log Actions menunjukkan penyebabnya.
- Pembaruan aplikasi: Service Worker memakai `autoUpdate`. Setelah deploy baru, versi baru aktif pada kunjungan/muat ulang berikutnya.

## Aplikasi berhenti di "Memuat aplikasi" (pemecahan masalah, 0.6.3)

Sejak 0.6.3, kegagalan startup tidak lagi diam: layar menampilkan tahap yang gagal, pesan error, dan tombol **Salin Log**. Kirim log tersebut untuk diagnosis.

- **Cache aplikasi**: tombol "Bersihkan cache aplikasi" pada panel menghapus Service Worker dan Cache Storage saja. **Data proyek (IndexedDB) tidak dihapus.** Jangan menghapus data situs sebagai solusi.
- **Tab lama masih terbuka**: pembaruan skema database menunggu tab versi lama; tutup semua tab aplikasi lalu muat ulang.
- **Uji otomatis**: `npm run build && npx vite preview --port 4173 &` lalu `npm run test:startup`; di CI dijalankan otomatis, dan workflow Deploy menguji situs Pages yang baru ter-deploy di browser sungguhan.
