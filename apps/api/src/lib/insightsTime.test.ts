import { describe, expect, it } from 'vitest';
import { HOUR_MS, buildActivityGrid, localSlot, weekIndex, weekStartDate } from './insightsTime.js';

const utc = (y: number, m: number, d: number, h = 0, min = 0) => Date.UTC(y, m - 1, d, h, min);

describe('localSlot (Africa/Cairo)', () => {
  it('is UTC+2 in winter and UTC+3 in summer', () => {
    // Wednesday 14 Jan 2026, 10:00 UTC -> 12:00 in Cairo
    expect(localSlot(utc(2026, 1, 14, 10))).toEqual({ weekday: 2, hour: 12 });
    // Wednesday 15 Jul 2026, 10:00 UTC -> 13:00 in Cairo
    expect(localSlot(utc(2026, 7, 15, 10))).toEqual({ weekday: 2, hour: 13 });
  });

  it('jumps forward when summer time starts (Friday 24 April 2026, midnight -> 01:00)', () => {
    expect(localSlot(utc(2026, 4, 23, 21, 59))).toEqual({ weekday: 3, hour: 23 }); // Thursday 23:59 (UTC+2)
    expect(localSlot(utc(2026, 4, 23, 22, 0))).toEqual({ weekday: 4, hour: 1 }); // Friday 01:00 (UTC+3): hour 00 never happened
  });

  it('falls back when summer time ends (Thursday 29 Oct 2026: 24:00 -> 23:00)', () => {
    expect(localSlot(utc(2026, 10, 29, 20, 59))).toEqual({ weekday: 3, hour: 23 }); // Thursday 23:59 (UTC+3)
    expect(localSlot(utc(2026, 10, 29, 21, 0))).toEqual({ weekday: 3, hour: 23 }); // the 23:00 hour happens a second time (UTC+2)
    expect(localSlot(utc(2026, 10, 29, 22, 0))).toEqual({ weekday: 4, hour: 0 }); // Friday 00:00
  });

  it('puts the week on Monday = 0 and Sunday = 6, and reads another zone when asked', () => {
    expect(localSlot(utc(2026, 9, 21, 12), 'UTC').weekday).toBe(0); // Monday
    expect(localSlot(utc(2026, 9, 20, 12), 'UTC').weekday).toBe(6); // Sunday
    expect(localSlot(utc(2026, 9, 21, 23), 'Africa/Cairo')).toEqual({ weekday: 1, hour: 2 }); // Tuesday 02:00
  });
});

describe('buildActivityGrid', () => {
  it('is 7 x 24, adds up buckets that land in the same local hour, and follows the summer-time shift', () => {
    const hour = (ms: number) => Math.floor(ms / HOUR_MS);
    const grid = buildActivityGrid([
      { hour: hour(utc(2026, 1, 14, 10)), n: 2 }, // winter Wednesday 12:00
      { hour: hour(utc(2026, 1, 21, 10)), n: 3 }, // another winter Wednesday, same slot
      { hour: hour(utc(2026, 7, 15, 10)), n: 4 }, // summer Wednesday: 13:00, not 12:00
    ]);
    expect(grid).toHaveLength(7);
    for (const row of grid) expect(row).toHaveLength(24);
    expect(grid[2]![12]).toBe(5);
    expect(grid[2]![13]).toBe(4);
    expect(grid.flat().reduce((a, b) => a + b, 0)).toBe(9);
  });

  it('is all zeros for no events', () => {
    expect(buildActivityGrid([]).flat().every((n) => n === 0)).toBe(true);
  });
});

describe('weeks', () => {
  it('start on Monday (UTC)', () => {
    expect(weekStartDate(weekIndex(utc(2026, 10, 2, 12)))).toBe('2026-09-28'); // Friday -> that week's Monday
    expect(weekStartDate(weekIndex(utc(2026, 9, 28, 0, 0)))).toBe('2026-09-28');
    expect(weekStartDate(weekIndex(utc(2026, 9, 27, 23, 59)))).toBe('2026-09-21'); // Sunday night is still the old week
    expect(weekIndex(utc(2026, 10, 2)) - weekIndex(utc(2026, 9, 21))).toBe(1);
  });
});
