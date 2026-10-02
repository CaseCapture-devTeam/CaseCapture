import { describe, expect, it } from 'vitest';
import { driveTokenRequestSchema } from './drive.js';

const VERIFIER = 'a'.repeat(43);

describe('driveTokenRequestSchema', () => {
  it('accepts a code exchange and a refresh', () => {
    expect(driveTokenRequestSchema.safeParse({ grant: 'code', code: 'abc', codeVerifier: VERIFIER, redirectUri: 'https://x.test/oauth/drive' }).success).toBe(true);
    expect(driveTokenRequestSchema.safeParse({ grant: 'refresh', refreshToken: 'r' }).success).toBe(true);
  });

  it('rejects unknown grants, missing fields, short verifiers and extra keys', () => {
    expect(driveTokenRequestSchema.safeParse({ grant: 'password', code: 'abc' }).success).toBe(false);
    expect(driveTokenRequestSchema.safeParse({ grant: 'code', code: 'abc', redirectUri: 'x' }).success).toBe(false);
    expect(driveTokenRequestSchema.safeParse({ grant: 'code', code: 'abc', codeVerifier: 'short', redirectUri: 'x' }).success).toBe(false);
    expect(driveTokenRequestSchema.safeParse({ grant: 'refresh', refreshToken: 'r', clientSecret: 'nope' }).success).toBe(false);
    expect(driveTokenRequestSchema.safeParse({ grant: 'refresh', refreshToken: '' }).success).toBe(false);
  });
});
