import { INSIGHT_RANGES, SIGNUP_SOURCE_IDS, isWhatsappOnlyBuiltin, ratio, weekShare, type AdminInsightsResponse, type InsightRange, type InsightsFeatureAdoption, type OpportunityId, type Permission, type ShareFunnel, type SignupSourceId } from '@casecapture/shared';

/** Small pure helpers for the Insights page (no React), so they are easy to test. */

/*
 * The rules the conclusions and the scoreboard are built from live in `@casecapture/shared` (insightsSay), because the server writes the
 * weekly e-mail from the SAME rules. They are re-exported here so every import on this page keeps working.
 */
export {
  MIN_LEAK_LOST,
  MIN_SAMPLE,
  SCORE_THRESHOLDS,
  biggestLeak,
  busiest,
  continueShare,
  hourRange,
  journeySteps,
  knownGovernorates,
  lostAt,
  moneyStatus,
  monthMoney,
  ratio,
  scoreStatus,
  topTrackOf,
  week4,
  weekShare,
  weekdayNames,
  type JourneyStep,
  type JourneyStepId,
  type RevenueTrack,
  type ScoreKind,
  type ScoreStatus,
} from '@casecapture/shared';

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

const locale = (lang: string) => (lang === 'ar' ? 'ar-EG' : 'en-GB');

/** "Sep 2026" for a "2026-09" month key. */
export function monthLabel(month: string, lang: string): string {
  const [y, m] = month.split('-').map(Number);
  return new Intl.DateTimeFormat(locale(lang), { month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(y!, (m ?? 1) - 1, 1)));
}

/** "14 Sep" for a "2026-09-14" week start. */
export function weekLabel(date: string, lang: string): string {
  return new Intl.DateTimeFormat(locale(lang), { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${date}T00:00:00Z`));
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

/** Each step as a whole number out of 100 of the first step (all 0 when nobody registered). */
export function per100(steps: Array<{ count: number }>): number[] {
  const top = steps[0]?.count ?? 0;
  return steps.map((s) => (top > 0 ? Math.round((s.count / top) * 100) : 0));
}

type CohortLike = { size: number; active: Array<number | null> };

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

/** How much plans make up of all the money in the answer (null when there is none). */
export const plansShare = (totals: { plan: number; topup: number; pack: number }): number | null => {
  const total = totals.plan + totals.topup + totals.pack;
  return total > 0 ? totals.plan / total : null;
};

/* ------------------------------ where new dentists came from ------------------------------ */

/** The four sign-up sources in the page's order, each with its count and its share 0..1 of the dentists who registered (null share when nobody did). */
export function signupSourceItems(sources: AdminInsightsResponse['signupSources'], registered: number): Array<{ id: SignupSourceId; count: number; share: number | null }> {
  return SIGNUP_SOURCE_IDS.map((id) => ({ id, count: sources[id] ?? 0, share: ratio(sources[id] ?? 0, registered) }));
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
