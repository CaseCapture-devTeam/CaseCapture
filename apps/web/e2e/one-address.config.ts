import { fileURLToPath } from 'node:url';
import { defineConfig, devices } from '@playwright/test';

/**
 * The browser test of "one address only" (one-address.spec.ts): the app's development server answers at TWO local addresses. 127.0.0.1 stands in for the old test address
 * (the build is told so with VITE_E2E_OLD_HOST; a real build never is) and localhost is the main address (VITE_MOVE_TARGET). Browser data is per address, so this is the
 * same situation as a dentist's device with work on the old address.
 *   npx playwright test -c e2e/one-address.config.ts
 */
process.env.ONE_ADDRESS_E2E = '1';
const port = process.env.OTHER_PORT ?? '4795';
export default defineConfig({
  testDir: '.',
  testMatch: /one-address\.spec\.ts/,
  workers: 1,
  retries: 0,
  timeout: 180_000,
  expect: { timeout: 20_000 },
  reporter: [['list']],
  use: { ...devices['Desktop Chrome'], baseURL: `http://127.0.0.1:${port}`, serviceWorkers: 'block', acceptDownloads: true },
  webServer: {
    command: 'node e2e/support/preview-dev.mjs',
    cwd: fileURLToPath(new URL('..', import.meta.url)),
    url: `http://127.0.0.1:${port}/`,
    reuseExistingServer: false,
    timeout: 120_000,
    env: { OTHER_PORT: port, VITE_E2E_OLD_HOST: '127.0.0.1', VITE_MOVE_TARGET: `http://localhost:${port}` },
  },
});
