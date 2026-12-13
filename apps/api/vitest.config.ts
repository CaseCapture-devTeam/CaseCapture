import { availableParallelism } from 'node:os';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    pool: 'forks',
    // Several suites often run at once on this machine: the limit is a safety net against a hang, not a speed check.
    testTimeout: 15000,
    hookTimeout: 15000,
    maxWorkers: Number(process.env.VITEST_MAX_WORKERS) || Math.max(2, Math.floor(availableParallelism() / 2)),
    restoreMocks: true,
    unstubGlobals: true,
  },
});
