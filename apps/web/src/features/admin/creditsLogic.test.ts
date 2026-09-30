import { describe, expect, it } from 'vitest';
import { creditsSettingsSchema, DEFAULT_CREDITS_SETTINGS } from '@casecapture/shared';
import { moveTier, normalizeTiers, tierProblem, tierSummary } from './creditsLogic';

describe('normalizeTiers', () => {
  it('sorts from the smallest to the largest amount', () => {
    expect(normalizeTiers([{ pay: 50_000, bonus: 10_000 }, { pay: 10_000, bonus: 1_000 }, { pay: 25_000, bonus: 4_000 }]).map((t) => t.pay)).toEqual([10_000, 25_000, 50_000]);
  });
  it('drops rows with no amount, and keeps the last row typed for a repeated amount', () => {
    expect(normalizeTiers([{ pay: 0, bonus: 500 }, { pay: Number.NaN, bonus: 1 }, { pay: 10_000, bonus: 1_000 }, { pay: 10_000, bonus: 2_000 }])).toEqual([{ pay: 10_000, bonus: 2_000 }]);
  });
  it('turns a missing or negative bonus into 0 and rounds to whole piasters', () => {
    expect(normalizeTiers([{ pay: 10_000.4, bonus: Number.NaN }, { pay: 20_000, bonus: -5 }])).toEqual([{ pay: 10_000, bonus: 0 }, { pay: 20_000, bonus: 0 }]);
  });
  it('always produces something the server accepts', () => {
    const messy = normalizeTiers([{ pay: 30_000, bonus: 1 }, { pay: 0, bonus: 0 }, { pay: 5_000, bonus: 100 }, { pay: 30_000, bonus: 9 }]);
    expect(creditsSettingsSchema.safeParse({ ...DEFAULT_CREDITS_SETTINGS, tiers: messy }).success).toBe(true);
    expect(normalizeTiers([])).toEqual([]);
  });
});

describe('tierSummary', () => {
  it('says what a customer pays and gets, and the bonus percentage', () => {
    expect(tierSummary({ pay: 25_000, bonus: 4_000 })).toEqual({ pay: 25_000, get: 29_000, bonus: 4_000, percent: 16 });
    expect(tierSummary({ pay: 10_000, bonus: 1_000 }).percent).toBe(10);
    expect(tierSummary({ pay: 0, bonus: 100 }).percent).toBe(0);
    expect(tierSummary({ pay: Number.NaN, bonus: Number.NaN })).toEqual({ pay: 0, get: 0, bonus: 0, percent: 0 });
  });
});

describe('tierProblem and moveTier', () => {
  it('reports what will be tidied on save', () => {
    expect(tierProblem([{ pay: 1, bonus: 0 }, { pay: 2, bonus: 0 }])).toBeNull();
    expect(tierProblem([{ pay: 2, bonus: 0 }, { pay: 1, bonus: 0 }])).toBe('unsorted');
    expect(tierProblem([{ pay: 2, bonus: 0 }, { pay: 2, bonus: 1 }])).toBe('duplicate');
    expect(tierProblem([{ pay: 0, bonus: 0 }])).toBe('empty_amount');
  });
  it('moves rows and stops at the ends', () => {
    expect(moveTier(['a', 'b', 'c'], 1, -1)).toEqual(['b', 'a', 'c']);
    expect(moveTier(['a', 'b', 'c'], 1, 1)).toEqual(['a', 'c', 'b']);
    expect(moveTier(['a', 'b'], 0, -1)).toEqual(['a', 'b']);
    expect(moveTier(['a', 'b'], 1, 1)).toEqual(['a', 'b']);
  });
});
