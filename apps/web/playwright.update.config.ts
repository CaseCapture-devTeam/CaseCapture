import { defineConfig, devices } from '@playwright/test';

/**
 * The update test (e2e/update, see e2e/README.md): two real builds of the app (A then B) served on one address that is switched from A to B while
 * the browser keeps A open under A's offline worker. Proves the page ends on B by itself, without any key press.
 *   npx playwright test -c playwright.update.config.ts [--project=chromium|webkit] [-g open]
 * The two builds are made first by e2e/update/build.mjs (UPDATE_E2E_REUSE=1 keeps builds that are already there).
 */
export default defineConfig({
  testDir: './e2e/update',
  testMatch: /.*\.spec\.ts/,
  globalSetup: './e2e/update/globalSetup.ts',
  fullyParallel: true,
  workers: process.env.UPDATE_E2E_WORKERS ? Number(process.env.UPDATE_E2E_WORKERS) : 4,
  retries: 0,
  timeout: 300_000,
  expect: { timeout: 15_000 },
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'playwright-report-update' }]],
  outputDir: 'test-results-update',
  use: {
    trace: 'retain-on-failure',
    actionTimeout: 20_000,
    navigationTimeout: 60_000,
    // the whole point: the real offline worker is installed and in charge of the page
    serviceWorkers: 'allow',
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
  ],
});
