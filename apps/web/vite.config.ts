import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';
import { fileURLToPath, URL } from 'node:url';
import { readFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { stripClinicalDocsPlugin } from './vite.stripClinicalDocs';
import { ocrAssetsPlugin } from './vite.ocrAssets';
import { sorterAssetsPlugin } from './vite.sorterAssets';
import { versionFilePlugin } from './vite.version';
import { PDF_GLOB_IGNORES, pdfRuntimeMatch } from './vite.pdfAssets';
import { ENTRY_FILE_NAMES, HEAVY_GLOB_IGNORES, HASHED_NAME_PATTERN, HEAVY_LIST_FILE, assetFileName, chunkFileName, chunkGuardPlugin, heavyRuntimeMatch, textCodeSplitting } from './vite.chunks';

const appVersion = (JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string }).version;

export default defineConfig({
  define: { 'import.meta.env.VITE_APP_VERSION': JSON.stringify(appVersion) },
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  plugins: [
    react(),
    tailwindcss(),
    // the owner's review text of the clinical tools (norms blocks, sources, rule notes) is not part of the app: see the file
    stripClinicalDocsPlugin(),
    // the text reader's engine files, served by the app itself under /ocr/ (no third-party host)
    ocrAssetsPlugin(),
    // the photo sorter's engine files (face finder, picture fingerprint), served by the app itself under /sorter/ (no third-party host)
    sorterAssetsPlugin(),
    // splits the build into text files (fixed names), heavy engines (not precached) and the rest; see vite.chunks.ts
    chunkGuardPlugin(),
    // version.json: which build is live (the page asks for it when it opens and now and then, see src/app/liveBuild.ts)
    versionFilePlugin(),
    VitePWA({
      // 'prompt': the new version waits (downloaded, not switched on) until src/app/appUpdate.ts decides (when the app opens, or the moment a newer build is published: at once, no waiting for a calm moment); it then sends SKIP_WAITING itself.
      registerType: 'prompt',
      includeAssets: ['brand/*.png', 'brand/logo.svg', 'favicon.svg'],
      workbox: {
        // mjs: the PDF reader's worker (pdf.js) is a hashed .mjs file of ours and must be available offline.
        globPatterns: ['**/*.{js,mjs,css,html,svg,png,woff2,ttf}', HEAVY_LIST_FILE],
        // The text reader's engine (/ocr/, about 12 MB: worker, wasm core, language data) is NOT precached. The precache is
        // all-or-nothing: one failed download of 4 MB on a weak connection would stop the whole app from becoming available offline.
        // The files are cached the first time they are used (the rule below) and fetched quietly when idle (features/reader/assets.ts).
        // The Arabic PDF's font engine and fonts are left out too (vite.pdfAssets.ts): cached the first time an Arabic PDF is made.
        // The heavy engines (assets/heavy/, see vite.chunks.ts: PDF, PowerPoint, zip, export and video builders, readers, the story scenes, the home film, the owner's
        // console) are left out as well: cached for good the first time they are used (the rule below), and refreshed quietly after an update (src/app/heavyWarm.ts).
        // The by-hand reset page (public/reset.html + reset.js) must always come from the network, so it is not in the saved copy either.
        globIgnores: ['ocr/**', 'sorter/**', 'push-sw.js', 'shell-sw.js', 'reset.html', 'reset.js', ...PDF_GLOB_IGNORES, ...HEAVY_GLOB_IGNORES],
        // Two hand-written scripts that the generated worker loads (the browser keeps them with the worker and checks them for changes every time it checks
        // the worker, so they are not precached a second time):
        //  - public/shell-sw.js FIRST: the app's page and its fixed-name files come from the network first, so an old worker can never show an old app
        //    when the new one is online (see the file; it answers before Workbox's own routes below, which then never see those requests);
        //  - public/push-sw.js: phone notifications for team cases (see features/push).
        importScripts: ['shell-sw.js', 'push-sw.js'],
        runtimeCaching: [
          {
            // the function's text is copied into the worker: it must not call anything from this file (see vite.chunks.ts)
            urlPattern: heavyRuntimeMatch,
            handler: 'CacheFirst',
            options: {
              cacheName: 'heavy-engines',
              // a file name carries its content hash: a new version is a new name. The warm-up (heavyWarm.ts) adds the new copy of an engine already used; the old
              // copy is kept for now (a window still on the old version may need it) and is trimmed by these limits.
              expiration: { maxEntries: 90, maxAgeSeconds: 60 * 60 * 24 * 120 },
              // the server answers a file it no longer has with the app's front page (status 200, text/html): never keep that as a script
              plugins: [
                {
                  cacheWillUpdate: async ({ response }: { response: Response }) => {
                    const type = response.headers.get('content-type') || '';
                    return response.status === 200 && type.indexOf('text/html') < 0 ? response : null;
                  },
                },
              ],
            },
          },
          {
            // the function's text is copied into the worker: it must not call anything from this file (see vite.pdfAssets.ts)
            urlPattern: pdfRuntimeMatch,
            handler: 'CacheFirst',
            options: {
              cacheName: 'pdf-arabic',
              // hashed chunk names change with each version: keep a few old copies for a while, then let them go
              expiration: { maxEntries: 6, maxAgeSeconds: 60 * 60 * 24 * 90 },
              cacheableResponse: { statuses: [200] },
            },
          },
          {
            // the photo sorter's engine and two small models (/sorter/, about 18 MB): cached the first time a photo is added
            urlPattern: ({ url }: { url: URL }) => url.pathname.startsWith('/sorter/'),
            handler: 'CacheFirst',
            options: {
              cacheName: 'sorter-engine',
              expiration: { maxEntries: 12, maxAgeSeconds: 60 * 60 * 24 * 120 },
              cacheableResponse: { statuses: [200] },
            },
          },
          {
            urlPattern: ({ url }: { url: URL }) => url.pathname.startsWith('/ocr/'),
            handler: 'CacheFirst',
            options: {
              cacheName: 'ocr-engine',
              // a new app version can ship a new engine under the same names: keep the old copies only for a while
              expiration: { maxEntries: 12, maxAgeSeconds: 60 * 60 * 24 * 90 },
              cacheableResponse: { statuses: [200] },
            },
          },
        ],
        // 'prompt' mode keeps skipWaiting OFF (the new version waits until src/app/appUpdate.ts switches it on, at once when the app opens or a newer build appears) — the generated worker still listens
        // for the { type: 'SKIP_WAITING' } message that appUpdate sends. clientsClaim ON: the moment a version switches on it takes over EVERY
        // open window, including ones opened without a worker (hard reload, first visit). Without it such a window silently keeps
        // the old files; with it every window gets a "controllerchange": the window that switched it on reloads, and the others
        // go in at their own next quiet moment, so old and new files are never mixed for long.
        clientsClaim: true,
        // Files under assets/ have a hash in their name, so the precache needs no extra revision for them: EXCEPT the text files (assets/i18n/, fixed names, see
        // vite.chunks.ts), which get a content revision here so that an edited sentence is noticed and downloaded.
        dontCacheBustURLsMatching: HASHED_NAME_PATTERN,
        maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
        // /reset (public/reset.html; the site serves it without .html) is the by-hand reset page: it must always come from the network, never from an old cached copy of the app.
        navigateFallbackDenylist: [/^\/api\//, /^\/v1\//, /^\/health/, /^\/ocr\//, /^\/sorter\//, /^\/reset(\.html)?$/],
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
      '/v1': { target: 'http://localhost:8787', changeOrigin: true, ws: true },
      '/health': { target: 'http://localhost:8787', changeOrigin: true },
    },
  },
  preview: {
    // The e2e app-link tests answer made-up cross-site hosts inside the browser (see e2e/support/appLink.ts).
    allowedHosts: ['casecapture-e2e.test', 'clinic-system.test'],
  },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 1500,
    rolldownOptions: { output: { codeSplitting: textCodeSplitting, entryFileNames: ENTRY_FILE_NAMES, chunkFileNames: chunkFileName, assetFileNames: assetFileName } },
  },
  // *.ocr.test.ts run the real text engine (slow, Node): `npm run test:ocr`, see vitest.ocr.config.ts. Not part of `npm test`.
  test: {
    environment: 'jsdom',
    // The service-worker helper only exists in a built app (vite-plugin-pwa makes it up); tests that need to watch it mock it themselves.
    alias: { 'virtual:pwa-register': fileURLToPath(new URL('./src/test/pwaRegisterStub.ts', import.meta.url)) },
    // forks is slower than threads but stays stable under Node 26 on Windows; threads intermittently crashes the worker pool.
    pool: 'forks',
    setupFiles: ['./src/test/setup.ts'],
    // The new design is the app's default (owner 2026-11-28). Tests start on the OLD screens unless they ask for the new one (sessionStorage
    // 'diagnoseProto' = 'b'), so both stay guarded.
    env: { VITE_PROTO_DEFAULT: 'off' },
    exclude: ['**/node_modules/**', '**/dist/**', '**/dist-e2e/**', '**/*.ocr.test.ts', '**/*.measure.test.ts', '**/*.manual.test.ts', 'e2e/**'],
    // This machine often runs several test suites at once. A test that is only slow (code loaded on demand, a scan of the whole source tree) must
    // not fail on vitest's default 5 s; the limit is a safety net against a hang, so raising it does not slow a passing test.
    testTimeout: 15_000,
    hookTimeout: 15_000,
    // The heavy suite can starve itself (and anything else running) when every core gets a worker: use half the cores by default.
    // To override: VITEST_MAX_WORKERS=<number> (for example 2 on a busy machine, or the core count on an idle one).
    maxWorkers: Number(process.env.VITEST_MAX_WORKERS) || Math.max(2, Math.floor(availableParallelism() / 2)),
    restoreMocks: true,
    unstubGlobals: true,
  },
} as any);