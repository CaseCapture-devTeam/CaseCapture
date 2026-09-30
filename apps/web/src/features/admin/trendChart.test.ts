// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { nearestIndex, niceMax } from './ui/TrendChart';

describe('trend chart scale', () => {
  it('always ends on four equal, whole-number steps', () => {
    for (const max of [0, 1, 3, 4, 7, 8, 10, 23, 99, 101, 5000]) {
      const top = niceMax(max);
      expect(top % 4).toBe(0);
      expect(top).toBeGreaterThanOrEqual(max);
      expect(Number.isInteger(top / 4)).toBe(true);
    }
    expect(niceMax(8)).toBe(8);
    expect(niceMax(10)).toBe(20);
    expect(niceMax(0)).toBe(4);
  });
  it('finds the day under the pointer and stays inside the chart', () => {
    expect(nearestIndex(38, 38, 600, 30)).toBe(0);
    expect(nearestIndex(638, 38, 600, 30)).toBe(29);
    expect(nearestIndex(338, 38, 600, 31)).toBe(15);
    expect(nearestIndex(-500, 38, 600, 30)).toBe(0);
    expect(nearestIndex(5000, 38, 600, 30)).toBe(29);
    expect(nearestIndex(100, 38, 600, 1)).toBe(0);
  });
});
