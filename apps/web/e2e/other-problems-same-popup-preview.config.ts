import { fileURLToPath } from 'node:url';
import { defineConfig, devices } from '@playwright/test';

/**
 * The configuration for the pictures of the Other problems list and its new pop-up (round 33) (other-problems-same-popup-preview.spec.ts): the app's development server (so the page can import the app's own
 * modules by their source address) and the bundled Chromium.
 *   OTHER_PICTURES=1 npx playwright test -c e2e/other-problems-same-popup-preview.config.ts
 */
const port = process.env.OTHER_PORT ?? '5198';
export default defineConfig({
  testDir: '.',
  testMatch: /other-problems-same-popup-preview\.spec\.ts/,
  workers: 1,
  retries: 0,
  timeout: 240_000,
  reporter: [['list']],
  use: { ...devices['Desktop Chrome'], baseURL: `http://127.0.0.1:${port}`, serviceWorkers: 'block' },
  webServer: {
    command: 'node e2e/support/preview-dev.mjs',
    cwd: fileURLToPath(new URL('..', import.meta.url)),
    url: `http://127.0.0.1:${port}/`,
    reuseExistingServer: true,
    timeout: 120_000,
  },
});
