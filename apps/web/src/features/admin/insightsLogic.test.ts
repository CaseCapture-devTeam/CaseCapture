// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { OPPORTUNITY_IDS } from '@casecapture/shared';
import { OPPORTUNITY_LIST_LINKS, OPPORTUNITY_MESSAGING_ENABLED, busiest, hourRange, messagingLink, minutesAgo, monthLabel, parseRange, piastersToPounds, retentionShare, weekLabel, weekdayNames } from './insightsLogic';
import { isUnusedFeature, scrollShare, shareIsEmpty, splitSeconds } from './insightsLogic';
import {
  SCORE_THRESHOLDS,
  MIN_LEAK_LOST,
  MIN_SAMPLE,
  biggestLeak,
  continueShare,
  journeySteps,
  knownGovernorates,
  lostAt,
  monthMoney,
  moneyStatus,
  oneInVisitors,
  peoplePerLink,
  per100,
  phoneShare,
  plansShare,
  ratio,
  retentionCurve,
  scoreStatus,
  shareLane,
  signupSourceItems,
  topFeaturesByUses,
  topTrackOf,
  week4,
  weekShare,
} from './insightsLogic';
import { emptyInsights, makeInsights } from './insights/fixture';
import { barPercent } from './ui/BarChart';
import { heatLevel, nextCell } from './ui/HeatGrid';

describe('range from the address bar', () => {
  it('accepts 30, 90 and 365 and falls back to 30', () => {
    expect(parseRange('90')).toBe(90);
    expect(parseRange('365')).toBe(365);
    expect(parseRange('7')).toBe(30);
    expect(parseRange(null)).toBe(30);
    expect(parseRange('abc')).toBe(30);
  });
});

describe('"Updated N min ago"', () => {
  const at = '2026-10-02T12:00:00.000Z';
  const t0 = Date.parse(at);
  it('counts whole minutes and never goes negative', () => {
    expect(minutesAgo(at, t0)).toBe(0);
    expect(minutesAgo(at, t0 + 59_000)).toBe(0);
    expect(minutesAgo(at, t0 + 60_000)).toBe(1);
    expect(minutesAgo(at, t0 + 9.5 * 60_000)).toBe(9);
    expect(minutesAgo(at, t0 - 5_000)).toBe(0);
    expect(minutesAgo('not a date', t0)).toBe(0);
  });
});

describe('messaging switch and list links', () => {
  it('"Message these dentists" is on, and points at the segment id', () => {
    expect(OPPORTUNITY_MESSAGING_ENABLED).toBe(true);
    expect(messagingLink('trial_used_up_unpaid')).toBe('/admin/messaging?segment=trial_used_up_unpaid');
    // the two groups that do not open the app are reached on WhatsApp
    expect(messagingLink('quiet_14d')).toBe('/admin/messaging?tab=whatsapp&list=quiet_14d');
    expect(messagingLink('never_created_case')).toBe('/admin/messaging?tab=whatsapp&list=never_created_case');
  });
  it('only lists a group where a console page shows exactly the same dentists', () => {
    expect(Object.keys(OPPORTUNITY_LIST_LINKS)).toEqual(['plan_ends_7d']);
    for (const id of Object.keys(OPPORTUNITY_LIST_LINKS)) expect(OPPORTUNITY_IDS as readonly string[]).toContain(id);
  });
});

describe('retention and busiest hours maths', () => {
  it('retentionShare is a share of the cohort, or null when there is nothing to show', () => {
    expect(retentionShare(1, 4)).toBe(0.25);
    expect(retentionShare(5, 4)).toBe(1);
    expect(retentionShare(null, 4)).toBeNull();
    expect(retentionShare(0, 0)).toBeNull();
  });

  it('busiest finds the heaviest weekday and hour, and nothing when the grid is empty', () => {
    const grid = Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => 0));
    expect(busiest(grid)).toMatchObject({ weekday: null, hour: null });
    grid[5]![12] = 10;
    grid[5]![0] = 11;
    grid[3]![12] = 4;
    const b = busiest(grid);
    expect(b.weekday).toBe(5);
    expect(b.hour).toBe(12); // 14 events at 12:00 beats 11 at 00:00
    expect(b.weekdayTotals[5]).toBe(21);
    expect(b.hourTotals[12]).toBe(14);
  });
});

describe('labels', () => {
  it('weekday names start on Monday in both languages', () => {
    expect(weekdayNames('en')[0]).toBe('Mon');
    expect(weekdayNames('en', 'long')[6]).toBe('Sunday');
    expect(weekdayNames('ar', 'long')).toHaveLength(7);
    expect(weekdayNames('ar')[0]).not.toBe(weekdayNames('en')[0]);
  });
  it('writes months, weeks and hours', () => {
    expect(monthLabel('2026-09', 'en')).toContain('2026');
    expect(weekLabel('2026-09-14', 'en')).toContain('14');
    expect(hourRange(13, 'en')).toBe('13:00-14:00');
    expect(hourRange(23, 'en')).toBe('23:00-00:00');
  });
  it('converts piasters to pounds for the axis', () => {
    expect(piastersToPounds(12_345)).toBe(123.45);
  });
});

describe('chart scales', () => {
  it('a bar is proportional, never thinner than a hairline, never empty for a value', () => {
    expect(barPercent(50, 100)).toBe(50);
    expect(barPercent(100, 100)).toBe(100);
    expect(barPercent(1, 10_000)).toBe(1.5);
    expect(barPercent(0, 100)).toBe(0);
    expect(barPercent(5, 0)).toBe(0);
  });
  it('heat steps run 0..4 and any activity is at least step 1', () => {
    expect(heatLevel(0)).toBe(0);
    expect(heatLevel(null)).toBe(0);
    expect(heatLevel(0.01)).toBe(1);
    expect(heatLevel(0.5)).toBe(2);
    expect(heatLevel(0.51)).toBe(3);
    expect(heatLevel(1)).toBe(4);
    expect(heatLevel(7)).toBe(4);
  });
  it('arrow keys move over the cells and stop at the edges; the first press only picks the first cell', () => {
    expect(nextCell('ArrowRight', null, 7, 24)).toEqual({ row: 0, col: 0 });
    expect(nextCell('ArrowRight', { row: 0, col: 0 }, 7, 24)).toEqual({ row: 0, col: 1 });
    expect(nextCell('ArrowLeft', { row: 0, col: 0 }, 7, 24)).toEqual({ row: 0, col: 0 });
    expect(nextCell('ArrowDown', { row: 6, col: 3 }, 7, 24)).toEqual({ row: 6, col: 3 });
    expect(nextCell('ArrowUp', { row: 3, col: 3 }, 7, 24)).toEqual({ row: 2, col: 3 });
    expect(nextCell('End', { row: 2, col: 3 }, 7, 24)).toEqual({ row: 2, col: 23 });
    expect(nextCell('Home', { row: 2, col: 3 }, 7, 24)).toEqual({ row: 2, col: 0 });
    expect(nextCell('x', { row: 2, col: 3 }, 7, 24)).toBeNull();
    expect(nextCell('ArrowRight', null, 0, 0)).toBeNull();
  });
});

const zero = { linksCreated: 0, linksOpened: 0, visits: 0, uniqueVisitors: 0, medianSeconds: 0, scrollBuckets: { under25: 0, under50: 0, under75: 0, over75: 0 }, ctaSignup: 0, ctaSignupEnd: 0, ctaSignupNudge: 0, ctaLogin: 0, ctaForward: 0, signedUp: 0, firstCase: 0, paid: 0 };

describe('share links', () => {
  it('is empty only when there were no links and no visits in either period', () => {
    expect(shareIsEmpty({ ...zero, prev: zero })).toBe(true);
    expect(shareIsEmpty({ ...zero, visits: 1, prev: zero })).toBe(false);
    expect(shareIsEmpty({ ...zero, prev: { ...zero, linksCreated: 2 } })).toBe(false);
  });

  it('scroll buckets are whole percents of the visits', () => {
    expect(scrollShare(6, 20)).toBe(30);
    expect(scrollShare(1, 0)).toBe(0);
  });

  it('splits seconds into minutes and seconds', () => {
    expect(splitSeconds(80)).toEqual({ m: 1, s: 20 });
    expect(splitSeconds(59.6)).toEqual({ m: 1, s: 0 });
    expect(splitSeconds(-3)).toEqual({ m: 0, s: 0 });
  });
});

describe('feature adoption', () => {
  it('a feature is unused only when it is 0 in both ranges (dentists and uses)', () => {
    expect(isUnusedFeature({ dentists: 0, uses: 0, prevDentists: 0, prevUses: 0 })).toBe(true);
    expect(isUnusedFeature({ dentists: 0, uses: 0, prevDentists: 1, prevUses: 2 })).toBe(false);
    expect(isUnusedFeature({ dentists: 1, uses: 1, prevDentists: 0, prevUses: 0 })).toBe(false);
  });
});


/* ------------------------------ the simplified page ------------------------------ */

const steps = (...counts: number[]) => counts.map((count, i) => ({ id: (['registered', 'created_case', 'exported', 'paid'] as const)[i]!, count, prevCount: 0 }));

describe('journey steps', () => {
  it('lists the four steps in order with this and the previous count, and fills in what the server left out', () => {
    const data = makeInsights();
    expect(journeySteps(data).map((s) => [s.id, s.count, s.prevCount])).toEqual([
      ['registered', 48, 36],
      ['created_case', 31, 21],
      ['exported', 24, 16],
      ['paid', 7, 4],
    ]);
    const partial = emptyInsights({ funnel: { steps: [{ id: 'paid', count: 2, prevCount: 1, ofPrevious: null, ofRegistered: null }] } });
    expect(journeySteps(partial).map((s) => s.count)).toEqual([0, 0, 0, 2]);
  });

  it('continue share and lost count are written against the step before', () => {
    const s = steps(48, 31, 24, 7);
    expect(continueShare(s, 0)).toBeNull();
    expect(continueShare(s, 1)).toBeCloseTo(31 / 48);
    expect(continueShare(steps(0, 0), 1)).toBeNull();
    expect(lostAt(s, 0)).toBe(0);
    expect(lostAt(s, 3)).toBe(17);
    expect(lostAt(steps(5, 9), 1)).toBe(0); // never negative
  });

  it('the biggest leak is the step that kept the smallest share of the step before', () => {
    expect(biggestLeak(steps(48, 31, 24, 7))).toBe(3);
    expect(biggestLeak(steps(10, 2, 2, 2))).toBe(1);
    expect(biggestLeak(steps(10, 9, 3, 3))).toBe(2);
  });

  it('has no leak when nobody registered or nobody was lost anywhere', () => {
    expect(biggestLeak(steps(0, 0, 0, 0))).toBeNull();
    expect(biggestLeak(steps(5, 5, 5, 5))).toBeNull();
  });

  it('skips steps whose step before was empty, and settles a tie on the first step', () => {
    expect(biggestLeak(steps(0, 0, 0, 0))).toBeNull();
    // nobody exported: step 3 (0 of 5 kept) is the leak, step 2 kept 5 of 5, and the paid step has no step before it with anyone in it
    expect(biggestLeak(steps(5, 5, 0, 0))).toBe(2);
    expect(biggestLeak(steps(10, 5, 5, 2))).toBe(3); // 50%, 100%, 40%
    expect(biggestLeak(steps(10, 5, 5 / 2, 1.25))).toBe(1); // 50% three times: the first wins
  });

  it('per100 is each step as a whole number out of 100 of the first step', () => {
    expect(per100(steps(48, 31, 24, 7))).toEqual([100, 65, 50, 15]);
    expect(per100(steps(0, 0, 0, 0))).toEqual([0, 0, 0, 0]);
    expect(per100(steps(3, 1, 0, 0))).toEqual([100, 33, 0, 0]);
  });
});

describe('who comes back', () => {
  const cohorts = [
    { size: 10, active: [10, 6, 5, 4, 4, 3, null] as Array<number | null> },
    { size: 5, active: [5, 3, 2, null, null, null, null] as Array<number | null> },
    { size: 0, active: [0, 0, 0, 0, 0, 0, 0] as Array<number | null> },
  ];
  it('adds up only the signup weeks old enough, and ignores empty ones', () => {
    expect(weekShare(cohorts, 1)).toEqual({ active: 9, size: 15, share: 0.6 });
    expect(weekShare(cohorts, 4)).toEqual({ active: 4, size: 10, share: 0.4 });
    expect(week4(cohorts)).toEqual({ active: 4, size: 10, share: 0.4 });
  });
  it('gives no share when every cohort is too young (or there are none)', () => {
    expect(weekShare(cohorts, 6)).toEqual({ active: 0, size: 0, share: null });
    expect(week4([])).toEqual({ active: 0, size: 0, share: null });
    expect(weekShare([{ size: 3, active: [3] }], 4).share).toBeNull(); // a week the cohort has no slot for
  });
  it('the curve skips weeks nobody has reached yet', () => {
    expect(retentionCurve(cohorts).map((p) => p.week)).toEqual([1, 2, 4]);
    expect(retentionCurve(makeInsights().retention.cohorts).map((p) => p.week)).toEqual([1, 2, 4, 8]);
    expect(retentionCurve([])).toEqual([]);
  });
});

describe('money this month', () => {
  const months = (a: number[], b: number[]) => [{ month: '2026-09', plan: a[0]!, topup: a[1]!, pack: a[2]!, total: a[0]! + a[1]! + a[2]! }, { month: '2026-10', plan: b[0]!, topup: b[1]!, pack: b[2]!, total: b[0]! + b[1]! + b[2]! }];
  it('reads the last two months and the biggest part of this month', () => {
    expect(monthMoney({ months: months([100, 50, 0], [800, 100, 100]) })).toEqual({ thisMonth: 1000, lastMonth: 150, topTrack: 'plan', topShare: 0.8 });
    expect(monthMoney({ months: months([100, 50, 0], [10, 300, 90]) }).topTrack).toBe('topup');
    expect(monthMoney({ months: months([100, 50, 0], [10, 20, 90]) }).topTrack).toBe('pack');
  });
  it('copes with no months, one month and a month without money', () => {
    expect(monthMoney({ months: [] })).toEqual({ thisMonth: 0, lastMonth: 0, topTrack: null, topShare: 0 });
    expect(monthMoney({ months: [months([0, 0, 0], [5, 0, 0])[1]!] })).toMatchObject({ thisMonth: 5, lastMonth: 0, topTrack: 'plan' });
    expect(monthMoney({ months: months([100, 0, 0], [0, 0, 0]) })).toMatchObject({ thisMonth: 0, lastMonth: 100, topTrack: null });
  });
  it('plans win a tie, and plansShare is a share of all the money', () => {
    expect(topTrackOf({ plan: 5, topup: 5, pack: 5 }).track).toBe('plan');
    expect(plansShare({ plan: 82, topup: 12, pack: 6 })).toBe(0.82);
    expect(plansShare({ plan: 0, topup: 0, pack: 0 })).toBeNull();
  });
});

describe('scoreboard status', () => {
  it('has one table of thresholds', () => {
    expect(SCORE_THRESHOLDS.firstCase).toEqual({ good: 0.5, watch: 0.3 });
    expect(SCORE_THRESHOLDS.paid).toEqual({ good: 0.1, watch: 0.05 });
    expect(SCORE_THRESHOLDS.week4).toEqual({ good: 0.4, watch: 0.25 });
    expect(SCORE_THRESHOLDS.sharing).toEqual({ good: 0.1, watch: 0.03 });
  });
  it.each([
    ['firstCase', 0.5, 0.3],
    ['paid', 0.1, 0.05],
    ['week4', 0.4, 0.25],
    ['sharing', 0.1, 0.03],
  ] as const)('%s: good from the good line, watch from the watch line, otherwise act', (kind, good, watch) => {
    expect(scoreStatus(kind, good)).toBe('good');
    expect(scoreStatus(kind, good + 0.2)).toBe('good');
    expect(scoreStatus(kind, good - 0.001)).toBe('watch');
    expect(scoreStatus(kind, watch)).toBe('watch');
    expect(scoreStatus(kind, watch - 0.001)).toBe('act');
    expect(scoreStatus(kind, 0)).toBe('act');
  });
  it('money: good at 0 and above, watch above -10, act at -10 and below', () => {
    expect(scoreStatus('money', 12)).toBe('good');
    expect(scoreStatus('money', 0)).toBe('good');
    expect(scoreStatus('money', -0.1)).toBe('watch');
    expect(scoreStatus('money', -9.9)).toBe('watch');
    expect(scoreStatus('money', -10)).toBe('act');
    expect(scoreStatus('money', -50)).toBe('act');
  });
  it('has no pill when there is nothing to judge', () => {
    for (const kind of Object.keys(SCORE_THRESHOLDS) as Array<keyof typeof SCORE_THRESHOLDS>) {
      expect(scoreStatus(kind, null)).toBeNull();
      expect(scoreStatus(kind, Number.NaN)).toBeNull();
    }
    expect(ratio(3, 0)).toBeNull();
    expect(ratio(1, 4)).toBe(0.25);
  });
  it('money status: none for 0 and 0, good after a month of nothing, otherwise the change', () => {
    expect(moneyStatus(0, 0)).toBeNull();
    expect(moneyStatus(500, 0)).toBe('good');
    expect(moneyStatus(0, 500)).toBe('act');
    expect(moneyStatus(900, 1000)).toBe('act'); // exactly -10 %
    expect(moneyStatus(901, 1000)).toBe('watch');
    expect(moneyStatus(1000, 1000)).toBe('good');
  });
});

describe('where new dentists came from', () => {
  it('lists the five sources in order with their share of the new dentists', () => {
    const items = signupSourceItems({ share: 6, file: 9, invite: 12, direct: 21, prev: { share: 0, file: 0, invite: 0, direct: 0 } }, 48);
    expect(items.map((i) => i.id)).toEqual(['share', 'file', 'invite', 'portfolio', 'direct']);
    expect(items.map((i) => i.count)).toEqual([6, 9, 12, 0, 21]);
    expect(items[0]!.share).toBe(0.125);
  });
  it('has no shares when nobody registered', () => {
    expect(signupSourceItems(emptyInsights().signupSources, 0).every((i) => i.share === null)).toBe(true);
  });
});

describe('the shared-link lane', () => {
  it('has five steps; each is a share of the step before, except the visitors', () => {
    const lane = shareLane(makeInsights());
    expect(lane.map((s) => s.id)).toEqual(['linksCreated', 'linksOpened', 'uniqueVisitors', 'ctaSignup', 'signedUp']);
    expect(lane.map((s) => s.count)).toEqual([22, 17, 54, 9, 6]);
    expect(lane.map((s) => s.prevCount)).toEqual([9, 6, 17, 2, 1]);
    expect(lane[0]!.ofBefore).toBeNull();
    expect(lane[1]!.ofBefore).toBeCloseTo(17 / 22);
    expect(lane[2]!.ofBefore).toBeNull(); // 54 visitors on 17 links is 3.2 people per link, not 318 %
    expect(lane[3]!.ofBefore).toBeCloseTo(9 / 54);
    expect(lane[4]!.ofBefore).toBeCloseTo(6 / 9);
  });
  it('has no share when the step before is empty', () => {
    const lane = shareLane(emptyInsights());
    expect(lane.every((s) => s.ofBefore === null)).toBe(true);
  });
  it('people per link and "1 in N" need links opened / sign-ups', () => {
    const f = makeInsights().shareFunnel;
    expect(peoplePerLink(f)).toBeCloseTo(54 / 17);
    expect(oneInVisitors(f)).toBe(9);
    expect(peoplePerLink({ uniqueVisitors: 5, linksOpened: 0 })).toBeNull();
    expect(oneInVisitors({ uniqueVisitors: 5, signedUp: 0 })).toBeNull();
    expect(oneInVisitors({ uniqueVisitors: 0, signedUp: 2 })).toBeNull();
    expect(oneInVisitors({ uniqueVisitors: 1, signedUp: 3 })).toBe(1); // never "1 in 0"
  });
});

describe('summaries of the folds', () => {
  it('the most used features leave out the unused ones', () => {
    const top = topFeaturesByUses([{ f: 'a', uses: 0, dentists: 0 }, { f: 'b', uses: 5, dentists: 1 }, { f: 'c', uses: 5, dentists: 3 }, { f: 'd', uses: 9, dentists: 1 }], 2);
    expect(top.map((r) => r.f)).toEqual(['d', 'c']);
  });
  it('phones are iPhone plus Android phone over the dentists who signed in, never above 100 %', () => {
    expect(phoneShare(makeInsights().devices)).toBeCloseTo(74 / 96);
    expect(phoneShare({ dentists: 0, items: [] })).toBeNull();
    expect(phoneShare({ dentists: 2, items: [{ type: 'iphone', dentists: 2 }, { type: 'android_phone', dentists: 2 }] })).toBe(1);
  });
  it('known governorates are ranked and leave out empty ones', () => {
    const { items, total } = knownGovernorates({ governorates: [{ code: 'giza', dentists: 3 }, { code: 'cairo', dentists: 5 }, { code: 'aswan', dentists: 0 }] });
    expect(items.map((g) => g.code)).toEqual(['cairo', 'giza']);
    expect(total).toBe(8);
  });
});

describe('tiny numbers stay quiet', () => {
  const steps = (...counts: number[]) => counts.map((count) => ({ count }));
  it('one dentist lost is not a leak; two are', () => {
    expect(MIN_LEAK_LOST).toBe(2);
    expect(biggestLeak(steps(2, 1, 1, 0))).toBeNull(); // 1 lost, then 0, then 1
    expect(biggestLeak(steps(4, 2, 2, 2))).toBe(1);
    // the worst share among the steps that lost enough: step 3 keeps 0% but lost only 1, step 1 lost 5
    expect(biggestLeak(steps(10, 5, 1, 0))).toBe(2);
    expect(biggestLeak(steps(10, 5, 5, 4))).toBe(1);
  });
  it('a share of fewer than five people gets no pill, whatever it is', () => {
    expect(MIN_SAMPLE).toBe(5);
    expect(scoreStatus('paid', 0, 4)).toBeNull();
    expect(scoreStatus('firstCase', 1, 4)).toBeNull();
    expect(scoreStatus('paid', 0, 5)).toBe('act');
    expect(scoreStatus('week4', 0.5, 5)).toBe('good');
    expect(scoreStatus('sharing', 0.05, 40)).toBe('watch');
    // without a sample the rule is not applied (money has none)
    expect(scoreStatus('paid', 0)).toBe('act');
  });
});
