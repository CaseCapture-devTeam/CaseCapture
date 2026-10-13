import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    // Several suites often run at once on this machine: the limit is a safety net against a hang, not a speed check.
    testTimeout: 15000,
    hookTimeout: 15000,
  },
});
