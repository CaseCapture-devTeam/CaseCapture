import { describe, expect, it } from 'vitest';
import {
  addCalendarDays,
  addCalendarMonths,
  addDaysToDateOnly,
  ageInYears,
  dateOnlyNumber,
  daysBetween,
  formatDateOnly,
  formatInstant,
  isDateOnly,
  isRealTime,
  isValidTimeZone,
  localDay,
  parseDateInput,
  safeTimeZone,
  startOfLocalDay,
  startOfNextLocalDay,
  toDateInput,
  wallDaysUntil,
  wallToUtc,
  zoneChanges,
  zoneOffsetMs,
  zonedParts,
} from './dates.js';

const H = 3_600_000;
const CAIRO = 'Africa/Cairo';

/** Wall clock text of an instant: "2026-10-20 00:35". */
const wall = (ms: number, tz: string): string => {
  const p = zonedParts(ms, tz);
  const z = (n: number) => String(n).padStart(2, '0');
  return `${p.year}-${z(p.month)}-${z(p.day)} ${z(p.hour)}:${z(p.minute)}`;
};

describe('isRealTime', () => {
  it('refuses everything that would print as 1970, Invalid Date or NaN', () => {
    for (const bad of [0, 1, -1, Number.NaN, Number.POSITIVE_INFINITY, null, undefined, '2026-01-01', {}, 86_400_000, Date.UTC(2014, 11, 31)]) expect(isRealTime(bad)).toBe(false);
  });
  it('accepts a normal moment', () => {
    expect(isRealTime(Date.UTC(2026, 9, 20))).toBe(true);
    expect(isRealTime(Date.now())).toBe(true);
  });
});

describe('time zones', () => {
  it('knows real zones and falls back to Cairo for a made-up one', () => {
    expect(isValidTimeZone('Asia/Riyadh')).toBe(true);
    expect(isValidTimeZone('Mars/Olympus')).toBe(false);
    expect(isValidTimeZone('')).toBe(false);
    expect(safeTimeZone('Mars/Olympus')).toBe(CAIRO);
    expect(safeTimeZone(undefined)).toBe(CAIRO);
    expect(safeTimeZone('Europe/London')).toBe('Europe/London');
  });
  it('Cairo is +2 in winter and +3 in summer (summer time is back since 2023)', () => {
    expect(zoneOffsetMs(Date.UTC(2026, 0, 15, 12), CAIRO)).toBe(2 * H);
    expect(zoneOffsetMs(Date.UTC(2026, 6, 15, 12), CAIRO)).toBe(3 * H);
  });
  it('Cairo changes clocks forward on the last Friday of April and back on the last Thursday of October 2026', () => {
    // Forward: Friday 24 April 2026, 00:00 -> 01:00 (UTC+2 -> UTC+3). The last second of winter time is Thursday 23 April 21:59:59 UTC.
    expect(zoneOffsetMs(Date.UTC(2026, 3, 23, 21, 59, 59), CAIRO)).toBe(2 * H);
    expect(zoneOffsetMs(Date.UTC(2026, 3, 23, 22, 0, 0), CAIRO)).toBe(3 * H);
    // Back: Thursday 29 October 2026, 24:00 -> 23:00 (UTC+3 -> UTC+2). The first moment of winter time is 21:00 UTC on the 29th.
    expect(zoneOffsetMs(Date.UTC(2026, 9, 29, 20, 59, 59), CAIRO)).toBe(3 * H);
    expect(zoneOffsetMs(Date.UTC(2026, 9, 29, 21, 0, 0), CAIRO)).toBe(2 * H);
  });
  it('Riyadh has no summer time', () => {
    expect(zoneOffsetMs(Date.UTC(2026, 0, 15), 'Asia/Riyadh')).toBe(3 * H);
    expect(zoneOffsetMs(Date.UTC(2026, 6, 15), 'Asia/Riyadh')).toBe(3 * H);
  });
});

describe('wallToUtc', () => {
  it('round-trips ordinary wall times in every test zone', () => {
    for (const tz of [CAIRO, 'Asia/Riyadh', 'Europe/London', 'America/New_York', 'Pacific/Auckland']) {
      const t = wallToUtc(2026, 6, 15, 9, 30, 0, 0, tz);
      expect(wall(t, tz)).toBe('2026-06-15 09:30');
    }
  });
  it('a time that happens twice gives the first one (New York, 1 Nov 2026 01:30)', () => {
    const t = wallToUtc(2026, 11, 1, 1, 30, 0, 0, 'America/New_York');
    expect(new Date(t).toISOString()).toBe('2026-11-01T05:30:00.000Z'); // 01:30 EDT, the first
  });
  it('a time that never happens is not earlier than asked (New York, 8 Mar 2026 02:30)', () => {
    const t = wallToUtc(2026, 3, 8, 2, 30, 0, 0, 'America/New_York');
    expect(wall(t, 'America/New_York')).toBe('2026-03-08 03:30');
  });
  it('answers NaN for 31 February', () => {
    expect(Number.isNaN(wallToUtc(2026, 2, 31, 0, 0, 0, 0, CAIRO))).toBe(true);
  });
});

describe('localDay and day boundaries', () => {
  it('the same instant is two different days in two countries', () => {
    const t = Date.UTC(2026, 9, 19, 22, 30); // 22:30 UTC
    expect(localDay(t, CAIRO)).toBe('2026-10-20'); // 01:30 (summer time)
    expect(localDay(t, 'America/New_York')).toBe('2026-10-19'); // 18:30
    expect(localDay(t, 'Pacific/Auckland')).toBe('2026-10-20'); // 11:30
    expect(localDay(t, 'Asia/Riyadh')).toBe('2026-10-20');
    expect(localDay(t, 'Europe/London')).toBe('2026-10-19'); // 23:30 BST
  });
  it('startOfLocalDay is local midnight and next day follows it, also on a 25-hour day', () => {
    const noon = wallToUtc(2026, 10, 29, 12, 0, 0, 0, CAIRO);
    const start = startOfLocalDay(noon, CAIRO);
    expect(wall(start, CAIRO)).toBe('2026-10-29 00:00');
    expect(startOfNextLocalDay(noon, CAIRO) - start).toBe(25 * H); // Cairo, 29 Oct 2026: clocks go back at midnight
    const spring = wallToUtc(2026, 4, 25, 12, 0, 0, 0, CAIRO);
    expect(startOfNextLocalDay(spring, CAIRO) - startOfLocalDay(spring, CAIRO)).toBe(24 * H);
  });
  it('a 23-hour day is one day (Cairo, 24 April 2026 starts at 01:00)', () => {
    const noon = wallToUtc(2026, 4, 24, 12, 0, 0, 0, CAIRO);
    expect(wall(startOfLocalDay(noon, CAIRO), CAIRO)).toBe('2026-04-24 01:00'); // midnight does not exist
    expect(startOfNextLocalDay(noon, CAIRO) - startOfLocalDay(noon, CAIRO)).toBe(23 * H);
  });
});

describe('addCalendarDays keeps the wall-clock time across summer-time changes', () => {
  it('THE BUG: updated 20 Oct 2026 00:35 in Cairo + 90 days is 18 Jan 2027 00:35, not 17 Jan 23:35', () => {
    const updated = wallToUtc(2026, 10, 20, 0, 35, 0, 0, CAIRO);
    const end = addCalendarDays(updated, 90, CAIRO);
    expect(wall(end, CAIRO)).toBe('2027-01-18 00:35');
    expect(localDay(end, CAIRO)).toBe('2027-01-18');
    // the old maths:
    const old = updated + 90 * 86_400_000;
    expect(wall(old, CAIRO)).toBe('2027-01-17 23:35');
  });
  it('Cairo across the April change (24 Apr 2026) and the October change (29 Oct 2026)', () => {
    const a = wallToUtc(2026, 4, 1, 9, 0, 0, 0, CAIRO);
    expect(wall(addCalendarDays(a, 90, CAIRO), CAIRO)).toBe('2026-06-30 09:00');
    const b = wallToUtc(2026, 10, 1, 9, 0, 0, 0, CAIRO);
    expect(wall(addCalendarDays(b, 90, CAIRO), CAIRO)).toBe('2026-12-30 09:00');
    expect(addCalendarDays(b, 90, CAIRO) - b).toBe(90 * 24 * H + H); // one 25-hour day inside
    expect(addCalendarDays(a, 90, CAIRO) - a).toBe(90 * 24 * H - H); // one 23-hour day inside
  });
  it('Riyadh never changes: 90 days are exactly 90 x 24 h', () => {
    const t = wallToUtc(2026, 10, 20, 0, 35, 0, 0, 'Asia/Riyadh');
    expect(addCalendarDays(t, 90, 'Asia/Riyadh') - t).toBe(90 * 24 * H);
    expect(wall(addCalendarDays(t, 90, 'Asia/Riyadh'), 'Asia/Riyadh')).toBe('2027-01-18 00:35');
  });
  it('London (25 Oct 2026 clocks go back) and New York (1 Nov 2026)', () => {
    const l = wallToUtc(2026, 10, 20, 8, 15, 0, 0, 'Europe/London');
    expect(wall(addCalendarDays(l, 90, 'Europe/London'), 'Europe/London')).toBe('2027-01-18 08:15');
    const n = wallToUtc(2026, 10, 20, 8, 15, 0, 0, 'America/New_York');
    expect(wall(addCalendarDays(n, 90, 'America/New_York'), 'America/New_York')).toBe('2027-01-18 08:15');
    expect(addCalendarDays(n, 90, 'America/New_York') - n).toBe(90 * 24 * H + H);
  });
  it('Auckland (summer time starts 27 Sep 2026, ends 4 Apr 2027)', () => {
    const t = wallToUtc(2026, 9, 20, 10, 0, 0, 0, 'Pacific/Auckland');
    expect(wall(addCalendarDays(t, 30, 'Pacific/Auckland'), 'Pacific/Auckland')).toBe('2026-10-20 10:00');
    expect(addCalendarDays(t, 30, 'Pacific/Auckland') - t).toBe(30 * 24 * H - H);
    const u = wallToUtc(2027, 3, 20, 10, 0, 0, 0, 'Pacific/Auckland');
    expect(wall(addCalendarDays(u, 30, 'Pacific/Auckland'), 'Pacific/Auckland')).toBe('2027-04-19 10:00');
  });
  it('7 and 9 days, negative days, and the month end', () => {
    const t = wallToUtc(2026, 10, 25, 23, 45, 0, 0, CAIRO);
    expect(wall(addCalendarDays(t, 7, CAIRO), CAIRO)).toBe('2026-11-01 23:45');
    expect(wall(addCalendarDays(t, -7, CAIRO), CAIRO)).toBe('2026-10-18 23:45');
    expect(wall(addCalendarDays(wallToUtc(2026, 1, 31, 10, 0, 0, 0, CAIRO), 1, CAIRO), CAIRO)).toBe('2026-02-01 10:00');
  });
  it('keeps the milliseconds', () => {
    const t = wallToUtc(2026, 10, 20, 0, 35, 12, 345, CAIRO);
    expect(addCalendarDays(t, 1, CAIRO) % 1000).toBe(345);
  });
  it('months: 31 Jan + 1 month is 28 Feb; a year is a year across summer time', () => {
    const t = wallToUtc(2027, 1, 31, 9, 0, 0, 0, CAIRO);
    expect(wall(addCalendarMonths(t, 1, CAIRO), CAIRO)).toBe('2027-02-28 09:00');
    const y = wallToUtc(2026, 10, 20, 0, 35, 0, 0, CAIRO);
    expect(wall(addCalendarMonths(y, 12, CAIRO), CAIRO)).toBe('2027-10-20 00:35');
  });
});

describe('daysBetween counts calendar days, not hours / 24', () => {
  it('a 25-hour day is one day', () => {
    const a = wallToUtc(2026, 10, 28, 23, 0, 0, 0, CAIRO);
    const b = wallToUtc(2026, 10, 30, 1, 0, 0, 0, CAIRO);
    expect(daysBetween(a, b, CAIRO)).toBe(2);
  });
  it('late evening to early morning is one day apart', () => {
    const a = wallToUtc(2026, 5, 1, 23, 59, 0, 0, 'America/New_York');
    const b = wallToUtc(2026, 5, 2, 0, 1, 0, 0, 'America/New_York');
    expect(daysBetween(a, b, 'America/New_York')).toBe(1);
    expect(daysBetween(b, a, 'America/New_York')).toBe(-1);
  });
});

describe('date boxes (type="date") round-trip in any zone', () => {
  it.each([CAIRO, 'America/New_York', 'Asia/Riyadh', 'Pacific/Auckland', 'Pacific/Honolulu', 'Etc/GMT+5', 'Etc/GMT-3'])('%s: the day typed is the day shown, also after saving as an instant', (tz) => {
    for (const day of ['2026-01-01', '2026-04-24', '2026-10-29', '2026-12-31', '2028-02-29']) {
      const ms = parseDateInput(day, tz);
      expect(ms).not.toBeNull();
      expect(toDateInput(ms, tz)).toBe(day);
      const start = parseDateInput(day, tz, 'start')!;
      expect(toDateInput(start, tz)).toBe(day);
      expect(localDay(start - 1, tz)).not.toBe(day); // the very first moment of the day
    }
  });
  it('refuses what is not a date', () => {
    for (const bad of ['', '2026-13-01', '2026-02-30', '26-01-01', '2026/01/01', 'tomorrow']) expect(parseDateInput(bad, CAIRO)).toBeNull();
  });
  it('shows nothing for a missing or zero time', () => {
    expect(toDateInput(0, CAIRO)).toBe('');
    expect(toDateInput(null, CAIRO)).toBe('');
    expect(toDateInput(undefined, CAIRO)).toBe('');
  });
});

describe('date-only values are never shifted', () => {
  it('prints the very day it holds, whatever the machine zone is', () => {
    expect(formatDateOnly('2026-11-02', 'en', { day: 'numeric', month: 'long', year: 'numeric' })).toBe('2 November 2026');
    expect(formatDateOnly('2026-01-01', 'en', { day: 'numeric', month: 'short' })).toBe('1 Jan');
    expect(formatDateOnly('not a date', 'en')).toBe('');
  });
  it('adds days on the calendar', () => {
    expect(addDaysToDateOnly('2026-10-28', 3)).toBe('2026-10-31');
    expect(addDaysToDateOnly('2026-12-30', 3)).toBe('2027-01-02');
    expect(addDaysToDateOnly('2026-03-01', -1)).toBe('2026-02-28');
    expect(dateOnlyNumber('1970-01-02')).toBe(1);
    expect(isDateOnly('2026-02-29')).toBe(false);
    expect(isDateOnly('2028-02-29')).toBe(true);
  });
  it('ages count the birthday on its own day', () => {
    expect(ageInYears('2000-10-20', '2026-10-19')).toBe(25);
    expect(ageInYears('2000-10-20', '2026-10-20')).toBe(26);
    expect(ageInYears('2000-02-29', '2027-02-28')).toBe(26);
    expect(ageInYears('2030-01-01', '2026-01-01')).toBeNull();
    expect(ageInYears('x', '2026-01-01')).toBeNull();
  });
});

describe('printing an instant', () => {
  const t = wallToUtc(2026, 10, 20, 0, 35, 0, 0, CAIRO);
  it('prints in the dentist zone', () => {
    expect(formatInstant(t, 'en', CAIRO, { day: 'numeric', month: 'long', year: 'numeric' })).toBe('20 October 2026');
    expect(formatInstant(t, 'en', 'America/New_York', { day: 'numeric', month: 'long', year: 'numeric' })).toBe('19 October 2026');
  });
  it('prints nothing for 0, NaN and undefined', () => {
    for (const bad of [0, Number.NaN, undefined, null]) expect(formatInstant(bad, 'en', CAIRO)).toBe('');
  });
  it('Arabic with Western digits for files', () => {
    expect(formatInstant(t, 'ar', CAIRO, { day: 'numeric', month: 'long', year: 'numeric' }, true)).toMatch(/20/);
  });
});

describe('zoneChanges', () => {
  it('finds both Cairo clock changes of 2026 to the second', () => {
    const { start, changes } = zoneChanges(CAIRO, Date.UTC(2026, 0, 1), Date.UTC(2027, 0, 1));
    expect(start).toBe(2 * H);
    expect(changes).toEqual([
      { at: Date.UTC(2026, 3, 23, 22, 0, 0), offset: 3 * H },
      { at: Date.UTC(2026, 9, 29, 21, 0, 0), offset: 2 * H },
    ]);
  });
  it('Riyadh has none, New York has two, Auckland two', () => {
    expect(zoneChanges('Asia/Riyadh', Date.UTC(2026, 0, 1), Date.UTC(2027, 0, 1)).changes).toEqual([]);
    expect(zoneChanges('America/New_York', Date.UTC(2026, 0, 1), Date.UTC(2027, 0, 1)).changes).toHaveLength(2);
    expect(zoneChanges('Pacific/Auckland', Date.UTC(2026, 0, 1), Date.UTC(2027, 0, 1)).changes).toHaveLength(2);
  });
});

describe('garbage in, nothing out (never a throw, never 1970)', () => {
  it('calendar helpers answer NaN or an empty text for a time that is not a number', () => {
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      expect(localDay(bad, CAIRO)).toBe('');
      expect(Number.isNaN(addCalendarDays(bad, 90, CAIRO))).toBe(true);
      expect(Number.isNaN(addCalendarMonths(bad, 1, CAIRO))).toBe(true);
      expect(Number.isNaN(startOfLocalDay(bad, CAIRO))).toBe(true);
      expect(Number.isNaN(daysBetween(bad, 0, CAIRO))).toBe(true);
      expect(toDateInput(bad, CAIRO)).toBe('');
      expect(formatInstant(bad, 'en', CAIRO)).toBe('');
    }
  });
});

describe('wallDaysUntil ("N days left")', () => {
  it('counts the days on the wall clock, so a clock change does not add a day', () => {
    const now = wallToUtc(2026, 10, 28, 22, 0, 0, 0, CAIRO); // summer time
    const end = wallToUtc(2026, 11, 2, 22, 0, 0, 0, CAIRO); // after the clocks went back: 5 calendar days later, 121 hours
    expect(end - now).toBe(5 * 24 * H + H);
    expect(Math.ceil((end - now) / (24 * H))).toBe(6); // the old maths
    expect(wallDaysUntil(now, end, CAIRO)).toBe(5);
  });
  it('anything left counts as a day, nothing left is zero or less', () => {
    const now = wallToUtc(2026, 5, 1, 10, 0, 0, 0, CAIRO);
    expect(wallDaysUntil(now, now + 3 * H, CAIRO)).toBe(1);
    expect(wallDaysUntil(now, now, CAIRO)).toBe(0);
    expect(wallDaysUntil(now, now - 5 * H, CAIRO)).toBeLessThanOrEqual(0);
    expect(Number.isNaN(wallDaysUntil(now, Number.NaN, CAIRO))).toBe(true);
  });
});
