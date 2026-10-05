import { FUNNEL_STEP_IDS, INSIGHT_RANGES, SIGNUP_SOURCE_IDS, isWhatsappOnlyBuiltin, type AdminInsightsResponse, type InsightRange, type InsightsFeatureAdoption, type OpportunityId, type Permission, type ShareFunnel, type SignupSourceId } from '@casecapture/shared';

/** Small pure helpers for the Insights page (no React), so they are easy to test. */

/**
 * The "Message these dentists" button of an opportunity card. It is shown switched off with a "Coming soon" hint until the
 * Messaging page can take `?segment=<opportunity id>`; flip this ONE constant to turn every card's button into a link.
 */
export const OPPORTUNITY_MESSAGING_ENABLED = true;

/** Where an opportunity's button goes: a new message to that group - or, for the two groups that do not open the app, its WhatsApp list. */
export const messagingLink = (id: OpportunityId): string => (isWhatsappOnlyBuiltin(id) ? `/admin/messaging?tab=whatsapp&list=${id}` : `/admin/messaging?segment=${id}`);

/** The groups that can only be reached on WhatsApp (their button says so, and it also needs the permission that shows phone numbers). */
export const isWhatsappOnlyOpportunity = (id: OpportunityId): boolean => isWhatsappOnlyBuiltin(id);

/**
 * "See the list" links, only where a console page already shows exactly the same dentists. (Of the six groups only "plan
 * ends within 7 days" has one: the Subscriptions page's "ending in 7 days" view uses the same rule.) Add an entry here when
 * the Users page gets a matching filter.
 */
export const OPPORTUNITY_LIST_LINKS: Partial<Record<OpportunityId, { to: string; permission: Permission }>> = {
  plan_ends_7d: { to: '/admin/subscriptions?expiring=7&status=active', permission: 'subscriptions.view' },
};

/** The range from the address bar (`?range=90`), or 30 when it is missing or not one of the three. */
export function parseRange(value: string | null | undefined): InsightRange {
  const n = Number(value);
  return (INSIGHT_RANGES as readonly number[]).includes(n) ? (n as InsightRange) : 30;
}

/** Whole minutes between when the numbers were computed and `now` (never negative). */
export function minutesAgo(computedAtIso: string, now: number): number {
  const ms = now - new Date(computedAtIso).getTime();
  return Number.isFinite(ms) ? Math.max(0, Math.floor(ms / 60_000)) : 0;
}

/** Share of a cohort that was active, 0..1 (null for an empty cohort or a week that has not happened yet). */
export function retentionShare(active: number | null, size: number): number | null {
  if (active === null || size <= 0) return null;
  return Math.min(1, active / size);
}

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

const locale = (lang: string) => (lang === 'ar' ? 'ar-EG' : 'en-GB');

/** Weekday names, Monday first, in the viewer's language ("Mon" / "الإثنين"). */
export function weekdayNames(lang: string, style: 'short' | 'long' = 'short'): string[] {
  const fmt = new Intl.DateTimeFormat(locale(lang), { weekday: style, timeZone: 'UTC' });
  // 5 January 2026 was a Monday.
  return Array.from({ length: 7 }, (_, i) => fmt.format(new Date(Date.UTC(2026, 0, 5 + i))));
}

/** "Sep 2026" for a "2026-09" month key. */
export function monthLabel(month: string, lang: string): string {
  const [y, m] = month.split('-').map(Number);
  return new Intl.DateTimeFormat(locale(lang), { month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(y!, (m ?? 1) - 1, 1)));
}

/** "14 Sep" for a "2026-09-14" week start. */
export function weekLabel(date: string, lang: string): string {
  return new Intl.DateTimeFormat(locale(lang), { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${date}T00:00:00Z`));
}

/** An hour as a range on the clock: 13 -> "13:00-14:00" (digits follow the language). */
export function hourRange(hour: number, lang: string): string {
  const f = new Intl.NumberFormat(locale(lang), { minimumIntegerDigits: 2, useGrouping: false });
  return `${f.format(hour)}:${f.format(0)}-${f.format((hour + 1) % 24)}:${f.format(0)}`;
}

/** Piasters to whole pounds for a chart axis (the chart shows "EGP" through its own formatter). */
export const piastersToPounds = (piasters: number): number => Math.round(piasters) / 100;

/** The most a ranked list shows before the rest is left out (governorates are 28 values; the top ones are what matter). */
export const TOP_N = 10;

/* ------------------------------ share links and feature adoption ------------------------------ */

/** Nothing happened with share links in either period: no links made and nobody visited. */
export const shareIsEmpty = (f: ShareFunnel & { prev: ShareFunnel }): boolean => f.linksCreated === 0 && f.visits === 0 && f.prev.linksCreated === 0 && f.prev.visits === 0;

/** Total visits of a funnel as a share of 0..100 for each scroll bucket (the four buckets add up to the visits). */
export const scrollShare = (count: number, visits: number): number => (visits > 0 ? Math.round((count / visits) * 100) : 0);

/** A feature that nobody used in either period (hidden until "Show unused"). */
export const isUnusedFeature = (f: Pick<InsightsFeatureAdoption, 'uses' | 'prevUses' | 'dentists' | 'prevDentists'>): boolean => f.uses === 0 && f.prevUses === 0 && f.dentists === 0 && f.prevDentists === 0;

/** "1 min 20 s" pieces for a number of seconds. */
export function splitSeconds(total: number): { m: number; s: number } {
  const t = Math.max(0, Math.round(total));
  return { m: Math.floor(t / 60), s: t % 60 };
}

/** How many features the bar chart shows. */
export const TOP_FEATURES = 8;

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

/** Each step as a whole number out of 100 of the first step (all 0 when nobody registered). */
export function per100(steps: Array<{ count: number }>): number[] {
  const top = steps[0]?.count ?? 0;
  return steps.map((s) => (top > 0 ? Math.round((s.count / top) * 100) : 0));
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

/** The weeks "Who comes back" draws. */
export const RETENTION_WEEKS = [1, 2, 4, 8, 12] as const;

/** The weeks of RETENTION_WEEKS that have at least one old enough signup week, with their share 0..1. */
export function retentionCurve(cohorts: CohortLike[]): Array<{ week: number; share: number }> {
  const out: Array<{ week: number; share: number }> = [];
  for (const week of RETENTION_WEEKS) {
    const { share } = weekShare(cohorts, week);
    if (share !== null) out.push({ week, share });
  }
  return out;
}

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

/** How much plans make up of all the money in the answer (null when there is none). */
export const plansShare = (totals: Tracks): number | null => {
  const total = totals.plan + totals.topup + totals.pack;
  return total > 0 ? totals.plan / total : null;
};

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

/** part / whole as 0..1 (null when whole is 0). */
export const ratio = (part: number, whole: number): number | null => (whole > 0 ? part / whole : null);

/* ------------------------------ where new dentists came from ------------------------------ */

/** The four sign-up sources in the page's order, each with its count and its share 0..1 of the dentists who registered (null share when nobody did). */
export function signupSourceItems(sources: AdminInsightsResponse['signupSources'], registered: number): Array<{ id: SignupSourceId; count: number; share: number | null }> {
  return SIGNUP_SOURCE_IDS.map((id) => ({ id, count: sources[id], share: ratio(sources[id], registered) }));
}

/* ------------------------------ the shared-link lane ------------------------------ */

export const LANE_STEP_IDS = ['linksCreated', 'linksOpened', 'uniqueVisitors', 'ctaSignup', 'signedUp'] as const;
export type LaneStepId = (typeof LANE_STEP_IDS)[number];

/**
 * The five steps outsiders walk before they become dentists. `ofBefore` is the share of the step before; it is left out (null) for the
 * visitors, because one link has many visitors and "people per link" is not a percentage.
 */
export function shareLane(data: Pick<AdminInsightsResponse, 'shareFunnel'>): Array<{ id: LaneStepId; count: number; prevCount: number; ofBefore: number | null }> {
  const f = data.shareFunnel;
  return LANE_STEP_IDS.map((id, i) => {
    const before = i > 0 ? f[LANE_STEP_IDS[i - 1]!] : 0;
    return { id, count: f[id], prevCount: f.prev[id], ofBefore: id === 'uniqueVisitors' || i === 0 ? null : ratio(f[id], before) };
  });
}

/** How many different people looked at each opened link, on average (null when no link was opened). */
export const peoplePerLink = (f: Pick<ShareFunnel, 'uniqueVisitors' | 'linksOpened'>): number | null => (f.linksOpened > 0 ? f.uniqueVisitors / f.linksOpened : null);

/** "1 in N visitors signed up": N, or null when nobody signed up or nobody looked. */
export const oneInVisitors = (f: Pick<ShareFunnel, 'uniqueVisitors' | 'signedUp'>): number | null => (f.signedUp > 0 && f.uniqueVisitors > 0 ? Math.max(1, Math.round(f.uniqueVisitors / f.signedUp)) : null);

/* ------------------------------ one-line summaries of the folds ------------------------------ */

/** The features with the most uses (only those used at all), most used first. */
export function topFeaturesByUses<T extends { uses: number; dentists: number }>(items: T[], n: number): T[] {
  return items
    .filter((r) => r.uses > 0)
    .sort((a, b) => b.uses - a.uses || b.dentists - a.dentists)
    .slice(0, n);
}

/** Share 0..1 of the dentists who signed in from a phone (iPhone or Android phone); null when nobody signed in. Capped at 1: one dentist can have two devices. */
export function phoneShare(devices: AdminInsightsResponse['devices']): number | null {
  const phones = devices.items.filter((d) => d.type === 'iphone' || d.type === 'android_phone').reduce((sum, d) => sum + d.dentists, 0);
  const share = ratio(phones, devices.dentists);
  return share === null ? null : Math.min(1, share);
}

/** Governorates the dentists named, most dentists first, with their total (dentists who did not say are not counted). */
export function knownGovernorates(geography: Pick<AdminInsightsResponse['geography'], 'governorates'>): { items: Array<{ code: string; dentists: number }>; total: number } {
  const items = geography.governorates.filter((g) => g.dentists > 0).sort((a, b) => b.dentists - a.dentists);
  return { items, total: items.reduce((sum, g) => sum + g.dentists, 0) };
}
