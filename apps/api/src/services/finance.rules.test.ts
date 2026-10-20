import { describe, expect, it } from 'vitest';
import { expenseCountsIn, lastMonths, rateFor } from './finance.js';

const once = (startsOn: string) => ({ kind: 'once' as const, startsOn, endsOn: null });
const monthly = (startsOn: string, endsOn: string | null = null) => ({ kind: 'monthly' as const, startsOn, endsOn });
const yearly = (startsOn: string, endsOn: string | null = null) => ({ kind: 'yearly' as const, startsOn, endsOn });
const months = (e: Parameters<typeof expenseCountsIn>[0], list: string[]) => list.filter((m) => expenseCountsIn(e, m));

describe('which months an expense counts in', () => {
  const year = ['2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12'];

  it('once: only the month it starts in', () => {
    expect(months(once('2026-05-31'), year)).toEqual(['2026-05']);
  });

  it('monthly without an end: every month from the start month on, never before', () => {
    expect(months(monthly('2026-09-15'), year)).toEqual(['2026-09', '2026-10', '2026-11', '2026-12']);
  });

  it('monthly with an end: both the first and the last month count in full', () => {
    expect(months(monthly('2026-03-31', '2026-06-01'), year)).toEqual(['2026-03', '2026-04', '2026-05', '2026-06']);
    expect(months(monthly('2026-03-10', '2026-03-20'), year)).toEqual(['2026-03']);
  });

  it('yearly: once a year in the month it starts (not spread over twelve months), from the first year on', () => {
    expect(months(yearly('2025-09-10'), ['2025-08', '2025-09', '2025-10', '2026-09', '2027-09', '2027-10'])).toEqual(['2025-09', '2026-09', '2027-09']);
    expect(months(yearly('2025-09-10'), ['2024-09'])).toEqual([]);
  });

  it('yearly with an end: stops after the end month (the end month itself still counts)', () => {
    expect(months(yearly('2024-03-05', '2026-03-05'), ['2024-03', '2025-03', '2026-03', '2027-03'])).toEqual(['2024-03', '2025-03', '2026-03']);
    expect(months(yearly('2024-03-05', '2026-02-28'), ['2025-03', '2026-03'])).toEqual(['2025-03']);
  });
});

describe('the exchange rate of a month', () => {
  const rates = [
    { month: '2026-10', egpPerUsd: 5200 },
    { month: '2026-06', egpPerUsd: 4800 },
    { month: '2026-08', egpPerUsd: 5000 },
  ];
  it('is the month own rate, else the latest earlier one, else none', () => {
    expect(rateFor('2026-08', rates)).toEqual({ month: '2026-08', egpPerUsd: 5000 });
    expect(rateFor('2026-09', rates)).toEqual({ month: '2026-08', egpPerUsd: 5000 });
    expect(rateFor('2027-02', rates)).toEqual({ month: '2026-10', egpPerUsd: 5200 });
    expect(rateFor('2026-07', rates)).toEqual({ month: '2026-06', egpPerUsd: 4800 });
    expect(rateFor('2026-05', rates)).toBeNull();
    expect(rateFor('2026-05', [])).toBeNull();
  });
});

describe('the months of the window', () => {
  it('ends with the current month, oldest first, across a year change', () => {
    expect(lastMonths(Date.UTC(2026, 1, 28, 12, 0), 4)).toEqual(['2025-11', '2025-12', '2026-01', '2026-02']);
    expect(lastMonths(Date.UTC(2026, 9, 1, 12, 0), 1)).toEqual(['2026-10']);
  });
  it("follows Egypt's calendar, not UTC", () => {
    // 23:59 UTC on 28 Feb is already 1 March in Cairo
    expect(lastMonths(Date.UTC(2026, 1, 28, 23, 59), 4)).toEqual(['2025-12', '2026-01', '2026-02', '2026-03']);
    // 30 Sep 21:30 UTC is 00:30 on 1 Oct in Cairo (summer time, UTC+3)
    expect(lastMonths(Date.UTC(2026, 8, 30, 21, 30), 2)).toEqual(['2026-09', '2026-10']);
    // 31 Oct 21:30 UTC is 23:30 on 31 Oct in Cairo (winter time, UTC+2): still October
    expect(lastMonths(Date.UTC(2026, 9, 31, 21, 30), 2)).toEqual(['2026-09', '2026-10']);
  });
});
