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
