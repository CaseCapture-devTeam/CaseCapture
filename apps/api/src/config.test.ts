import { describe, expect, it } from 'vitest';
import { loadConfig, resetConfigCache } from './config.js';

describe('ACCESS_TOKEN_SECRET fallback', () => {
  it('rejects the insecure default in non-production unless explicitly allowed', () => {
    try {
      resetConfigCache();
      expect(() => loadConfig({ NODE_ENV: 'development' })).toThrow(/ACCESS_TOKEN_SECRET is required/);
      resetConfigCache();
      expect(loadConfig({ NODE_ENV: 'development', ALLOW_DEV_ACCESS_TOKEN_SECRET: 'true' }).ACCESS_TOKEN_SECRET).toBe(
        'dev-only-access-token-secret-change-me',
      );
    } finally {
      resetConfigCache();
    }
  });

  it('always requires a real secret in production', () => {
    try {
      resetConfigCache();
      expect(() => loadConfig({ NODE_ENV: 'production', ALLOW_DEV_ACCESS_TOKEN_SECRET: 'true' })).toThrow(
        /ACCESS_TOKEN_SECRET is required in production/,
      );
    } finally {
      resetConfigCache();
    }
  });
});
