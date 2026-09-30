// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { isCompleteCode, isPlausibleRecovery, nextEnrolStep, normaliseCode, normaliseRecovery, proofFor, recoveryFileText } from './mfaLogic';

describe('two-step login code box', () => {
  it('keeps at most six digits from whatever was typed or pasted', () => {
    expect(normaliseCode('123456')).toBe('123456');
    expect(normaliseCode('123 456')).toBe('123456');
    expect(normaliseCode('12-34-56')).toBe('123456');
    expect(normaliseCode('1234567890')).toBe('123456');
    expect(normaliseCode('abc12')).toBe('12');
  });
  it('understands Arabic-Indic digits', () => {
    expect(normaliseCode('١٢٣٤٥٦')).toBe('123456');
  });
  it('is complete only with exactly six digits', () => {
    expect(isCompleteCode('123456')).toBe(true);
    expect(isCompleteCode('12345')).toBe(false);
    expect(isCompleteCode('')).toBe(false);
  });
  it('accepts a plausible recovery code and lower-cases it', () => {
    expect(isPlausibleRecovery('abcde-fghij')).toBe(true);
    expect(isPlausibleRecovery('abc')).toBe(false);
    expect(normaliseRecovery('  ABCDE-FGHIJ ')).toBe('abcde-fghij');
  });
  it('builds the proof for the server from the current mode', () => {
    expect(proofFor('code', '123 456')).toEqual({ code: '123456' });
    expect(proofFor('code', '123')).toBeNull();
    expect(proofFor('recovery', 'ABCDE-FGHIJ')).toEqual({ recoveryCode: 'abcde-fghij' });
    expect(proofFor('recovery', 'short')).toBeNull();
  });
});

describe('mandatory set-up screen', () => {
  it('moves scan, then codes, then done, and ignores events out of order', () => {
    expect(nextEnrolStep('scan', 'enabled')).toBe('codes');
    expect(nextEnrolStep('codes', 'saved')).toBe('done');
    expect(nextEnrolStep('scan', 'saved')).toBe('scan');
    expect(nextEnrolStep('codes', 'enabled')).toBe('codes');
  });
  it('writes the recovery codes file with every code numbered', () => {
    const text = recoveryFileText(['aaaaa-bbbbb', 'ccccc-ddddd'], 'owner@example.com', new Date('2026-09-30T10:00:00Z'), 'en');
    expect(text).toContain('owner@example.com');
    expect(text).toContain('2026-09-30');
    expect(text).toContain('01. aaaaa-bbbbb');
    expect(text).toContain('02. ccccc-ddddd');
    expect(recoveryFileText(['aaaaa-bbbbb'], 'x@y.z', new Date(), 'ar')).toContain('رموز الاسترداد');
  });
});
