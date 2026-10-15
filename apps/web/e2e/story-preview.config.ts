import { fileURLToPath } from 'node:url';
import { defineConfig } from '@playwright/test';

/**
 * The configuration for the pictures and the film of the whole story (story-preview.spec.ts): the app's development server (so the page can import the app's own modules by
 * their source address) and Microsoft Edge, which has the H.264 and AAC encoders the film is made with.
 *   STORY_PICTURES=1 npx playwright test -c e2e/story-preview.config.ts
 */
const port = process.env.STORY_PORT ?? '5199';
export default defineConfig({
  testDir: '.',
  testMatch: /story-preview\.spec\.ts/,
  workers: 1,
  retries: 0,
  timeout: 900_000,
  reporter: [['list']],
  use: { baseURL: `http://127.0.0.1:${port}`, channel: 'msedge', serviceWorkers: 'block', launchOptions: { args: ['--autoplay-policy=no-user-gesture-required'] } },
  webServer: {
    command: `npx vite --config e2e/support/story-preview.vite.config.ts --port ${port} --strictPort --host 127.0.0.1`,
    cwd: fileURLToPath(new URL('..', import.meta.url)),
    url: `http://127.0.0.1:${port}/`,
    reuseExistingServer: true,
    timeout: 120_000,
  },
});
