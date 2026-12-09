import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { defineConfig, devices } from '@playwright/test';
import { chromium, firefox, webkit } from '@playwright/test';

/**
 * Cross-browser tests of the exports (see e2e/README.md). The app is built and served by e2e/support/serve.mjs; the server's answers
 * come from an in-browser mock, so the suite needs no database, no network and no account.
 *
 * A browser engine that is not installed on this machine is skipped (run `npx playwright install` to add it) unless E2E_STRICT=1.
 */
const port = process.env.E2E_PORT ?? '4789';
const baseURL = `http://127.0.0.1:${port}`;
const strict = process.env.E2E_STRICT === '1';
const installed = (engine: { executablePath(): string }) => {
  try {
    return existsSync(engine.executablePath());
  } catch {
    return false;
  }
};
/**
 * Firefox on Windows needs the Microsoft Visual C++ runtime; where it is missing the file exists but cannot start ("side-by-side
 * configuration is incorrect"). Try to start it once (the answer is shared with the test workers through the environment).
 */
function firefoxStarts(): boolean {
  if (process.env.E2E_FIREFOX_OK) return process.env.E2E_FIREFOX_OK === '1';
  let ok = installed(firefox);
  if (ok && process.platform === 'win32') ok = !spawnSync(firefox.executablePath(), ['--version'], { timeout: 20_000 }).error;
  process.env.E2E_FIREFOX_OK = ok ? '1' : '0';
  if (!ok && installed(firefox)) console.warn('[e2e] Firefox is installed but cannot start on this machine (missing Visual C++ runtime?): its projects are skipped.');
  return ok;
}
const has = { chromium: installed(chromium), firefox: firefoxStarts(), webkit: installed(webkit) };

// Pure-DOM helpers and the boot-loader run the same code on every engine; keep them on Chromium only.
// offline.spec.ts and links-fit.spec.ts also need Chromium only (service-worker/offline switching and size screenshots).
const chromiumOnly = /^(?!.*(?:probes|link-loader|\.phone\.spec|offline|links-fit)).*\.spec\.ts$/;
const noPhone = /^(?!.*\.phone\.spec).*\.spec\.ts$/;
const phoneOnly = /.*\.phone\.spec\.ts$/;

const all = [
  { engine: 'chromium', project: { name: 'chromium', use: { ...devices['Desktop Chrome'] }, testMatch: noPhone } },
  { engine: 'firefox', project: { name: 'firefox', use: { ...devices['Desktop Firefox'] }, testMatch: chromiumOnly } },
  { engine: 'webkit', project: { name: 'webkit', use: { ...devices['Desktop Safari'] }, testMatch: chromiumOnly } },
  { engine: 'chromium', project: { name: 'Pixel 7', use: { ...devices['Pixel 7'] }, testMatch: phoneOnly } },
  { engine: 'webkit', project: { name: 'iPhone 14', use: { ...devices['iPhone 14'] }, testMatch: phoneOnly } },
] as const;

export default defineConfig({
  testDir: './e2e',
  testMatch: /.*\.spec\.ts/,
  testIgnore: ['**/beta/**', '**/update/**'],
  // the tests of one file run one after the other in one worker: the web-page specs build a pack of files once per worker (see support/htmlPack.ts)
  fullyParallel: false,
  retries: 1,
  workers: process.env.CI ? 2 : undefined,
  timeout: 90_000,
  expect: { timeout: 15_000 },
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]],
  outputDir: 'test-results',
  use: {
    baseURL,
    trace: 'retain-on-failure',
    actionTimeout: 20_000,
    navigationTimeout: 30_000,
    acceptDownloads: true,
    // no service worker unless a spec asks for one (offline.spec.ts): the page is then exactly what the build says and every call is seen
    serviceWorkers: 'block',
  },
  projects: all.filter((p) => strict || has[p.engine]).map((p) => p.project),
  webServer: {
    command: 'node e2e/support/serve.mjs',
    url: baseURL,
    reuseExistingServer: !process.env.CI,
    // building the app (about a minute) happens before the server answers
    timeout: 240_000,
    stdout: 'ignore',
    stderr: 'pipe',
  },
});
