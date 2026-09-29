import { describe, expect, it } from 'vitest';
import { isEmail, normalizePhone } from './phone.js';

describe('normalizePhone', () => {
  it('formats Egyptian local numbers to E.164', () => {
    expect(normalizePhone('01012345678')).toBe('+201012345678');
    expect(normalizePhone('01212345678')).toBe('+201212345678');
    expect(normalizePhone('01512345678')).toBe('+201512345678');
    expect(normalizePhone('01112345678')).toBe('+201112345678');
  });

  it('converts Arabic-Indic digits before formatting', () => {
    expect(normalizePhone('٠١٠١٢٣٤٥٦٧٨')).toBe('+201012345678');
  });

  it('accepts already-international + numbers, stripping separators', () => {
    expect(normalizePhone('+44 7700 900123')).toBe('+447700900123');
    expect(normalizePhone('+1 (555) 123-4567')).toBe('+15551234567');
  });

  it('converts 00-prefixed numbers to +', () => {
    expect(normalizePhone('00201012345678')).toBe('+201012345678');
    expect(normalizePhone('00447700900123')).toBe('+447700900123');
  });

  it('rejects invalid numbers', () => {
    expect(normalizePhone('12345')).toBeNull();
    expect(normalizePhone('not a phone')).toBeNull();
    expect(normalizePhone('')).toBeNull();
    expect(normalizePhone('0199999999')).toBeNull(); // only 10 digits, not 11
    expect(normalizePhone('+123')).toBeNull(); // too short
    expect(normalizePhone('+1234567890123456')).toBeNull(); // too long
  });
});

describe('isEmail', () => {
  it('recognises emails', () => {
    expect(isEmail('a@b.com')).toBe(true);
    expect(isEmail('foo.bar+baz@example.co')).toBe(true);
  });

  it('rejects phone numbers and garbage', () => {
    expect(isEmail('+201012345678')).toBe(false);
    expect(isEmail('01012345678')).toBe(false);
    expect(isEmail('not-an-email')).toBe(false);
  });
});
