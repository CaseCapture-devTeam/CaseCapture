import { FUNNEL_STEP_IDS, type AdminInsightsResponse } from '../insights.js';

/**
 * The small pure rules the Insights conclusions and the scoreboard are built from. They live here (not in the web app) so the
 * server writes the SAME sentences in the weekly e-mail as the page shows: there is one copy of every rule.
 */

/** part / whole as 0..1 (null when whole is 0). */
export const ratio = (part: number, whole: number): number | null => (whole > 0 ? part / whole : null);

/** The weekday (0 = Monday) and the hour with the most events, or null parts when there were none. */
export function busiest(grid: number[][]): { weekday: number | null; hour: number | null; weekdayTotals: number[]; hourTotals: number[] } {
  const weekdayTotals = grid.map((row) => row.reduce((a, b) => a + b, 0));
  const hourTotals = Array.from({ length: 24 }, (_, h) => grid.reduce((sum, row) => sum + (row[h] ?? 0), 0));
  const best = (totals: number[]): number | null => {
    const max = Math.max(0, ...totals);
    return max === 0 ? null : totals.indexOf(max);
  };
  return { weekday: best(weekdayTotals), hour: best(hourTotals), weekdayTotals, hourTotals };
}

/* ------------------------------ the dentist's journey ------------------------------ */

export type JourneyStepId = (typeof FUNNEL_STEP_IDS)[number];
export interface JourneyStep {
  id: JourneyStepId;
  count: number;
  /** The same step for the dentists who registered in the previous period. */
  prevCount: number;
}

/** The four steps in their fixed order (a step the server left out counts as 0). */
export function journeySteps(data: Pick<AdminInsightsResponse, 'funnel'>): JourneyStep[] {
  return FUNNEL_STEP_IDS.map((id) => {
    const step = data.funnel.steps.find((s) => s.id === id);
    return { id, count: step?.count ?? 0, prevCount: step?.prevCount ?? 0 };
  });
}

/** Share 0..1 of the step before that went on (null for the first step or when nobody was in the step before). */
export const continueShare = (steps: Array<{ count: number }>, i: number): number | null => {
  const before = steps[i - 1]?.count ?? 0;
  const here = steps[i]?.count;
  return i > 0 && before > 0 && here !== undefined ? here / before : null;
};

/** Dentists lost between a step and the one before it (never negative). */
export const lostAt = (steps: Array<{ count: number }>, i: number): number => (i > 0 ? Math.max(0, (steps[i - 1]?.count ?? 0) - (steps[i]?.count ?? 0)) : 0);

/** Losing fewer dentists than this between two steps is chance, not a leak worth a red mark. */
export const MIN_LEAK_LOST = 2;
/** A share of fewer people than this gets no Good / Watch / Needs action pill: one dentist would swing it from 0% to 50%. */
export const MIN_SAMPLE = 5;

/**
 * The step (1..3) that kept the smallest share of the step before it. Only steps whose step before had dentists and where at least
 * MIN_LEAK_LOST dentists were lost count; the first of equal steps wins. `null` when nobody registered or too few were lost anywhere.
 */
export function biggestLeak(steps: Array<{ count: number }>): number | null {
  let at: number | null = null;
  let worst = Infinity;
  for (let i = 1; i < steps.length; i++) {
    const keep = continueShare(steps, i);
    if (keep === null || lostAt(steps, i) < MIN_LEAK_LOST) continue;
    if (keep < worst) {
      worst = keep;
      at = i;
    }
  }
  return at;
}

type CohortLike = { size: number; active: Array<number | null> };

/** Dentists still active in week `k` after signing up, over the signup weeks old enough to know (null share when there are none). */
export function weekShare(cohorts: CohortLike[], k: number): { active: number; size: number; share: number | null } {
  let active = 0;
  let size = 0;
  for (const c of cohorts) {
    const a = c.active[k];
    if (a === null || a === undefined || c.size <= 0) continue;
    active += a;
    size += c.size;
  }
  return { active, size, share: size > 0 ? Math.min(1, active / size) : null };
}

export const week4 = (cohorts: CohortLike[]) => weekShare(cohorts, 4);

/* ------------------------------ money ------------------------------ */

export type RevenueTrack = 'plan' | 'topup' | 'pack';
type Tracks = { plan: number; topup: number; pack: number };

/** The biggest of plans / top-ups / packs and its share 0..1 of the three together (null track when there is no money). Plans win a tie. */
export function topTrackOf(parts: Tracks): { track: RevenueTrack | null; share: number } {
  const total = parts.plan + parts.topup + parts.pack;
  if (total <= 0) return { track: null, share: 0 };
  let track: RevenueTrack = 'plan';
  for (const k of ['topup', 'pack'] as const) if (parts[k] > parts[track]) track = k;
  return { track, share: parts[track] / total };
}

/** This calendar month (the last month of the answer), the month before it, and which kind of payment is the biggest part of this month. */
export function monthMoney(revenue: Pick<AdminInsightsResponse['revenue'], 'months'>): { thisMonth: number; lastMonth: number; topTrack: RevenueTrack | null; topShare: number } {
  const months = revenue.months;
  const cur = months[months.length - 1];
  const thisMonth = cur?.total ?? 0;
  const lastMonth = months[months.length - 2]?.total ?? 0;
  const top = cur ? topTrackOf(cur) : { track: null, share: 0 };
  return { thisMonth, lastMonth, topTrack: top.track, topShare: top.share };
}

/* ------------------------------ scoreboard status ------------------------------ */

/**
 * Where a scoreboard number turns from "act" to "watch" to "good". The ONE place to change them. Shares are 0..1 (a share of the new
 * dentists); money is the percent change of this month against last month.
 */
export const SCORE_THRESHOLDS = {
  firstCase: { good: 0.5, watch: 0.3 },
  paid: { good: 0.1, watch: 0.05 },
  week4: { good: 0.4, watch: 0.25 },
  sharing: { good: 0.1, watch: 0.03 },
  money: { good: 0, watch: -10 },
} as const;
export type ScoreKind = keyof typeof SCORE_THRESHOLDS;
export type ScoreStatus = 'good' | 'watch' | 'act';

/** The status pill of a scoreboard tile; null (no pill) when there is nothing to judge or `sample` (the people the share is of) is under MIN_SAMPLE. A share is "watch" from its watch line up; money only above its line. */
export function scoreStatus(kind: ScoreKind, value: number | null, sample?: number): ScoreStatus | null {
  if (value === null || !Number.isFinite(value)) return null;
  if (sample !== undefined && sample < MIN_SAMPLE) return null; // too few people to judge
  const line = SCORE_THRESHOLDS[kind];
  if (value >= line.good) return 'good';
  if (kind === 'money' ? value > line.watch : value >= line.watch) return 'watch';
  return 'act';
}

/** The pill of "Money this month": none when both months are 0, and money after a month of nothing counts as good. */
export function moneyStatus(thisMonth: number, lastMonth: number): ScoreStatus | null {
  if (thisMonth === 0 && lastMonth === 0) return null;
  if (lastMonth === 0) return 'good';
  return scoreStatus('money', ((thisMonth - lastMonth) / lastMonth) * 100);
}

/* ------------------------------ places ------------------------------ */

/** Governorates the dentists named, most dentists first, with their total (dentists who did not say are not counted). */
export function knownGovernorates(geography: Pick<AdminInsightsResponse['geography'], 'governorates'>): { items: Array<{ code: string; dentists: number }>; total: number } {
  const items = geography.governorates.filter((g) => g.dentists > 0).sort((a, b) => b.dentists - a.dentists);
  return { items, total: items.reduce((sum, g) => sum + g.dentists, 0) };
}
