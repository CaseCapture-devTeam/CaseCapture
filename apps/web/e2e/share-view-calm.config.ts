import { fileURLToPath } from 'node:url';
import { defineConfig, devices } from '@playwright/test';

/**
 * The configuration for the calm shared-case view (share-view-calm-preview.spec.ts): the app's development server (so the page can import the app's own modules by their source address) and the bundled Chromium.
 *   SHARE_CALM=1 npx playwright test -c e2e/share-view-calm.config.ts
 */
const port = process.env.OTHER_PORT ?? '5231';
export default defineConfig({
  testDir: '.',
  testMatch: /share-view-calm-preview\.spec\.ts/,
  workers: 1,
  retries: 0,
  timeout: 300_000,
  reporter: [['list']],
  use: { ...devices['Desktop Chrome'], baseURL: `http://127.0.0.1:${port}`, serviceWorkers: 'block' },
  webServer: {
    command: 'node e2e/support/preview-dev.mjs',
    cwd: fileURLToPath(new URL('..', import.meta.url)),
    url: `http://127.0.0.1:${port}/`,
    reuseExistingServer: false,
    timeout: 120_000,
    env: { OTHER_PORT: port },
  },
});
