import { defineConfig } from 'vitest/config';
import { VitePWA } from 'vite-plugin-pwa';

// GitHub Pages project site: https://<user>.github.io/Vtuber-mobile/
// Base path dapat ditimpa lewat VITE_BASE (mis. untuk fork dengan nama repo lain).
const base = process.env.VITE_BASE ?? '/Vtuber-mobile/';

export default defineConfig({
  base,
  build: {
    target: 'es2020',
    sourcemap: false,
  },
  plugins: [
    VitePWA({
      registerType: 'autoUpdate',
      base,
      scope: base,
      includeAssets: ['icons/icon.svg', 'icons/apple-touch-icon.png'],
      manifest: {
        name: 'VTuber Studio Mobile',
        short_name: 'VTuber Studio',
        description: 'Studio VTuber 2D berbasis web untuk HP Android. Data tersimpan lokal.',
        lang: 'id',
        start_url: base,
        scope: base,
        display: 'standalone',
        orientation: 'any',
        background_color: '#12111a',
        theme_color: '#12111a',
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,webmanifest}'],
        // Aset tracking (WASM ~10 MB + model ~10 MB) tidak di-precache agar instalasi PWA tetap ringan;
        // diunduh saat pengguna memulai tracking, lalu di-cache (CacheFirst) untuk pemakaian offline.
        globIgnores: ['mediapipe/**', 'models/**'],
        runtimeCaching: [
          {
            // manifest: utamakan jaringan (agar pembaruan terbaca), jatuh ke cache saat offline
            urlPattern: ({ url }: { url: URL }) => url.pathname === `${base}models/manifest.json`,
            handler: 'NetworkFirst',
            options: { cacheName: 'vts-tracking-manifest-v1', networkTimeoutSeconds: 4, cacheableResponse: { statuses: [200] } },
          },
          {
            urlPattern: ({ url }: { url: URL }) => url.pathname.startsWith(`${base}mediapipe/`) || url.pathname.startsWith(`${base}models/`),
            handler: 'CacheFirst',
            options: {
              cacheName: 'vts-tracking-assets-v1',
              cacheableResponse: { statuses: [200] },
              matchOptions: { ignoreVary: true },
            },
          },
        ],
        cleanupOutdatedCaches: true,
        // Routing memakai hash (#/...), jadi tidak butuh rewrite server.
        navigateFallback: `${base}index.html`,
      },
    }),
  ],
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});
