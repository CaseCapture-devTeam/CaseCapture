import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';
import { fileURLToPath, URL } from 'node:url';
import { readFileSync } from 'node:fs';

const appVersion = (JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string }).version;

export default defineConfig({
  define: { 'import.meta.env.VITE_APP_VERSION': JSON.stringify(appVersion) },
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      // 'prompt': the new version waits until the dentist taps Refresh in the app (see src/app/appUpdate.ts); it never swaps by itself.
      registerType: 'prompt',
      includeAssets: ['brand/*.png', 'brand/logo.svg', 'favicon.svg'],
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,woff2,ttf}'],
        maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
        navigateFallbackDenylist: [/^\/api\//, /^\/v1\//, /^\/health/],
      },
      manifest: {
        name: 'CaseCapture',
        short_name: 'CaseCapture',
        description: 'Dental case presentations in minutes — PowerPoint, PDF and interactive web pages.',
        theme_color: '#0B3C7D',
        background_color: '#f6f7f9',
        display: 'standalone',
        start_url: '/',
        icons: [
          { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
    }),
  ],
  // The API lives on another port in development. Proxying keeps app and API on ONE origin, which the
  // sign-in cookie needs (it is scoped to the path /v1/auth, so the browser must call /v1/... on this origin).
  server: {
    proxy: {
      '/v1': { target: 'http://localhost:8787', changeOrigin: true },
      '/health': { target: 'http://localhost:8787', changeOrigin: true },
    },
  },
  build: { target: 'es2022', chunkSizeWarningLimit: 1500 },
  test: { environment: 'jsdom', setupFiles: ['./src/test/setup.ts'] },
} as any);