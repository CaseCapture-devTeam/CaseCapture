// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { OPPORTUNITY_IDS } from '@casecapture/shared';
import { OPPORTUNITY_LIST_LINKS, OPPORTUNITY_MESSAGING_ENABLED, busiest, hourRange, messagingLink, minutesAgo, monthLabel, parseRange, piastersToPounds, retentionShare, weekLabel, weekdayNames } from './insightsLogic';
import { isUnusedFeature, scrollShare, shareIsEmpty, shareSteps, splitSeconds, stepShare } from './insightsLogic';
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

const zero = { linksCreated: 0, linksOpened: 0, visits: 0, uniqueVisitors: 0, medianSeconds: 0, scrollBuckets: { under25: 0, under50: 0, under75: 0, over75: 0 }, ctaSignup: 0, ctaLogin: 0, signedUp: 0, firstCase: 0, paid: 0 };

describe('share-link funnel', () => {
  it('lists the seven steps in order with their counts', () => {
    const steps = shareSteps({ ...zero, linksCreated: 10, linksOpened: 8, visits: 20, ctaSignup: 4, signedUp: 3, firstCase: 2, paid: 1 });
    expect(steps.map((s) => s.id)).toEqual(['linksCreated', 'linksOpened', 'visits', 'ctaSignup', 'signedUp', 'firstCase', 'paid']);
    expect(steps.map((s) => s.count)).toEqual([10, 8, 20, 4, 3, 2, 1]);
  });

  it('is empty only when there were no links and no visits in either period', () => {
    expect(shareIsEmpty({ ...zero, prev: zero })).toBe(true);
    expect(shareIsEmpty({ ...zero, visits: 1, prev: zero })).toBe(false);
    expect(shareIsEmpty({ ...zero, prev: { ...zero, linksCreated: 2 } })).toBe(false);
  });

  it('shares: of the step before (may pass 100%), none without a step before; scroll buckets as whole percents', () => {
    expect(stepShare(8, 10)).toBe(0.8);
    expect(stepShare(20, 8)).toBe(2.5);
    expect(stepShare(3, 0)).toBeNull();
    expect(stepShare(3, undefined)).toBeNull();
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

