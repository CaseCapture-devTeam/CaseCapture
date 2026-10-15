import { defineConfig, devices } from '@playwright/test';

/**
 * The beta-readiness journeys (e2e/beta, see docs/beta-readiness.md). Unlike the export specs these run against the REAL local app: the
 * server (apps/api, throw-away SQLite file, mail printed to a log) and the built web app, started by e2e/beta/support/stack.mjs on
 * web 5392 / api 8822. Only Google Drive, mail delivery, push and the payment AI are not real.
 *   npx playwright test -c playwright.beta.config.ts [--project=chromium] [j01]
 * An already running stack is reused (BETA_REUSE_BUILD=1 skips the rebuild of a build that is there).
 */
const webPort = process.env.BETA_WEB_PORT ?? '5392';
const baseURL = `http://127.0.0.1:${webPort}`;

export default defineConfig({
  testDir: './e2e/beta',
  testMatch: /.*\.spec\.ts/,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 120_000,
  expect: { timeout: 15_000 },
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'playwright-report-beta' }]],
  outputDir: 'test-results-beta',
  use: {
    baseURL,
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
    actionTimeout: 20_000,
    navigationTimeout: 30_000,
    acceptDownloads: true,
    serviceWorkers: 'block',
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'Pixel 7', use: { ...devices['Pixel 7'] } },
    { name: 'iPhone 14', use: { ...devices['iPhone 14'] } },
  ],
  webServer: {
    command: 'node e2e/beta/support/stack.mjs',
    url: baseURL,
    reuseExistingServer: true,
    timeout: 300_000,
    stdout: 'ignore',
    stderr: 'pipe',
  },
});
