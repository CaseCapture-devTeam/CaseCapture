// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { DEFAULT_GLOBAL_FEATURES } from '@casecapture/shared';
import { combineFeatures, localized } from './features';

describe('global feature switches', () => {
  it('everything is on its default when nothing says otherwise (an older licence card, or the config not loaded yet)', () => {
    expect(combineFeatures(undefined, undefined)).toEqual({ ocr: true, htmlExport: true, templates: true, backup: true, driveBackup: true, journey: true, patientPage: true, teams: false, cycle: true, portfolio: true, portfolioIndexable: false, syncNotes: false });
    expect(combineFeatures(null, null).ocr).toBe(true);
  });
  it('a feature is off if EITHER the licence card or the public config switched it off', () => {
    const off = { ...DEFAULT_GLOBAL_FEATURES, ocr: false };
    expect(combineFeatures(off, undefined).ocr).toBe(false);
    expect(combineFeatures(undefined, off).ocr).toBe(false);
    expect(combineFeatures(off, { ...off, ocr: true, htmlExport: false })).toMatchObject({ ocr: false, htmlExport: false, templates: true });
  });
  it('change notes are on unless the licence card or the config says off', () => {
    expect(combineFeatures({ ...DEFAULT_GLOBAL_FEATURES, syncNotes: false }, undefined).syncNotes).toBe(false);
    expect(combineFeatures(undefined, { ...DEFAULT_GLOBAL_FEATURES, syncNotes: false }).syncNotes).toBe(false);
    expect(combineFeatures(undefined, undefined).syncNotes).toBe(false);
  });
});

describe('a key missing from an old card or config means that key default, not simply on', () => {
  const FIVE = { ocr: true, htmlExport: true, templates: true, backup: true, driveBackup: true } as never;
  it('team cases stay off when either side does not know the key, even if the other says on', () => {
    expect(combineFeatures(FIVE, FIVE).teams).toBe(false);
    expect(combineFeatures({ ...DEFAULT_GLOBAL_FEATURES, teams: true }, FIVE).teams).toBe(false);
    expect(combineFeatures(FIVE, { ...DEFAULT_GLOBAL_FEATURES, teams: true }).teams).toBe(false);
    expect(combineFeatures(undefined, { ...DEFAULT_GLOBAL_FEATURES, teams: true }).teams).toBe(false);
  });
  it('the connected case flow is on by default, is on when a side does not know the key, and the owner can switch it off', () => {
    expect(combineFeatures(FIVE, FIVE).cycle).toBe(true);
    expect(combineFeatures({ ...DEFAULT_GLOBAL_FEATURES, cycle: false }, undefined).cycle).toBe(false);
    expect(combineFeatures(undefined, { ...DEFAULT_GLOBAL_FEATURES, cycle: false }).cycle).toBe(false);
  });
  it('team cases are on only when BOTH sides say so', () => {
    const on = { ...DEFAULT_GLOBAL_FEATURES, teams: true };
    expect(combineFeatures(on, on).teams).toBe(true);
  });
  it('the journey and the patient page are on by default, and the owner can switch them off', () => {
    expect(combineFeatures(FIVE, FIVE)).toMatchObject({ journey: true, patientPage: true });
    expect(combineFeatures({ ...DEFAULT_GLOBAL_FEATURES, journey: false }, undefined).journey).toBe(false);
    expect(combineFeatures(undefined, { ...DEFAULT_GLOBAL_FEATURES, patientPage: false }).patientPage).toBe(false);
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
