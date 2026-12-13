import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createTestContext } from '../test/helpers.js';
import { localDaySql, localMonthSql, reportDay, reportMonth, reportMonthStart, reportMonthStartOf } from './localTime.js';

const H = 3_600_000;

describe('the owner day and month (Cairo, summer time included)', () => {
  it('a payment at 00:30 on 1 November in Cairo belongs to November, one at 23:30 on 31 October to October', () => {
    // 29 Oct 2026 the clocks went back: 1 Nov is UTC+2, 31 Oct 23:30 is 21:30 UTC.
    expect(reportMonth(Date.UTC(2026, 9, 31, 22, 30))).toBe('2026-11'); // 00:30 on 1 Nov
    expect(reportMonth(Date.UTC(2026, 9, 31, 21, 30))).toBe('2026-10'); // 23:30 on 31 Oct
    expect(reportDay(Date.UTC(2026, 9, 19, 21, 35))).toBe('2026-10-20'); // 00:35 on 20 Oct (UTC+3)
  });
  it('month starts follow the clock change', () => {
    expect(new Date(reportMonthStart(Date.UTC(2026, 9, 20))).toISOString()).toBe('2026-09-30T21:00:00.000Z'); // 1 Oct 00:00 at UTC+3
    expect(new Date(reportMonthStart(Date.UTC(2026, 9, 20), 1)).toISOString()).toBe('2026-10-31T22:00:00.000Z'); // 1 Nov 00:00 at UTC+2
    expect(new Date(reportMonthStartOf('2027-01')).toISOString()).toBe('2026-12-31T22:00:00.000Z');
  });
});

describe('grouping inside the database gives the same answer as JavaScript', () => {
  it('days and months, across both clock changes of 2026', async () => {
    const ctx = await createTestContext();
    try {
      const now = Date.UTC(2026, 10, 15);
      const samples: number[] = [];
      for (let t = Date.UTC(2026, 0, 1); t < Date.UTC(2027, 0, 1); t += 7 * H + 11 * 60_000) samples.push(t);
      samples.push(Date.UTC(2026, 3, 23, 21, 59, 59), Date.UTC(2026, 3, 23, 22, 0, 0), Date.UTC(2026, 9, 29, 20, 59, 59), Date.UTC(2026, 9, 29, 21, 0, 0));
      for (const t of samples) {
        const rows = (await ctx.db.all(sql`select ${localDaySql(sql`${t}`, now)} as d, ${localMonthSql(sql`${t}`, now)} as m`)) as unknown as { d: string; m: string }[];
        expect(rows[0]!.d, new Date(t).toISOString()).toBe(reportDay(t));
        expect(rows[0]!.m, new Date(t).toISOString()).toBe(reportMonth(t));
      }
    } finally {
      await ctx.close();
    }
  });
});
