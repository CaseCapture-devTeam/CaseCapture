import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getSpecialty } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import type { CaseRecord } from '@/domain/types';
import { closeUserDb, db, deleteUserDb, kvGet, kvSet, openUserDb } from '@/storage/db';
import { isDeviceOnlyKey, readLibraryData } from '@/storage/backup';
import { addWeek, previousWeekKey, recordExportWeek, seedExportWeeks, weekDay, weekKey, weekStreak, WEEKS_KEY, WEEKS_SEEDED_KEY } from './weekStreak';

vi.mock('@/features/sync/caseEvents', () => ({ trackCaseCreated: vi.fn(), trackCaseDeleted: vi.fn(), trackFeature: vi.fn(), trackStatusChanged: vi.fn() }));

/** A local date and time (the streak lives in the device's own time). */
const at = (y: number, m: number, d: number, h = 12) => new Date(y, m - 1, d, h).getTime();

// 2026-10-03 is a Saturday: the week of Sat 3 Oct runs to Fri 9 Oct.
describe('weekDay', () => {
  it('counts the days of the week from Saturday: Saturday 0 ... Friday 6', () => {
    const days = [3, 4, 5, 6, 7, 8, 9].map((d) => weekDay(at(2026, 10, d)));
    expect(days).toEqual([0, 1, 2, 3, 4, 5, 6]);
  });

  it('the very start and the very end of a day belong to that day (local time)', () => {
    expect(weekDay(at(2026, 10, 3, 0))).toBe(0); // Saturday 00:00
    expect(weekDay(new Date(2026, 9, 3, 23, 59, 59).getTime())).toBe(0); // Saturday 23:59:59
    expect(weekDay(new Date(2026, 9, 9, 23, 59, 59).getTime())).toBe(6); // Friday night
    expect(weekDay(at(2026, 10, 10, 0))).toBe(0); // the next Saturday starts again at 0
  });

  it('agrees with weekKey: the week key is the date `weekDay` days back', () => {
    for (let d = 3; d <= 9; d++) expect(weekKey(at(2026, 10, d))).toBe('2026-10-03');
  });

  it('is not thrown off by a daylight-saving change (it counts calendar days, not 24-hour blocks)', () => {
    // Sunday 29 March and Sunday 25 October 2026 (clock changes in many zones), and the Monday after each.
    expect([at(2026, 3, 29), at(2026, 3, 30), at(2026, 10, 25), at(2026, 10, 26)].map(weekDay)).toEqual([1, 2, 1, 2]);
    expect([at(2026, 3, 29, 0), at(2026, 3, 29, 23), at(2026, 10, 25, 0), at(2026, 10, 25, 23)].map(weekDay)).toEqual([1, 1, 1, 1]);
  });
});

describe('weekKey', () => {
  it('starts the week on Saturday, in local time', () => {
    expect(new Date(2026, 9, 3).getDay()).toBe(6);
    expect(weekKey(at(2026, 10, 3, 0))).toBe('2026-10-03'); // Saturday morning starts the new week
    expect(weekKey(at(2026, 10, 3, 23))).toBe('2026-10-03');
    expect(weekKey(at(2026, 10, 4))).toBe('2026-10-03'); // Sunday
    expect(weekKey(at(2026, 10, 9, 23))).toBe('2026-10-03'); // Friday evening is still the same week
    expect(weekKey(at(2026, 10, 10, 0))).toBe('2026-10-10'); // next Saturday
    expect(weekKey(at(2026, 10, 2))).toBe('2026-09-26'); // Friday before: the previous Saturday
  });

  it('crosses month and year ends', () => {
    expect(weekKey(at(2026, 1, 1))).toBe('2025-12-27'); // Thursday 1 Jan: the week began Sat 27 Dec
    expect(weekKey(at(2026, 3, 1))).toBe('2026-02-28');
    expect(previousWeekKey('2026-01-03')).toBe('2025-12-27');
    expect(previousWeekKey('2026-03-07')).toBe('2026-02-28');
  });
});

describe('weekStreak', () => {
  const now = at(2026, 10, 7); // Wednesday of the week of Sat 3 Oct
  const wk = (...keys: string[]) => keys;

  it('counts consecutive weeks ending with this week', () => {
    expect(weekStreak(wk('2026-09-19', '2026-09-26', '2026-10-03'), now)).toEqual({ weeks: 3, doneThisWeek: true });
    expect(weekStreak(wk('2026-10-03'), now)).toEqual({ weeks: 1, doneThisWeek: true });
  });

  it('a gap ends the streak at the gap', () => {
    expect(weekStreak(wk('2026-09-12', '2026-09-26', '2026-10-03'), now)).toEqual({ weeks: 2, doneThisWeek: true });
  });

  it('this week not done yet does not break last week\'s streak, and the screen can say so', () => {
    expect(weekStreak(wk('2026-09-19', '2026-09-26'), now)).toEqual({ weeks: 2, doneThisWeek: false });
  });

  it('two missed weeks in a row end it', () => {
    expect(weekStreak(wk('2026-09-12', '2026-09-19'), now)).toEqual({ weeks: 0, doneThisWeek: false });
    expect(weekStreak([], now)).toEqual({ weeks: 0, doneThisWeek: false });
  });

  it('works across a year boundary', () => {
    const jan = at(2026, 1, 8); // week of Sat 3 Jan 2026
    expect(weekStreak(wk('2025-12-20', '2025-12-27', '2026-01-03'), jan)).toEqual({ weeks: 3, doneThisWeek: true });
    expect(weekStreak(wk('2025-12-13', '2025-12-20', '2025-12-27'), jan)).toEqual({ weeks: 3, doneThisWeek: false });
  });

  it('is not thrown off by a daylight-saving change', () => {
    // Weeks are calendar dates, so a 23- or 25-hour week is still one week. Walk 10 weeks over the European and US changes.
    let key = weekKey(at(2026, 11, 10));
    const keys: string[] = [];
    for (let i = 0; i < 10; i++) {
      keys.push(key);
      key = previousWeekKey(key);
    }
    expect(weekStreak(keys, at(2026, 11, 10))).toEqual({ weeks: 10, doneThisWeek: true });
  });

  it('ignores duplicates and order', () => {
    expect(weekStreak(wk('2026-10-03', '2026-09-26', '2026-10-03'), now).weeks).toBe(2);
  });
});

describe('addWeek', () => {
  it('keeps the list sorted, without repeats, and no more than two years', () => {
    const now = at(2026, 10, 7);
    expect(addWeek(['2026-09-26'], '2026-10-03', now)).toEqual(['2026-09-26', '2026-10-03']);
    expect(addWeek(['2026-10-03'], '2026-09-26', now)).toEqual(['2026-09-26', '2026-10-03']);
    expect(addWeek(['2026-10-03'], '2026-10-03', now)).toEqual(['2026-10-03']);
    const old = addWeek(['2020-01-04', '2024-01-06', '2024-09-28', '2024-10-12'], '2026-10-03', now);
    expect(old).toEqual(['2024-10-12', '2026-10-03']);
  });
});

describe('what is kept on the device', () => {
  let userId: string;
  let n = 0;
  beforeEach(async () => {
    userId = `week-streak-${++n}`;
    await openUserDb(userId);
  });
  afterEach(async () => {
    closeUserDb();
    await deleteUserDb(userId);
  });

  const exportedCase = (id: string, exportedAt: number | undefined): CaseRecord => ({ ...blankCase(getSpecialty('endo')), id, charge: null, exportedAt }) as CaseRecord;

  it('recordExportWeek marks this week once, however many exports', async () => {
    const now = at(2026, 10, 7);
    await recordExportWeek(now);
    await recordExportWeek(now + 1000);
    expect(await kvGet<string[]>(WEEKS_KEY, [])).toEqual(['2026-10-03']);
    await recordExportWeek(at(2026, 10, 12));
    expect(await kvGet<string[]>(WEEKS_KEY, [])).toEqual(['2026-10-03', '2026-10-10']);
  });

  it('seeding fills the weeks from the cases already exported, adds only, and runs again only when the number of exported cases changes', async () => {
    const now = at(2026, 10, 7);
    await db.cases.bulkPut([exportedCase('a', at(2026, 9, 21)), exportedCase('b', at(2026, 9, 29)), exportedCase('c', undefined)]);
    expect(await seedExportWeeks(now)).toBe(true);
    expect(await kvGet<string[]>(WEEKS_KEY, [])).toEqual(['2026-09-19', '2026-09-26']);
    expect(await kvGet<number | null>(WEEKS_SEEDED_KEY, null)).toBe(2);
    // Nothing changed: nothing to do.
    expect(await seedExportWeeks(now)).toBe(false);
    // A week that only the list knows about is never taken away.
    await kvSet(WEEKS_KEY, ['2026-09-12', '2026-09-19', '2026-09-26']);
    await db.cases.put(exportedCase('d', at(2026, 10, 5)));
    expect(await seedExportWeeks(now)).toBe(true);
    expect(await kvGet<string[]>(WEEKS_KEY, [])).toEqual(['2026-09-12', '2026-09-19', '2026-09-26', '2026-10-03']);
    expect(weekStreak(await kvGet<string[]>(WEEKS_KEY, []), now)).toEqual({ weeks: 4, doneThisWeek: true });
  });

  it('seeds nothing for a device without exported cases', async () => {
    expect(await seedExportWeeks(at(2026, 10, 7))).toBe(true);
    expect(await kvGet<string[]>(WEEKS_KEY, [])).toEqual([]);
  });

  it('the streak travels in a backup and the Drive library; the hero notes stay on the device', async () => {
    expect(isDeviceOnlyKey(WEEKS_KEY)).toBe(false);
    expect(isDeviceOnlyKey(WEEKS_SEEDED_KEY)).toBe(true);
    expect(isDeviceOnlyKey('hero.creditsHigh')).toBe(true);
    await kvSet(WEEKS_KEY, ['2026-10-03']);
    await kvSet(WEEKS_SEEDED_KEY, 4);
    await kvSet('hero.creditsHigh', 20);
    const keys = (await readLibraryData()).kv.map((r) => r.key);
    expect(keys).toContain(WEEKS_KEY);
    expect(keys).not.toContain(WEEKS_SEEDED_KEY);
    expect(keys).not.toContain('hero.creditsHigh');
  });
});
