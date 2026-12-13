import { describe, expect, it } from 'vitest';
import { cairoToUtc, normalizeReceiptText, receiptPhoneDigits, textToPiasters, toPiasters } from './receiptText.js';

describe('Cairo time', () => {
  it('uses summer time in October and winter time in January', () => {
    expect(cairoToUtc(2026, 10, 12, 14, 35)).toBe(Date.UTC(2026, 9, 12, 11, 35));
    expect(cairoToUtc(2026, 1, 12, 14, 35)).toBe(Date.UTC(2026, 0, 12, 12, 35));
  });
  it('refuses a day that does not exist', () => {
    expect(cairoToUtc(2026, 2, 31, 10, 0)).toBeUndefined();
  });
});

describe('normalizeReceiptText', () => {
  it('folds Arabic-Indic and Persian digits and separators, strips direction marks', () => {
    expect(normalizeReceiptText('٤٬٣٠٠٫٥٠')).toBe('4,300.50');
    expect(normalizeReceiptText('۱۲۳')).toBe('123');
    expect(normalizeReceiptText('\u200e12\u200f  34')).toBe('12 34');
    expect(normalizeReceiptText('a\u00a0b\r\nc')).toBe('a b\nc');
  });
});

describe('amounts', () => {
  it('turns what was typed into piasters', () => {
    expect(textToPiasters('300')).toBe(30000);
    expect(textToPiasters('300.5')).toBe(30050);
    expect(textToPiasters(' 1,250.25 ')).toBe(125025);
    expect(textToPiasters('٣٠٠')).toBe(30000);
  });
  it('rejects what is not an amount', () => {
    expect(textToPiasters('')).toBeNull();
    expect(textToPiasters('abc')).toBeNull();
    expect(textToPiasters('0')).toBeNull();
    expect(textToPiasters('12.345')).toBeNull();
    expect(textToPiasters('-5')).toBeNull();
  });
  it('pads the fraction', () => {
    expect(toPiasters('4,300', '5')).toBe(430050);
    expect(toPiasters('650')).toBe(65000);
  });
});

describe('receiptPhoneDigits', () => {
  it('accepts the usual ways of writing an Egyptian mobile number', () => {
    expect(receiptPhoneDigits('01055501234')).toBe('01055501234');
    expect(receiptPhoneDigits('010 5550 1234')).toBe('01055501234');
    expect(receiptPhoneDigits('+20 10 5550 1234')).toBe('01055501234');
    expect(receiptPhoneDigits('0020-10-5550-1234')).toBe('01055501234');
    expect(receiptPhoneDigits('٠١٠٥٥٥٠١٢٣٤')).toBe('01055501234');
    expect(receiptPhoneDigits('1055501234')).toBe('01055501234');
  });
  it('refuses anything else', () => {
    expect(receiptPhoneDigits('01355501234')).toBeUndefined();
    expect(receiptPhoneDigits('0105550123')).toBeUndefined();
    expect(receiptPhoneDigits('name@bank')).toBeUndefined();
  });
});
