// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { combineFeatures, localized } from './features';

describe('global feature switches', () => {
  it('everything is on when nothing says otherwise (an older licence card, or the config not loaded yet)', () => {
    expect(combineFeatures(undefined, undefined)).toEqual({ ocr: true, htmlExport: true, templates: true, backup: true, driveBackup: true });
    expect(combineFeatures(null, null).ocr).toBe(true);
  });
  it('a feature is off if EITHER the licence card or the public config switched it off', () => {
    const off = { ocr: false, htmlExport: true, templates: true, backup: true, driveBackup: true };
    expect(combineFeatures(off, undefined).ocr).toBe(false);
    expect(combineFeatures(undefined, off).ocr).toBe(false);
    expect(combineFeatures(off, { ...off, ocr: true, htmlExport: false })).toMatchObject({ ocr: false, htmlExport: false, templates: true });
  });
});

describe('owner-written texts', () => {
  it('shows the current language and falls back to the other one when it is empty', () => {
    expect(localized('Hello', 'مرحبا', 'en')).toBe('Hello');
    expect(localized('Hello', 'مرحبا', 'ar')).toBe('مرحبا');
    expect(localized('Hello', '', 'ar')).toBe('Hello');
    expect(localized('', 'مرحبا', 'en')).toBe('مرحبا');
  });
});
