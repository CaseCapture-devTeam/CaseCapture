import { describe, expect, it } from 'vitest';
import type { PatientAnswer } from '@casecapture/shared';
import { buildAnswerViews, isLowView, type AnswerEntry } from './answers';
import { alertsOf, historyOf, monthStart, ratingsOf, summarize } from './ratings';
import { visitNumberOfRef, visitRefOf } from './visitRef';

const NOW = new Date(2026, 9, 20, 12, 0, 0).getTime(); // 20 October 2026
const DAY = 86_400_000;
const c = (name: string) => ({ id: 'c1', specialty: 'ortho', patient: { name, age: '', dob: '', gender: '', cc: '', fileNo: '' } });
const e = (id: string, at: number, answer: Omit<PatientAnswer, 'at'>, over: { page?: string; name?: string; handledAt?: number | null } = {}): AnswerEntry => ({
  row: { id, pageId: over.page ?? 'pg1', createdAt: at, handledAt: over.handledAt ?? null },
  answer: { ...answer, at },
  c: c(over.name ?? 'Basmallah Samy'),
});
const rate = (id: string, ago: number, stars: number, visit: number | null, extra: Partial<Omit<PatientAnswer, 'at'>> = {}, over: Parameters<typeof e>[3] = {}) =>
  e(id, NOW - ago * DAY, { kind: 'rating', value: String(stars), ...(visit !== null ? { ref: `v${visit}` } : {}), ...extra }, over);

describe('which visit a rating is about', () => {
  it('names the visit by the number baked into the page, and falls back to the time of the last tick on an older page', () => {
    expect(visitRefOf({ visitNo: 3, lastVisitAt: 1_700_000_000_000 })).toBe('v3');
    expect(visitRefOf({ visitNo: null, lastVisitAt: 1_700_000_000_000 })).toBe('1700000000000');
    expect(visitRefOf({ lastVisitAt: null })).toBeNull();
    expect(visitNumberOfRef('v3')).toBe(3);
    expect(visitNumberOfRef('1700000000000')).toBeNull();
    expect(visitNumberOfRef(undefined)).toBeNull();
  });
});

describe('ratings, from the opened answers', () => {
  it('lists only ratings with 1 to 5 stars, newest first, with the visit number, the note and whether the patient was sent to Google', () => {
    const views = buildAnswerViews([
      rate('r1', 20, 5, 1),
      rate('r2', 10, 2, 2, { note: 'I waited a long time' }),
      e('x', NOW - 5 * DAY, { kind: 'confirm', value: 'yes', ref: '2026-11-17' }),
      e('rv', NOW - 9 * DAY, { kind: 'review', value: 'sent', ref: 'v2' }),
    ]);
    const r = ratingsOf(views);
    expect(r.map((x) => [x.id, x.stars, x.visit])).toEqual([['r2', 2, 2], ['r1', 5, 1]]);
    expect(r[0]).toMatchObject({ note: 'I waited a long time', patient: 'Basmallah S.', sentToReview: true });
  });

  it('keeps one rating per visit (a later note replaces the plain stars of the same visit) but every visit separately', () => {
    const views = buildAnswerViews([rate('a', 12, 2, 3), rate('b', 11, 2, 3, { note: 'long wait' }), rate('c', 30, 4, 2)]);
    expect(ratingsOf(views).map((x) => [x.id, x.visit])).toEqual([['b', 3], ['c', 2]]);
  });

  it('follows one patient visit by visit, oldest visit first, an older rating (no visit number) before them', () => {
    const views = buildAnswerViews([rate('r3', 3, 2, 3), rate('r1', 30, 5, 1), rate('r2', 15, 4, 2), rate('old', 60, 3, null), rate('other', 5, 1, 1, {}, { page: 'pg2' })]);
    expect(historyOf(ratingsOf(views), 'pg1').map((x) => [x.visit, x.stars])).toEqual([[1, 5], [2, 4], [3, 2], [null, 3]].sort((a, b) => (a[0] ?? 99) - (b[0] ?? 99)));
  });
});

describe('the summary for Home', () => {
  it('is empty when there is no rating: no average, no trend, no notes', () => {
    expect(summarize([], NOW)).toEqual({ count: 0, average: null, thisMonth: { count: 0, average: null }, lastMonth: { count: 0, average: null }, trend: null, notes: [] });
  });

  it('averages the last 90 days to one decimal and ignores older ratings', () => {
    const r = ratingsOf(buildAnswerViews([rate('a', 1, 5, 1), rate('b', 2, 4, 2, {}, { page: 'pg2' }), rate('c', 3, 4, 1, {}, { page: 'pg3' }), rate('old', 100, 1, 1, {}, { page: 'pg4' })]));
    const s = summarize(r, NOW);
    expect(s.count).toBe(3);
    expect(s.average).toBe(4.3);
  });

  it('compares this month with last month: up, down, same, and nothing to compare', () => {
    const at = (monthsBack: number, day = 10) => (NOW - new Date(NOW).getTime()) + new Date(2026, 9 - monthsBack, day, 12).getTime();
    const mk = (id: string, ms: number, stars: number, page: string) => e(id, ms, { kind: 'rating', value: String(stars), ref: 'v1' }, { page });
    const up = summarize(ratingsOf(buildAnswerViews([mk('a', at(0), 5, 'p1'), mk('b', at(1), 3, 'p2')])), NOW);
    expect(up).toMatchObject({ trend: 'up', thisMonth: { count: 1, average: 5 }, lastMonth: { count: 1, average: 3 } });
    const down = summarize(ratingsOf(buildAnswerViews([mk('a', at(0), 2, 'p1'), mk('b', at(1), 4, 'p2')])), NOW);
    expect(down.trend).toBe('down');
    const same = summarize(ratingsOf(buildAnswerViews([mk('a', at(0), 4, 'p1'), mk('b', at(1), 4, 'p2')])), NOW);
    expect(same.trend).toBe('same');
    expect(summarize(ratingsOf(buildAnswerViews([mk('a', at(0), 4, 'p1')])), NOW).trend).toBeNull();
  });

  it('shows the three newest private notes', () => {
    const views = buildAnswerViews([
      rate('a', 1, 2, 1, { note: 'n1' }, { page: 'p1' }),
      rate('b', 2, 3, 1, { note: 'n2' }, { page: 'p2' }),
      rate('c', 3, 1, 1, { note: 'n3' }, { page: 'p3' }),
      rate('d', 4, 2, 1, { note: 'n4' }, { page: 'p4' }),
      rate('e', 5, 5, 1, {}, { page: 'p5' }),
    ]);
    expect(summarize(ratingsOf(views), NOW).notes.map((n) => n.note)).toEqual(['n1', 'n2', 'n3']);
  });

  it('starts a month at the first of the month on the device\'s own calendar', () => {
    expect(monthStart(NOW)).toBe(new Date(2026, 9, 1).getTime());
    expect(monthStart(NOW, 1)).toBe(new Date(2026, 8, 1).getTime());
    expect(monthStart(new Date(2026, 0, 15).getTime(), 1)).toBe(new Date(2025, 11, 1).getTime());
  });
});

describe('the early warning', () => {
  it('flags a rating of 1 to 3 stars and some pain, never 4 or 5 stars, a plain confirm or a fine check-in', () => {
    expect([1, 2, 3, 4, 5].map((n) => isLowView('rating', String(n)))).toEqual([true, true, true, false, false]);
    expect(isLowView('feel', 'pain')).toBe(true);
    expect(isLowView('feel', 'fine')).toBe(false);
    expect(isLowView('confirm', 'yes')).toBe(false);
  });

  it('lists the warnings nobody handled yet, "please call me" first, then the newest', () => {
    const views = buildAnswerViews([
      rate('low', 5, 2, 3, {}, { page: 'p1', name: 'Basmallah Samy' }),
      rate('fine', 4, 5, 2, {}, { page: 'p2' }),
      e('pain', NOW - 3 * DAY, { kind: 'feel', value: 'pain', ref: 'd1' }, { page: 'p3', name: 'Omar Khaled' }),
      e('call', NOW - 9 * DAY, { kind: 'feel', value: 'call', ref: 'd1' }, { page: 'p4', name: 'Nour Ahmed' }),
      rate('done', 2, 1, 1, {}, { page: 'p5', handledAt: NOW }),
    ]);
    expect(alertsOf(views).map((v) => v.id)).toEqual(['call', 'pain', 'low']);
    const low = views.find((v) => v.id === 'low')!;
    expect(low).toMatchObject({ low: true, visit: 3, rating: 2, patient: 'Basmallah S.' });
  });
});
