import { describe, expect, it } from 'vitest';
import { monthlyPeriod } from './period.js';

const utc = (y: number, m: number, d: number, h = 0) => Date.UTC(y, m - 1, d, h);
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);

describe('monthlyPeriod', () => {
  it('returns the first window right at the start', () => {
    const p = monthlyPeriod(utc(2026, 3, 10), utc(2026, 3, 10));
    expect([iso(p.start), iso(p.end)]).toEqual(['2026-03-10', '2026-04-10']);
  });

  it('renews on each monthly anniversary (end is exclusive)', () => {
    const start = utc(2026, 3, 10);
    expect(iso(monthlyPeriod(start, utc(2026, 4, 9, 23)).start)).toBe('2026-03-10');
    const p = monthlyPeriod(start, utc(2026, 4, 10));
    expect([iso(p.start), iso(p.end)]).toEqual(['2026-04-10', '2026-05-10']);
  });

  it('clamps month-end starts: Jan 31 -> Feb 28 -> Mar 31', () => {
    const start = utc(2026, 1, 31);
    let p = monthlyPeriod(start, utc(2026, 2, 15));
    expect([iso(p.start), iso(p.end)]).toEqual(['2026-01-31', '2026-02-28']);
    p = monthlyPeriod(start, utc(2026, 2, 28));
    expect([iso(p.start), iso(p.end)]).toEqual(['2026-02-28', '2026-03-31']);
    p = monthlyPeriod(start, utc(2026, 3, 30));
    expect([iso(p.start), iso(p.end)]).toEqual(['2026-02-28', '2026-03-31']);
    p = monthlyPeriod(start, utc(2026, 3, 31));
    expect([iso(p.start), iso(p.end)]).toEqual(['2026-03-31', '2026-04-30']);
  });

  it('handles leap years (Jan 31 2028 -> Feb 29)', () => {
    const p = monthlyPeriod(utc(2028, 1, 31), utc(2028, 2, 10));
    expect([iso(p.start), iso(p.end)]).toEqual(['2028-01-31', '2028-02-29']);
  });

  it('crosses year boundaries and long spans', () => {
    const start = utc(2026, 11, 30);
    const p = monthlyPeriod(start, utc(2027, 1, 5));
    expect([iso(p.start), iso(p.end)]).toEqual(['2026-12-30', '2027-01-30']);
    const q = monthlyPeriod(start, utc(2028, 6, 1));
    expect([iso(q.start), iso(q.end)]).toEqual(['2028-05-30', '2028-06-30']);
  });

  it('returns the first window when now is before start', () => {
    const p = monthlyPeriod(utc(2026, 3, 10), utc(2026, 1, 1));
    expect(iso(p.start)).toBe('2026-03-10');
  });
});
