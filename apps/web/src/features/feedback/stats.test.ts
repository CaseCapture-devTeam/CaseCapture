import { describe, expect, it } from 'vitest';
import type { AnswerView } from '@/features/patientPage/retention/answers';
import { ratingsOf } from '@/features/patientPage/retention/ratings';
import { askedVisits, buildFeedbackStats, monthKey, monthSeries, overallRating, responseRate, sameRating, warningStats, worstVisit, type FeedbackCase } from './stats';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const CAIRO = 'Africa/Cairo';
/** A fixed "now": 15 Nov 2026, noon in Cairo. */
const NOW = Date.UTC(2026, 10, 15, 10, 0, 0);

let n = 0;
function view(over: Partial<AnswerView> & { stars?: number }): AnswerView {
  n++;
  const stars = over.stars;
  const base: AnswerView = {
    id: `row-${n}`,
    ids: [`row-${n}`],
    pageId: 'page-a',
    caseId: 'case-a',
    patient: 'Nour A.',
    firstName: 'Nour',
    specialtyId: 'ortho',
    caseType: '',
    kind: 'rating',
    value: String(stars ?? 5),
    ref: 'v1',
    group: 'rating',
    createdAt: NOW - DAY,
    handled: false,
    handledAt: null,
    low: (stars ?? 5) <= 3,
    visit: 1,
    sentToReview: false,
    ...(stars !== undefined ? { rating: stars } : { rating: 5 }),
  };
  const { stars: _s, ...rest } = over;
  void _s;
  return { ...base, ...rest };
}

describe('the numbers of the feedback page', () => {
  it('counts every rating, averages them to one decimal and ignores answers that are not ratings or not real moments', () => {
    const rows = [view({ stars: 5 }), view({ stars: 4, pageId: 'page-b' }), view({ stars: 4, pageId: 'page-c' }), view({ kind: 'confirm', value: 'yes', group: 'visit', rating: undefined }), view({ stars: 1, createdAt: 5 })];
    const s = buildFeedbackStats(rows, [], NOW, 6, CAIRO);
    expect(s.count).toBe(3);
    expect(s.average).toBe(4.3);
    expect(s.recent).toEqual({ count: 3, average: 4.3 });
  });

  it('draws the months in the dentist time zone: a rating just after midnight in Cairo belongs to the new month', () => {
    // 30 Sep 22:30 UTC is 1 Oct 01:30 in Cairo (summer time, UTC+3 until the end of October).
    const justAfterMidnight = Date.UTC(2026, 8, 30, 22, 30);
    const ratings = ratingsOf([view({ stars: 2, createdAt: justAfterMidnight }), view({ stars: 4, createdAt: Date.UTC(2026, 8, 20) }), view({ stars: 5, createdAt: Date.UTC(2026, 9, 12) })]);
    const months = monthSeries(ratings, NOW, 3, CAIRO);
    expect(months.map((m) => m.key)).toEqual(['2026-09-01', '2026-10-01', '2026-11-01']);
    expect(months.map((m) => [m.count, m.average])).toEqual([
      [1, 4],
      [2, 3.5],
      [0, null],
    ]);
    // in UTC the same rating would have counted in September
    expect(monthSeries(ratings, NOW, 3, 'UTC')[0]!.count).toBe(2);
    expect(monthKey(justAfterMidnight, CAIRO)).toBe('2026-10-01');
    expect(monthKey(justAfterMidnight, 'UTC')).toBe('2026-09-01');
  });

  it('breaks the ratings down by specialty, by case type (with its specialty) and by visit, 6 or later together, most ratings first', () => {
    const rows = [
      view({ stars: 5, visit: 1, specialtyId: 'ortho', caseType: 'Class II', pageId: 'p1' }),
      view({ stars: 3, visit: 2, specialtyId: 'ortho', caseType: 'Class II', pageId: 'p1' }),
      view({ stars: 4, visit: 1, specialtyId: 'endo', caseType: '', pageId: 'p2' }),
      view({ stars: 2, visit: 7, specialtyId: 'endo', caseType: 'Molar', pageId: 'p2' }),
      view({ stars: 4, visit: 6, specialtyId: 'endo', caseType: 'Molar', pageId: 'p3' }),
      view({ stars: 5, visit: null, specialtyId: 'perio', pageId: 'p4' }),
    ];
    const s = buildFeedbackStats(rows, [], NOW, 6, CAIRO);
    expect(s.bySpecialty.map((g) => [g.key, g.count, g.average])).toEqual([
      ['endo', 3, 3.3],
      ['ortho', 2, 4],
      ['perio', 1, 5],
    ]);
    expect(s.byCaseType.map((g) => [g.key, g.count, g.average])).toEqual([
      ['ortho|Class II', 2, 4],
      ['endo|Molar', 2, 3],
    ]);
    expect(s.byVisit.map((g) => [g.key, g.count, g.average])).toEqual([
      ['1', 2, 4.5],
      ['2', 1, 3],
      ['6', 2, 3],
    ]);
  });

  it('names the worst visit only when it has 3 ratings and is clearly (0.3 stars) below the best one', () => {
    const g = (key: string, count: number, average: number) => ({ key, count, average });
    expect(worstVisit([g('1', 5, 4.8), g('2', 4, 3.9), g('3', 6, 4.5)])).toEqual(g('2', 4, 3.9));
    expect(worstVisit([g('1', 5, 4.8), g('2', 2, 1.5)])).toBeNull();
    expect(worstVisit([g('1', 5, 4.8), g('2', 4, 4.6)])).toBeNull();
    expect(worstVisit([g('1', 5, 4.8)])).toBeNull();
  });

  it('counts the early warnings (low rating, pain, call me), how many are open, and how fast the handled ones were handled', () => {
    const rows = [
      view({ stars: 2, createdAt: NOW - 10 * DAY, handled: true, handledAt: NOW - 10 * DAY + 2 * HOUR }),
      view({ stars: 3, createdAt: NOW - 8 * DAY, handled: true, handledAt: NOW - 8 * DAY + 30 * HOUR }),
      view({ stars: 1, createdAt: NOW - 3 * DAY, handled: true, handledAt: NOW - 3 * DAY + 10 * HOUR }),
      view({ stars: 2, createdAt: NOW - 1 * DAY }),
      view({ kind: 'feel', value: 'call', group: 'call', rating: undefined, low: false, createdAt: NOW - 2 * DAY }),
      view({ kind: 'feel', value: 'fine', group: 'other', rating: undefined, low: false }),
      view({ stars: 5 }),
    ];
    const w = warningStats(rows);
    expect(w).toEqual({ total: 5, open: 2, handled: 3, medianHours: 10, withinDay: 2 });
    expect(warningStats([view({ stars: 5 })])).toEqual({ total: 0, open: 0, handled: 0, medianHours: null, withinDay: 0 });
  });
});

describe('the response rate', () => {
  const page = (createdDay: string) => ({ id: 'page-a', createdAt: Date.parse(`${createdDay}T09:00:00Z`) });
  const c = (over: Partial<FeedbackCase>): FeedbackCase => ({ id: 'case-a', specialty: 'ortho', casetype: '', page: page('2026-10-01'), visitDays: [], finished: false, ...over });

  it('asks about every visit since the page was made, plus the latest visit before it', () => {
    expect(askedVisits(c({ visitDays: ['2026-09-10', '2026-09-20', '2026-10-05', '2026-10-20'] }), NOW, 'UTC')).toBe(3);
    expect(askedVisits(c({ visitDays: ['2026-10-01'] }), NOW, 'UTC')).toBe(1);
    expect(askedVisits(c({ visitDays: [] }), NOW, 'UTC')).toBe(0);
    expect(askedVisits(c({ page: null, visitDays: ['2026-10-05'] }), NOW, 'UTC')).toBe(0);
  });

  it('does not ask about the last visit of a finished treatment, and forgets visits older than the answers are kept', () => {
    expect(askedVisits(c({ visitDays: ['2026-10-05', '2026-10-20'], finished: true }), NOW, 'UTC')).toBe(1);
    expect(askedVisits(c({ page: page('2026-01-01'), visitDays: ['2026-01-05', '2026-10-20'] }), NOW, 'UTC')).toBe(1);
  });

  it('answered never exceeds asked, and the rate is answered over asked', () => {
    const cases = [c({ visitDays: ['2026-10-05', '2026-10-20'] }), c({ id: 'case-b', page: { id: 'page-b', createdAt: page('2026-10-01').createdAt }, visitDays: ['2026-10-02'] })];
    const ratings = ratingsOf([view({ stars: 5, pageId: 'page-a', visit: 1 }), view({ stars: 4, pageId: 'page-a', visit: 2, id: 'x2', ids: ['x2'] }), view({ stars: 4, pageId: 'page-a', visit: 3, id: 'x3', ids: ['x3'] })]);
    const r = responseRate(cases, ratings, NOW, 'UTC');
    expect(r).toEqual({ asked: 3, answered: 2, rate: 2 / 3 });
    expect(responseRate([], [], NOW, 'UTC')).toEqual({ asked: 0, answered: 0, rate: null });
  });
});

describe('the rating that may go on the public page', () => {
  const patients = (stars: number[]) => ratingsOf(stars.map((s, i) => view({ stars: s, pageId: `p${i}`, id: `r${i}`, ids: [`r${i}`] })));

  it('is nothing under 5 patients, whatever the stars', () => {
    expect(overallRating(patients([5, 5, 5, 5]))).toBeNull();
    expect(overallRating([])).toBeNull();
  });

  it('counts PATIENTS, not taps: a patient who rated four visits counts once, with their own average', () => {
    const many = ratingsOf([5, 5, 5, 1].map((s, i) => view({ stars: s, pageId: 'p0', visit: i + 1, id: `m${i}`, ids: [`m${i}`] })));
    const others = patients([4, 4, 4, 4]).map((r, i) => ({ ...r, pageId: `q${i}` }));
    const rating = overallRating([...many, ...others]);
    // patient p0 averages 4, the four others 4 each: 4.0 from 5 patients (not 20 taps)
    expect(rating).toEqual({ average: 4, count: 5 });
  });

  it('rounds to one decimal and stays between 1 and 5', () => {
    expect(overallRating(patients([5, 5, 5, 5, 4, 5, 5]))).toEqual({ average: 4.9, count: 7 });
    expect(overallRating(patients([1, 1, 1, 1, 1]))).toEqual({ average: 1, count: 5 });
  });

  it('compares two ratings by their numbers', () => {
    expect(sameRating({ average: 4.8, count: 37 }, { average: 4.8, count: 37 })).toBe(true);
    expect(sameRating({ average: 4.8, count: 37 }, { average: 4.7, count: 37 })).toBe(false);
    expect(sameRating(null, undefined)).toBe(true);
    expect(sameRating(null, { average: 4, count: 5 })).toBe(false);
  });
});
