import { describe, expect, it } from 'vitest';
import { monthBounds, monthKey, monthOf, monthSummary, previousMonth, shouldAutoShowSummary } from './monthSummary';

const SEP = { year: 2026, month: 8 };
/** Local time on purpose: the summary follows the device's calendar, not UTC. */
const at = (y: number, m: number, d: number, h = 12, min = 0) => new Date(y, m, d, h, min).getTime();

type C = Parameters<typeof monthSummary>[0][number];
const mk = (createdAt: number, extra: Partial<C> = {}): C => ({ specialty: 'ortho', createdAt, exportedAt: null, deletedAt: null, output: { formats: ['pptx'] }, ...extra });

describe('month helpers', () => {
  it('bounds are local: [first of the month 00:00, first of next month 00:00)', () => {
    const { start, end } = monthBounds(SEP);
    expect(start).toBe(new Date(2026, 8, 1, 0, 0, 0, 0).getTime());
    expect(end).toBe(new Date(2026, 9, 1, 0, 0, 0, 0).getTime());
    expect(monthBounds({ year: 2026, month: 11 }).end).toBe(new Date(2027, 0, 1).getTime());
  });

  it('previous month crosses the year, and keys are zero-padded', () => {
    expect(previousMonth(new Date(2026, 0, 15))).toEqual({ year: 2025, month: 11 });
    expect(previousMonth(new Date(2026, 9, 1))).toEqual({ year: 2026, month: 8 });
    expect(monthKey({ year: 2026, month: 2 })).toBe('2026-03');
    expect(monthOf(new Date(2026, 5, 30))).toEqual({ year: 2026, month: 5 });
  });
});

describe('monthSummary', () => {
  it('counts only what falls inside the local month (23:59 on the last day in, 00:00 on the 1st out)', () => {
    const cases = [
      mk(at(2026, 8, 1, 0, 0)), // first moment of September: in
      mk(at(2026, 8, 30, 23, 59)), // last minute: in
      mk(at(2026, 9, 1, 0, 0)), // October: out
      mk(at(2026, 7, 31, 23, 59)), // August: out
    ];
    const s = monthSummary(cases, [], SEP);
    expect(s.created).toBe(2);
    expect(monthSummary(cases, [], { year: 2026, month: 9 }).created).toBe(1);
  });

  it('exported, top specialty, formats, photos and the busiest weekday', () => {
    // 2026-09-07 is a Monday, 09-08 Tuesday, 09-14 Monday.
    const cases = [
      mk(at(2026, 8, 7), { specialty: 'endo', exportedAt: at(2026, 8, 8), output: { formats: ['pdf', 'pptx'] } }),
      mk(at(2026, 8, 14), { specialty: 'endo', exportedAt: at(2026, 8, 15), output: { formats: ['html'] } }),
      mk(at(2026, 8, 8), { specialty: 'ortho' }),
      mk(at(2026, 8, 9), { specialty: 'ortho', deletedAt: at(2026, 8, 10) }), // in the trash: ignored
    ];
    const photos = [{ createdAt: at(2026, 8, 7) }, { createdAt: at(2026, 8, 7) }, { createdAt: at(2026, 7, 31) }];
    const s = monthSummary(cases, photos, SEP);
    expect(s).toMatchObject({ created: 3, exported: 2, photos: 2, topSpecialty: 'endo', busiestWeekday: 1, empty: false });
    expect(s.formats).toEqual(['pptx', 'pdf', 'html']);
  });

  it('ties go to the earlier weekday and the alphabetically first specialty', () => {
    const s = monthSummary([mk(at(2026, 8, 9), { specialty: 'ortho' }), mk(at(2026, 8, 7), { specialty: 'endo' })], [], SEP);
    expect(s.topSpecialty).toBe('endo');
    expect(s.busiestWeekday).toBe(1); // Monday (1) before Wednesday (3)
  });

  it('streak counts consecutive months with an export, ending at the chosen month', () => {
    const ex = (y: number, m: number) => mk(at(y, m, 3), { exportedAt: at(y, m, 4) });
    const cases = [ex(2026, 8), ex(2026, 7), ex(2026, 6), ex(2026, 4)]; // Sep, Aug, Jul, then a gap in Jun, May
    expect(monthSummary(cases, [], SEP).streak).toBe(3);
    expect(monthSummary(cases, [], { year: 2026, month: 5 }).streak).toBe(0);
    expect(monthSummary(cases, [], { year: 2026, month: 4 }).streak).toBe(1);
    // across a year boundary
    const winter = [ex(2025, 11), ex(2026, 0)];
    expect(monthSummary(winter, [], { year: 2026, month: 0 }).streak).toBe(2);
  });

  it('a month with nothing is empty and has no top specialty or weekday', () => {
    const s = monthSummary([mk(at(2026, 6, 3))], [], SEP);
    expect(s).toMatchObject({ created: 0, exported: 0, photos: 0, topSpecialty: null, busiestWeekday: null, formats: [], streak: 0, empty: true });
  });
});

describe('shouldAutoShowSummary', () => {
  const s = monthSummary([mk(at(2026, 8, 7))], [], SEP);
  it('shows once per month, only when the owner switch is on and there is something to show', () => {
    expect(shouldAutoShowSummary(s, { enabled: true, dismissed: [] })).toBe(true);
    expect(shouldAutoShowSummary(s, { enabled: true, dismissed: ['2026-09'] })).toBe(false);
    expect(shouldAutoShowSummary(s, { enabled: false, dismissed: [] })).toBe(false);
    expect(shouldAutoShowSummary(monthSummary([], [], SEP), { enabled: true, dismissed: [] })).toBe(false);
  });
});
