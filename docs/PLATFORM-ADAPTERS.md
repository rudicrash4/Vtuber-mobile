# Kontrak platform (platform adapters)

Kontrak ada di `src/platform/ports.ts` (hanya tipe). Implementasi saat ini hanya **Web** (`src/platform/web/`). Implementasi Android **belum ada** dan tidak disimulasikan.

| Kontrak | Tanggung jawab | Implementasi web | Catatan kontrak |
|---|---|---|---|
| `CameraSource` | `open(req)`, `listDevices()`, `queryPermission()`, `supported`, `secure` | `WebCameraSource` (`web/camera.ts`, getUserMedia) | `open` hanya dari tindakan pengguna; melempar `CameraError` terpetakan (denied, not-found, busy, overconstrained, ...), bukan galat mentah; `queryPermission` tidak memicu dialog |
| `StreamLike` / `TrackLike` | aliran video dan track yang dapat dihentikan | `MediaStream` | semua track harus berhenti saat sesi berakhir |
| `VideoSurface` | tempat detektor membaca frame | `HTMLVideoElement` | `readyState`, `videoWidth/Height`, `play`, `pause`, `srcObject` |
| `MetaStore` | penyimpanan kunci-nilai | `Store` (IndexedDB) | nilai harus dapat diserialisasi |
| `FilePort` | `pickFiles`, `saveFile` | `webFiles` (`web/files.ts`) | **kontrak + implementasi web ada, belum dipakai halaman mana pun** (impor sprite sheet masih `<input type=file>` langsung); disiapkan untuk ekspor/impor proyek (Fase 7) |
| `RuntimeCapabilities` | secureContext, hasCamera, hasWasm, online, estimasi dan persistensi penyimpanan | `webCapabilities` | dipakai Beranda dan Pengaturan |
| `SchedEnv` / `EngineEnv` (didefinisikan di core) | jam, rAF/frame video, visibilitas tab | `browserSchedEnv`, `browserEngineEnv` (`web/env.ts`) | memungkinkan tes dengan jam palsu |
| `DetectorLoader` (core `detector.ts`) | memuat detektor wajah/pose | `mediapipeLoader` (`web/mediapipe.ts`) | melaporkan tahap waktu (`onTiming`) |

Aturan: adapter tidak boleh bergantung pada workspace tertentu; core tidak mengimpor adapter; adapter baru ditambahkan sebagai berkas baru dengan kontrak yang sama, tanpa mengubah core.
