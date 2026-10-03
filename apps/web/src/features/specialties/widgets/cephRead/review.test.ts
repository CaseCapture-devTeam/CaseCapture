// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { chipValues, entryText, readEntry, rowStatus, shouldPreTick, wantedKeys } from './review';
import { parseOf, reading } from './testkit';

describe('shouldPreTick', () => {
  it('ticks a double-checked, exactly named, unflagged reading into an empty field', () => {
    for (const verified of ['exact-text', 'two-reads', 'arith'] as const) expect(shouldPreTick(reading('sna', 84.5, { verified }), undefined)).toBe(true);
  });

  it('never ticks a reading that was read only once', () => {
    expect(shouldPreTick(reading('sna', 84.5, { verified: 'none' }), undefined)).toBe(false);
  });

  it('never ticks a name that was only matched by resemblance', () => {
    expect(shouldPreTick(reading('sna', 84.5, { labelMatch: 'fuzzy' }), undefined)).toBe(false);
  });

  it('never ticks a reading with any warning', () => {
    for (const flag of ['column-guess', 'equals-norm', 'ambiguous', 'inconsistent-anb', 'reread-mismatch', 'fuzzy-label', 'unit-unsure'] as const) {
      expect(shouldPreTick(reading('sna', 84.5, { flags: [flag] }), undefined)).toBe(false);
    }
  });

  it('never ticks a row that would replace a value (not even the same one)', () => {
    expect(shouldPreTick(reading('sna', 84.5), 82)).toBe(false);
    expect(shouldPreTick(reading('sna', 84.5), 84.5)).toBe(false);
    expect(shouldPreTick(reading('sna', 84.5), 0)).toBe(false); // zero is a value
  });

  it('does not look at the confidence level, only at the rule', () => {
    expect(shouldPreTick(reading('sna', 84.5, { level: 'low', confidence: 20 }), undefined)).toBe(true);
    expect(shouldPreTick(reading('sna', 84.5, { level: 'high', verified: 'none' }), undefined)).toBe(false);
  });
});

describe('readEntry', () => {
  it('reads plain, comma and unicode-minus numbers', () => {
    expect(readEntry('82.5', 'sna')).toEqual({ state: 'valid', value: 82.5 });
    expect(readEntry('82,5', 'sna')).toEqual({ state: 'valid', value: 82.5 });
    expect(readEntry(' 84 ', 'sna')).toEqual({ state: 'valid', value: 84 });
    expect(readEntry('−3', 'wits')).toEqual({ state: 'valid', value: -3 });
    expect(readEntry('–3,5', 'wits')).toEqual({ state: 'valid', value: -3.5 });
  });

  it('is empty for blank text, invalid for garbage and for numbers outside the field range', () => {
    expect(readEntry('', 'sna')).toEqual({ state: 'empty' });
    expect(readEntry('  ', 'sna')).toEqual({ state: 'empty' });
    expect(readEntry('abc', 'sna')).toEqual({ state: 'invalid' });
    expect(readEntry('82.5.1', 'sna')).toEqual({ state: 'invalid' });
    expect(readEntry('200', 'sna')).toEqual({ state: 'invalid' }); // SNA range is 55-110
    expect(readEntry('10', 'sna')).toEqual({ state: 'invalid' });
    expect(readEntry('55', 'sna')).toEqual({ state: 'valid', value: 55 });
  });
});

describe('rowStatus', () => {
  it('tells empty / replace / already apart', () => {
    expect(rowStatus('84.5', 'sna', undefined)).toMatchObject({ value: 84.5, unchanged: false, replace: false });
    expect(rowStatus('84.5', 'sna', 82)).toMatchObject({ value: 84.5, unchanged: false, replace: true });
    expect(rowStatus('84.5', 'sna', 84.5)).toMatchObject({ value: 84.5, unchanged: true, replace: false });
    expect(rowStatus('x', 'sna', 82)).toMatchObject({ value: undefined, unchanged: false, replace: false });
  });
});

describe('chipValues / entryText / wantedKeys', () => {
  it('offers the other values, best first, and swaps the shown one in', () => {
    const r = reading('sna', 84.5, { alternatives: [81.5, 84.5, 81.5] });
    expect(chipValues(r, 84.5)).toEqual([81.5]);
    expect(chipValues(r, 81.5)).toEqual([84.5]);
    expect(chipValues(r, undefined)).toEqual([84.5, 81.5]);
    expect(chipValues(undefined, 84.5)).toEqual([]);
    expect(chipValues(reading('sna', 84.5), 84.5)).toEqual([]);
  });

  it('formats numbers as the input shows them', () => {
    expect(entryText(84.5, 'sna')).toBe('84.5');
    expect(entryText(97, 'impa')).toBe('97');
  });

  it('lists the analyses in use, anything else the report held and moved rows once each', () => {
    const parse = parseOf([reading('coA', 93), reading('sna', 84.5)]);
    const list = wantedKeys(['sna', 'snb'], parse, ['wits']);
    expect(list).toEqual(['sna', 'snb', 'coA', 'wits']);
  });
});
