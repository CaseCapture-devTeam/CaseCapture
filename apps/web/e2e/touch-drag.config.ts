import { defineConfig, devices } from '@playwright/test';

/**
 * The browser test of holding and dragging a row (touch-drag.spec.ts). No app build and no server: the page is a bare list around the app's
 * own gesture hook, bundled by the test itself and answered from inside the browser. Needs the bundled Chromium only.
 *   npx playwright test -c e2e/touch-drag.config.ts
 */
export default defineConfig({
  testDir: '.',
  testMatch: /touch-drag\.spec\.ts/,
  workers: 1,
  retries: 1,
  timeout: 60_000,
  reporter: [['list']],
  projects: [
    { name: 'phone', use: { ...devices['Pixel 7'] } },
    { name: 'tablet', use: { ...devices['Galaxy Tab S9'] } },
    { name: 'computer', use: { ...devices['Desktop Chrome'] } },
  ],
});
