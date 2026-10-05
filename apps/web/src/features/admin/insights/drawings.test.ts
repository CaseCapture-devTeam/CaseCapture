// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { HUNDRED_SHADES, furthestStep } from './JourneyHundred';
import { riverXs } from './JourneyRiver';

describe('the hundred squares', () => {
  it('colours square by square from the first, the furthest step first', () => {
    const levels = Array.from({ length: 100 }, (_, i) => furthestStep(i, [100, 65, 50, 15]));
    expect(levels.slice(0, 15).every((l) => l === 3)).toBe(true);
    expect(levels.slice(15, 50).every((l) => l === 2)).toBe(true);
    expect(levels.slice(50, 65).every((l) => l === 1)).toBe(true);
    expect(levels.slice(65).every((l) => l === 0)).toBe(true);
  });
  it('has one shade per step, the strongest for paid', () => {
    expect(HUNDRED_SHADES).toHaveLength(4);
    expect(HUNDRED_SHADES[3]).toBe('var(--chart-1)');
  });
  it('shows everyone as signed-up-only when nobody went further (and nothing when the numbers are all 0)', () => {
    expect(furthestStep(0, [100, 0, 0, 0])).toBe(0);
    expect(furthestStep(40, [0, 0, 0, 0])).toBe(0);
  });
});

describe('the river', () => {
  it('spaces the steps evenly from left to right, with room at both ends for the names', () => {
    [80, 293.33, 506.67, 720].forEach((x, i) => expect(riverXs(4, false)[i]).toBeCloseTo(x, 1));
  });
  it('mirrors the positions (not the text) for Arabic', () => {
    expect(riverXs(4, true)).toEqual(riverXs(4, false).map((x) => 800 - x));
    expect(riverXs(4, true)[0]).toBeGreaterThan(riverXs(4, true)[3]!);
  });
  it('keeps every name at least 150 units from the next', () => {
    const xs = riverXs(4, false);
    for (let i = 1; i < xs.length; i++) expect(xs[i]! - xs[i - 1]!).toBeGreaterThan(150);
  });
  it('puts a single step in the middle', () => {
    expect(riverXs(1, false)).toEqual([400]);
  });
});
