import { describe, expect, it } from 'vitest';
import { cleanWhatsAppNumber, isEmail, normalizePhone } from './phone.js';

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

describe('cleanWhatsAppNumber', () => {
  it('turns an Egyptian mobile number into its international form', () => {
    expect(cleanWhatsAppNumber('0100 123 4567')).toBe('+201001234567');
    expect(cleanWhatsAppNumber('٠١٠٠١٢٣٤٥٦٧')).toBe('+201001234567');
    expect(cleanWhatsAppNumber('+20 100-123-4567')).toBe('+201001234567');
  });

  it('keeps a number from another country as typed, digits only', () => {
    expect(cleanWhatsAppNumber('+966 55 123 4567')).toBe('+966551234567');
    expect(cleanWhatsAppNumber('00966551234567')).toBe('+966551234567');
    expect(cleanWhatsAppNumber('020 7946 0958')).toBe('02079460958');
  });

  it('gives nothing for text without a digit, and never more than 20 characters', () => {
    expect(cleanWhatsAppNumber('')).toBe('');
    expect(cleanWhatsAppNumber('call me')).toBe('');
    expect(cleanWhatsAppNumber('+')).toBe('');
    expect(cleanWhatsAppNumber('+' + '9'.repeat(30))).toHaveLength(20);
    expect(cleanWhatsAppNumber('9'.repeat(30))).toHaveLength(20);
  });
});
