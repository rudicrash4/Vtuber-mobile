# Arsitektur Animation Engine dan Physics (Fase 5)

Dokumen teknis. Status: **terimplementasi dan diuji dengan tes unit + Chromium headless** (detektor/kamera palsu). **Belum diuji di Android fisik dengan MediaPipe asli.**

## 1. Frekuensi yang dipisah
| Lapisan | Frekuensi | Catatan |
|---|---|---|
| Inferensi tracking | mengikuti perangkat (laporan pengguna ~11 FPS) | Fase 4, thread utama |
| Update animasi | setiap frame render | waktu nyata (dt), tidak menunggu kamera |
| Simulasi physics | langkah tetap (30 Hz Performa, 60 Hz lainnya) | substep dibatasi 2/4/6 |
| Render canvas | target profil (30 FPS; Kualitas 60) | satu rAF, tidur bila tidak ada gerakan |

Hanya inferensi yang dihitung sebagai "FPS tracking". Frame interpolasi tidak pernah dihitung sebagai FPS tracking.

## 2. Komponen (`src/core/animation/` (penyimpanan: `src/storage/animationStore.ts`))
- `scheduler.ts` `FrameScheduler`: satu loop rAF; dt dibatasi `MAX_DT = 0.1 s` (tab kembali tidak melompat); throttle ke FPS target; tidur saat `tick()` mengembalikan false; berhenti saat tab tersembunyi dan `resync()` saat kembali; `dispose()` membersihkan.
- `engine.ts` `AnimationEngine`: play/stop/stopAll/pause/resume, intensitas, durasi, loop, fade in/out; ambient idle, napas, kedip acak. Keluaran per kanal: `add` (selalu ditambah) dan `fill` (hanya jika tracking tidak mengendalikan kanal).
- `clips.ts`: definisi gelombang prosedural; preset bawaan dan preset kustom (maks 30 klip, 8 gelombang).
- `blend.ts`: `TrackSmoother` (interpolasi tracking), `FillWeights`, `resolveExpression`, `ExpressionBlender`, `resolveMouth`, `MouthSelector`, `mergeRuntime`.
- `physics.ts` `PhysicsSim`: pegas teredam per bone rambut/aksesori.
- `runtime.ts` `AvatarRuntime`: komposer per frame yang dipakai halaman Lacak dan Animasi (tidak ada sistem avatar kedua).
- `settings.ts`, `storage.ts`: pengaturan, profil, penyimpanan.

## 3. Prioritas dan blending
Per kanal: **kunci ekspresi manual > tracking > preset aktif > idle/napas > physics**.
- Tracking diinterpolasi ke laju render, lalu dipetakan dengan `mapTracking`.
- Animasi dipetakan dengan `mapTracking` kedua (sensitivitas 1) dan digabung `mergeRuntime`: rotasi dijumlah lalu `clampDelta`, offset dijumlah, skala dikalikan; visibilitas hanya dari tracking.
- Kanal `fill` (idle, kedip otomatis) memudar (0,4 s) saat tracking wajah/badan aktif sehingga tidak menimpa tracking.
- Physics menambah rotasi pada bone rambut/aksesori setelah blending, dibatasi limit bone.
- Semua transform runtime saja: rig, pivot, binding, transform layer tersimpan tidak pernah diubah.

## 4. Interpolasi saat tracking ~11 FPS
`TrackSmoother` memakai pegas teredam kritis per kanal pada laju render. `smoothTime` ~0,85x interval tracking terukur (0,03 s - 0,2 s; mata x0,4). Target baru dari tracking hanya mengganti target; animasi dan physics tetap berjalan tiap frame. Jika tracking berhenti atau hilang, avatar kembali ke netral halus dan idle/napas tetap berjalan. Tidak ada antrean frame kamera lama (Fase 4: satu inferensi pada satu waktu).

## 5. Ekspresi dan mulut
- Ekspresi: manual > kunci dari halaman Lacak > tracking > preset > netral; transisi fade. Sprite ekspresi dicari dari nama layer (senang/sedih/terkejut/marah, merona). Bila tidak ada, tidak ada sprite dikarang: UI menampilkan peringatan dan memakai profil gerak sebagai fallback.
- Mulut: manual > tracking > preset > profil ekspresi > tutup; dwell 80 ms mencegah kedip bentuk. Satu sprite mulut berarti fallback skala. Tanpa lip-sync audio.

## 6. Physics
Pegas teredam per bone (peran hair/accessory; custom default mati; bone badan tidak pernah). Gaya dari akselerasi pivot (low-pass τ = 25 ms), akselerasi sudut induk, dan gravitasi. k = 10 + 190·kekakuan, ζ = 0,08 + peredam. Langkah tetap, akumulator dibatasi `maxSubsteps`, keluaran diinterpolasi, batas rotasi bone dihormati, penjaga NaN, `reset()`/`resync()`. Dapat dimatikan global; tanpa bone rambut/aksesori tidak ada galat (UI menjelaskan).

## 7. Profil
| Profil | FPS target | Physics | Idle |
|---|---|---|---|
| Performa | 30 | 30 Hz, 2 substep, hanya rambut | dibatasi 0,5 |
| Seimbang | 30 | 60 Hz, 4 substep, rambut+aksesori | penuh |
| Kualitas | 60 | 60 Hz, 6 substep | penuh |

## 8. Penyimpanan
Store `meta` (tanpa migrasi DB): `animation.settings.<projectId>` dan `animation.presets`. Autosave tertunda 400 ms, tidak per frame, tidak menyimpan data runtime/video/landmark.

## 9. Batas yang diketahui
- Inferensi di thread utama dapat membatasi FPS render selama inferensi (Web Worker: rencana).
- Tidak menjanjikan 60 FPS; FPS nyata bergantung perangkat.
- Idle/napas default aktif juga di halaman Lacak (dapat dimatikan di Animasi).
