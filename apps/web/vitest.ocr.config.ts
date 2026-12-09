import { fileURLToPath, URL } from 'node:url';
import { defineConfig } from 'vitest/config';

/**
 * The real-engine tests (`npm run test:ocr`): they run the actual text engine under Node on the pictures in scripts/ocr/fixtures.
 * Slow (seconds per picture), so they are NOT part of `npm test`. One file at a time: each loads the engine.
 */
export default defineConfig({
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  test: {
    environment: 'node',
    include: ['scripts/ocr/**/*.ocr.test.ts'],
    testTimeout: 600_000,
    hookTimeout: 600_000,
    fileParallelism: false,
    reporters: ['verbose'],
  },
});
