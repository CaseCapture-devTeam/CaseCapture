import { describe, expect, it } from 'vitest';
import { registerSchema, resetSchema } from '@casecapture/shared';
import { ApiError } from './api';
import { errorKey, fieldErrorsFor, zodFieldErrors } from './errors';
import { arFull as ar, enFull as en } from '@/test/fullText';

const CODES = [
  'invalid_credentials',
  'account_suspended',
  'email_taken',
  'phone_taken',
  'rate_limited',
  'offline',
  'invalid_token',
  'password_too_short',
  'password_too_long',
  'password_only_digits',
  'phone_invalid',
  'email_invalid',
  'name_invalid',
  'identifier_invalid',
  'password_required',
  'token_required',
  'licence_invalid',
  'validation_failed',
  'invalid_refresh',
  'refresh_expired',
  'refresh_reused',
  'something_new_the_server_added',
];

const lookup = (dict: typeof en | typeof ar, key: string) => key.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], dict);

describe('error code mapping', () => {
  it('every code resolves to a sentence in BOTH English and Arabic', () => {
    for (const code of CODES) {
      const key = errorKey(code);
      expect(typeof lookup(en, key), `${code} -> ${key} (en)`).toBe('string');
      expect(typeof lookup(ar, key), `${code} -> ${key} (ar)`).toBe('string');
    }
  });

  it('all refresh problems say "please sign in again"', () => {
    for (const code of ['invalid_refresh', 'refresh_expired', 'refresh_reused', 'refresh_anything']) {
      expect(errorKey(code)).toBe('auth.errors.session_ended');
    }
  });

  it('unknown codes fall back to the generic sentence, never a raw code', () => {
    expect(errorKey('boom')).toBe('auth.errors.unknown');
  });
});

describe('field errors', () => {
  it('puts a taken email / phone on its own field', () => {
    expect(fieldErrorsFor(new ApiError(409, 'email_taken'))).toEqual({ email: 'email_taken' });
    expect(fieldErrorsFor(new ApiError(409, 'phone_taken'))).toEqual({ phone: 'phone_taken' });
  });

  it('passes a 422 field map through, and ignores errors that are not about a field', () => {
    expect(fieldErrorsFor(new ApiError(422, 'validation_failed', 'x', { name: 'name_invalid' }))).toEqual({ name: 'name_invalid' });
    expect(fieldErrorsFor(new ApiError(401, 'invalid_credentials'))).toEqual({});
    expect(fieldErrorsFor(new Error('x'))).toEqual({});
  });

  it('client-side validation with the shared rules yields the same codes the server uses', () => {
    const bad = registerSchema.safeParse({ name: 'A', phone: '123', email: 'nope', password: '12345678' });
    expect(bad.success).toBe(false);
    if (!bad.success) {
      expect(zodFieldErrors(bad.error.issues)).toEqual({
        name: 'name_invalid',
        phone: 'phone_invalid',
        email: 'email_invalid',
        password: 'password_only_digits',
      });
    }
    const short = resetSchema.safeParse({ token: 't', password: 'abc' });
    expect(short.success).toBe(false);
    if (!short.success) expect(zodFieldErrors(short.error.issues)).toEqual({ password: 'password_too_short' });
  });

  it('formats an Egyptian mobile the way the server stores it', () => {
    const ok = registerSchema.safeParse({ name: 'Dr Sara', phone: '01012345678', email: 'Sara@Example.com', password: 'secret-pass' });
    expect(ok.success && ok.data.phone).toBe('+201012345678');
    expect(ok.success && ok.data.email).toBe('sara@example.com');
  });
});
