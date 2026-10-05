import { INSIGHT_RANGES, isWhatsappOnlyBuiltin, type InsightRange, type InsightsFeatureAdoption, type OpportunityId, type Permission, type ShareFunnel } from '@casecapture/shared';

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
  return `${f.format(hour)}:00-${f.format((hour + 1) % 24)}:00`;
}

/** Piasters to whole pounds for a chart axis (the chart shows "EGP" through its own formatter). */
export const piastersToPounds = (piasters: number): number => Math.round(piasters) / 100;

/** The most a ranked list shows before the rest is left out (governorates are 28 values; the top ones are what matter). */
export const TOP_N = 10;

/* ------------------------------ share links and feature adoption ------------------------------ */

export const SHARE_STEP_IDS = ['linksCreated', 'linksOpened', 'visits', 'ctaSignup', 'signedUp', 'firstCase', 'paid'] as const;
export type ShareStepId = (typeof SHARE_STEP_IDS)[number];

/** The seven steps of the share-link funnel, in order, with the number each one has. */
export function shareSteps(f: ShareFunnel): Array<{ id: ShareStepId; count: number }> {
  return SHARE_STEP_IDS.map((id) => ({ id, count: id === 'ctaSignup' ? f.ctaSignup : f[id] }));
}

/** Nothing happened with share links in either period: no links made and nobody visited. */
export const shareIsEmpty = (f: ShareFunnel & { prev: ShareFunnel }): boolean => f.linksCreated === 0 && f.visits === 0 && f.prev.linksCreated === 0 && f.prev.visits === 0;

/** Share of the step before, 0..1 (null for the first step or when the step before is 0). May pass 1: one link has many visits. */
export const stepShare = (count: number, before: number | undefined): number | null => (before === undefined || before <= 0 ? null : count / before);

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
