# VTuber Studio Mobile

Rancangan aplikasi VTuber Studio 2D berbasis web yang mobile-first, ditujukan terutama untuk browser Android dan PWA.

## Status

Repository saat ini berisi **dokumentasi spesifikasi konseptual**. Implementasi aplikasi belum dimulai.

## Dokumentasi

- [Spesifikasi Produk Lengkap](docs/SPECIFICATION.md)

## Arah Produk

- Avatar 2D berbasis sprite sheet dengan bagian karakter terpisah.
- Sprite slicing otomatis dan manual.
- Character assembly dan bone rigging.
- Face tracking dan body tracking melalui kamera.
- Animasi real-time, preset manual, ekspresi, dan mouth shapes.
- Live Studio compact.
- Browser Overlay lokal dengan mode Avatar Only dan Minimal Controls.
- Penyimpanan lokal dan dukungan PWA/offline.
- Antarmuka Bahasa Indonesia.

## Prinsip

- Mobile-first dan ringan.
- Pemrosesan kamera lokal.
- Tidak mewajibkan akun atau cloud.
- Tidak mengklaim kompatibilitas fitur yang belum diuji.
- Spesifikasi dipisahkan dari implementasi; keputusan yang belum final ditandai secara eksplisit.

Lihat [docs/SPECIFICATION.md](docs/SPECIFICATION.md) untuk keputusan produk, rancangan teknis kandidat, fase pengembangan, dan daftar hal yang masih perlu divalidasi.
