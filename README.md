# VTuber Studio Mobile

Rancangan aplikasi VTuber Studio 2D berbasis web yang mobile-first, ditujukan terutama untuk browser Android dan PWA. Target hosting final: **GitHub Pages** langsung dari repository ini.

## Status

Repository saat ini berisi **dokumentasi spesifikasi konseptual dan master prompt untuk Claude**. Implementasi aplikasi belum dimulai.

## Dokumentasi

- [Spesifikasi Produk Lengkap](docs/SPECIFICATION.md)
- [Master Prompt Claude](docs/CLAUDE_MASTER_PROMPT.md)

## Arah Produk

- Avatar 2D berbasis sprite sheet dengan bagian karakter terpisah.
- Sprite slicing otomatis dan manual.
- Character assembly dan bone rigging dengan template bawaan serta custom rig.
- Face tracking dan body tracking melalui kamera, dengan smoothing yang dapat diatur.
- Animasi real-time, preset manual, ekspresi, dan mouth shapes.
- Live Studio compact.
- Browser Overlay lokal dengan mode Avatar Only dan Minimal Controls.
- Penyimpanan lokal dan dukungan PWA/offline.
- Deployment statis otomatis melalui GitHub Actions ke GitHub Pages; tidak memerlukan server terpisah.
- Antarmuka Bahasa Indonesia.

## Prinsip

- Mobile-first dan ringan.
- Pemrosesan kamera/mikrofon lokal setelah izin eksplisit.
- Tidak mewajibkan akun atau cloud.
- Tidak mengklaim kompatibilitas fitur yang belum diuji.
- Spesifikasi dipisahkan dari implementasi; keputusan yang belum final ditandai secara eksplisit.

Lihat [docs/SPECIFICATION.md](docs/SPECIFICATION.md) untuk keputusan produk, rancangan teknis kandidat, fase pengembangan, dan daftar hal yang masih perlu divalidasi. Gunakan [docs/CLAUDE_MASTER_PROMPT.md](docs/CLAUDE_MASTER_PROMPT.md) sebagai satu instruksi utama untuk Claude.
