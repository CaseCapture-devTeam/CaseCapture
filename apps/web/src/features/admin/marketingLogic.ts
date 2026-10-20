import { daysBetweenDateOnly, localDay } from '@casecapture/shared';
import { userTimeZone } from '@/lib/dates';
import {
  MARKETING_BETA_DAYS,
  MARKETING_CHANNELS,
  MARKETING_PLAN,
  MARKETING_TARGET_PAYING,
  type AdminMarketingResponse,
  type MarketingChannel,
  type MarketingChannelRow,
  type MarketingCostRow,
} from '@casecapture/shared';

/**
 * The rules behind the Marketing tab (no React): rates, the 90-day pace, "where to put the next 1,000 EGP" and the reading guide that turns the
 * numbers into the next best action. Every threshold is a named constant so it can be read, changed and tested in one place.
 */

const round1 = (n: number): number => Math.round(n * 10) / 10;

/** Fewer new dentists than this in the range and no channel is read: the numbers are too few to mean anything. */
export const MIN_SIGNUPS = 10;
/** A channel with fewer paying dentists than this is called "thin": a hint, not a result. */
export const MIN_PAYING_FOR_RESULT = 3;
/** The biggest channel needs at least this share of the new dentists to be called "most". */
export const TOP_SOURCE_SHARE = 0.4;
/** Of the new dentists, this share or more brought by other dentists is healthy; below LOW it needs work. */
export const VIRAL_GOOD = 0.4;
export const VIRAL_LOW = 0.2;
/** Share of new dentists who made a first case: below this is a leak. */
export const FIRST_CASE_LOW = 0.5;
/** Of the dentists who made a case, the share who exported one: below this is a leak. */
export const EXPORT_LOW = 0.5;
/** Of the new dentists, paying at all: below LOW needs work (when there are at least MIN_PAYING_SAMPLE of them), at or above GOOD is healthy. */
export const PAID_LOW = 0.1;
export const PAID_GOOD = 0.25;
export const MIN_PAYING_SAMPLE = 20;
/** Share of the new dentists still active in the last 30 days: below this means many stopped. */
export const ACTIVE_LOW = 0.4;
/** A channel needs this many sign-ups to be compared for how often its dentists pay, and must beat the overall rate by this factor. */
export const MIN_CHANNEL_SIGNUPS = 5;
export const CHANNEL_PAYS_FACTOR = 2;
/** The 90-day pace: this share of the pace line or more is "on track", 110% or more "ahead". */
export const ON_TRACK = 0.8;
export const AHEAD = 1.1;
/** A week with this share of the weekly target or less is far below it; a drop of this share against the week before is a fall. */
export const EXPORTS_FAR_BELOW = 0.5;
export const EXPORTS_FALL = 0.2;
/** Money spent on Marketing without a channel is a problem above this share of all marketing money. */
export const UNTAGGED_HIGH = 0.5;
/** The plan is behind when fewer than this share of the tasks that should have started are ticked. */
export const PLAN_LAGGING = 0.5;

// ---------------------------------------------------------------- small rates

export const ratioOf = (part: number, whole: number): number | null => (whole > 0 ? part / whole : null);

export const totalSignups = (channels: readonly MarketingChannelRow[]): number => channels.reduce((s, c) => s + c.signedUp, 0);

/** Money spent to win one paying dentist (piasters), or null while there is no spend or nobody paid. */
export const costToWin = (row: Pick<MarketingCostRow, 'spend' | 'newPaying'>): number | null => (row.spend > 0 && row.newPaying > 0 ? Math.round(row.spend / row.newPaying) : null);

/** Money paid so far for each 1 spent (e.g. 3.2 = 3.2 pounds back for every pound), or null while nothing was spent. */
export const returnPerSpent = (row: Pick<MarketingCostRow, 'spend' | 'money'>): number | null => (row.spend > 0 ? round1(row.money / row.spend) : null);

/** The viral cycle in numbers: the share of new dentists another dentist brought, and how many each bringing dentist brought on average. */
export function viralNumbers(v: AdminMarketingResponse['viral']): { share: number | null; eachBrings: number | null; enough: boolean } {
  return { share: ratioOf(v.brought, v.newDentists), eachBrings: v.sponsors > 0 ? round1(v.brought / v.sponsors) : null, enough: v.newDentists >= MIN_SIGNUPS };
}

// ---------------------------------------------------------------- where to put the next 1,000

export type NextThousand =
  | { kind: 'no_spend' }
  | { kind: 'no_paying' }
  | { kind: 'pick'; channel: MarketingChannel; ratio: number; newPaying: number; thin: boolean; compared: number };

/**
 * The channel that gave the most money back for each pound spent, among channels that were spent on AND won a paying dentist.
 * `thin` = it won fewer than MIN_PAYING_FOR_RESULT dentists, so the answer is a first hint. `compared` = how many channels were compared.
 */
export function nextThousand(channels: readonly MarketingCostRow[]): NextThousand {
  const spent = channels.filter((c) => c.spend > 0);
  if (spent.length === 0) return { kind: 'no_spend' };
  const won = spent.filter((c) => c.newPaying > 0);
  if (won.length === 0) return { kind: 'no_paying' };
  const best = [...won].sort((a, b) => b.money / b.spend - a.money / a.spend || b.newPaying - a.newPaying || MARKETING_CHANNELS.indexOf(a.channel) - MARKETING_CHANNELS.indexOf(b.channel))[0]!;
  return { kind: 'pick', channel: best.channel, ratio: round1(best.money / best.spend), newPaying: best.newPaying, thin: best.newPaying < MIN_PAYING_FOR_RESULT, compared: won.length };
}

// ---------------------------------------------------------------- the 90 days

export type BetaStatus = 'no_start' | 'not_started' | 'done' | 'ahead' | 'on_track' | 'behind' | 'ended';
export interface BetaProgress {
  status: BetaStatus;
  target: number;
  current: number;
  /** 0..100 */
  percent: number;
  /** Day of the 90 (1..90), null before the start or without one. */
  day: number | null;
  daysLeft: number | null;
  /** Where a straight line to the target would be today. */
  expected: number | null;
  /** New paying dentists a week from now to the end to still reach the target; null when done, over or unknown. */
  neededPerWeek: number | null;
}

export function betaProgress(plan: Pick<AdminMarketingResponse['plan'], 'betaStart' | 'payingSinceBeta' | 'payingAllTime'>, now: number): BetaProgress {
  const target = MARKETING_TARGET_PAYING;
  const base = { target, day: null, daysLeft: null, expected: null, neededPerWeek: null };
  if (plan.betaStart === null || plan.payingSinceBeta === null) {
    const current = plan.payingAllTime;
    return { ...base, status: 'no_start', current, percent: Math.min(100, Math.round((current / target) * 100)) };
  }
  const current = plan.payingSinceBeta;
  const percent = Math.min(100, Math.round((current / target) * 100));
  // Day 1 is the owner's chosen date itself, counted on his own calendar (not UTC): at 01:00 on that date in Cairo it is already day 1.
  const days = daysBetweenDateOnly(plan.betaStart, localDay(now, userTimeZone()));
  if (!(days >= 0)) return { ...base, status: 'not_started', current, percent };
  const day = days + 1;
  if (current >= target) return { ...base, status: 'done', current, percent, day: Math.min(day, MARKETING_BETA_DAYS), daysLeft: Math.max(0, MARKETING_BETA_DAYS - day) };
  if (day > MARKETING_BETA_DAYS) return { ...base, status: 'ended', current, percent, day: MARKETING_BETA_DAYS, daysLeft: 0 };
  const daysLeft = MARKETING_BETA_DAYS - day;
  const expected = round1((target * day) / MARKETING_BETA_DAYS);
  const status: BetaStatus = current >= expected * AHEAD ? 'ahead' : current >= expected * ON_TRACK ? 'on_track' : 'behind';
  return { status, target, current, percent, day, daysLeft, expected, neededPerWeek: Math.ceil((target - current) / Math.max(1, daysLeft / 7)) };
}

// ---------------------------------------------------------------- the plan's ticks

export interface PhaseProgress {
  phase: (typeof MARKETING_PLAN)[number]['phase'];
  weeks: readonly [number, number];
  tasks: { id: string; doneAt: string | null }[];
  done: number;
}

export function planProgress(tasks: AdminMarketingResponse['plan']['tasks']): { phases: PhaseProgress[]; done: number; total: number } {
  const doneAt = new Map(tasks.map((t) => [t.id, t.doneAt]));
  const phases = MARKETING_PLAN.map((p) => {
    const list = p.tasks.map((id) => ({ id, doneAt: doneAt.get(id) ?? null }));
    return { phase: p.phase, weeks: p.weeks as unknown as readonly [number, number], tasks: list, done: list.filter((t) => t.doneAt !== null).length };
  });
  return { phases, done: phases.reduce((s, p) => s + p.done, 0), total: phases.reduce((s, p) => s + p.tasks.length, 0) };
}

/** The share of the tasks that should have started by now (their phase's first week has come) that are ticked; null before the start. */
export function planPace(tasks: AdminMarketingResponse['plan']['tasks'], day: number | null): { due: number; done: number } | null {
  if (day === null) return null;
  const week = Math.ceil(day / 7);
  const { phases } = planProgress(tasks);
  const started = phases.filter((p) => p.weeks[0] <= week);
  return { due: started.reduce((s, p) => s + p.tasks.length, 0), done: started.reduce((s, p) => s + p.done, 0) };
}

// ---------------------------------------------------------------- the reading guide

export type Tone = 'fix' | 'keep' | 'grow';
export interface Reading {
  /** The key under `console.marketing.say.<id>`. */
  id: string;
  tone: Tone;
  /** Numbers and words the sentence uses (`channel` is a channel id, `...Pct` a percent 0..100, `...Money` piasters; the rest are plain numbers). */
  params: Record<string, number | string>;
}

const TOP_SOURCE_IDS: Record<MarketingChannel, { id: string; tone: Tone }> = {
  share: { id: 'top_share', tone: 'grow' },
  file: { id: 'top_file', tone: 'grow' },
  invite: { id: 'top_invite', tone: 'grow' },
  team: { id: 'top_team', tone: 'grow' },
  portfolio: { id: 'top_portfolio', tone: 'grow' },
  direct: { id: 'top_direct', tone: 'fix' },
};

const pct = (v: number): number => Math.round(v * 100);

/** The last COMPLETE week (the newest week in the series is still running) and the one before it. */
export function lastWeeks(exportsWeekly: AdminMarketingResponse['plan']['exportsWeekly']): { last: number | null; before: number | null } {
  const n = exportsWeekly.length;
  return { last: n >= 2 ? exportsWeekly[n - 2]!.count : null, before: n >= 3 ? exportsWeekly[n - 3]!.count : null };
}

/**
 * The reading guide: plain sentences, each with a tone (fix = something leaks, grow = do more of this, keep = it works) and the numbers it quotes.
 * Nothing is said about a channel until MIN_SIGNUPS dentists joined in the range. The order is: fix first, then grow, then keep.
 */
export function readGuide(data: AdminMarketingResponse, now: number): Reading[] {
  const out: Reading[] = [];
  const add = (id: string, tone: Tone, params: Record<string, number | string> = {}) => out.push({ id, tone, params });
  const total = totalSignups(data.channels);
  const enough = total >= MIN_SIGNUPS;

  if (!enough) add('too_few', 'grow', { signups: total, needed: MIN_SIGNUPS });

  if (enough) {
    const top = [...data.channels].sort((a, b) => b.signedUp - a.signedUp || MARKETING_CHANNELS.indexOf(a.channel) - MARKETING_CHANNELS.indexOf(b.channel))[0]!;
    if (top.signedUp / total >= TOP_SOURCE_SHARE) {
      const rule = TOP_SOURCE_IDS[top.channel];
      add(rule.id, rule.tone, { sharePct: pct(top.signedUp / total), count: top.signedUp, total });
    }

    const v = viralNumbers(data.viral);
    if (v.share !== null && v.share < VIRAL_LOW) add('viral_low', 'fix', { sharePct: pct(v.share), brought: data.viral.brought, total: data.viral.newDentists });
    else if (v.share !== null && v.share >= VIRAL_GOOD) add('viral_good', 'keep', { sharePct: pct(v.share), brought: data.viral.brought, each: v.eachBrings ?? 0 });

    const firstCase = data.channels.reduce((s, c) => s + c.firstCase, 0);
    const exported = data.channels.reduce((s, c) => s + c.exported, 0);
    const paid = data.channels.reduce((s, c) => s + c.paid, 0);
    const active = data.channels.reduce((s, c) => s + c.active30, 0);
    if (firstCase / total < FIRST_CASE_LOW) add('leak_first_case', 'fix', { lostPct: pct(1 - firstCase / total), lost: total - firstCase });
    else if (firstCase >= 5 && exported / firstCase < EXPORT_LOW) add('leak_export', 'fix', { lostPct: pct(1 - exported / firstCase), lost: firstCase - exported });
    if (total >= MIN_PAYING_SAMPLE) {
      if (paid / total < PAID_LOW) add('paid_low', 'fix', { paidPct: pct(paid / total), paid, total });
      else if (paid / total >= PAID_GOOD) add('paid_good', 'keep', { paidPct: pct(paid / total), paid, total });
    }
    if (active / total < ACTIVE_LOW) add('active_low', 'fix', { activePct: pct(active / total), active, total });

    const overall = paid / total;
    const best = data.channels
      .filter((c) => c.signedUp >= MIN_CHANNEL_SIGNUPS && c.paid > 0)
      .sort((a, b) => b.paid / b.signedUp - a.paid / a.signedUp)[0];
    if (best && overall > 0 && best.paid / best.signedUp >= overall * CHANNEL_PAYS_FACTOR) add('channel_pays', 'grow', { channel: best.channel, paidPct: pct(best.paid / best.signedUp), paid: best.paid, count: best.signedUp });
  }

  // The 90 days
  const beta = betaProgress(data.plan, now);
  if (beta.status === 'no_start') add('beta_no_start', 'grow', { paying: beta.current });
  else if (beta.status === 'behind') add('beta_behind', 'fix', { current: beta.current, expected: Math.round(beta.expected ?? 0), perWeek: beta.neededPerWeek ?? 0, daysLeft: beta.daysLeft ?? 0 });
  else if (beta.status === 'ahead' || beta.status === 'on_track') add('beta_on_track', 'keep', { current: beta.current, expected: Math.round(beta.expected ?? 0), day: beta.day ?? 0 });
  else if (beta.status === 'done') add('beta_done', 'keep', { current: beta.current });
  else if (beta.status === 'ended') add('beta_ended', 'fix', { current: beta.current, target: beta.target });

  // The weekly number
  const { last, before } = lastWeeks(data.plan.exportsWeekly);
  const target = data.plan.weeklyExportTarget;
  if (target === null) add('target_none', 'grow');
  else if (last !== null && last < target * EXPORTS_FAR_BELOW) add('exports_far', 'fix', { last, target });
  else if (last !== null && last >= target) add('exports_met', 'keep', { last, target });
  if (last !== null && before !== null && before > 0 && last <= before * (1 - EXPORTS_FALL)) add('exports_fall', 'fix', { last, before });

  // Money
  const spendTagged = data.cost.channels.reduce((s, c) => s + c.spend, 0);
  const spendAll = spendTagged + data.cost.untaggedSpend;
  if (data.cost.untaggedSpend > 0 && data.cost.untaggedSpend / spendAll > UNTAGGED_HIGH) add('spend_untagged', 'fix', { untaggedMoney: data.cost.untaggedSpend });
  const next = nextThousand(data.cost.channels);
  if (next.kind === 'pick') add(next.thin ? 'next_thin' : 'next_pick', 'grow', { channel: next.channel, ratio: next.ratio, newPaying: next.newPaying });
  else if (spendAll > 0 && next.kind === 'no_paying') add('next_no_paying', 'fix', { spendMoney: spendAll });

  // Messages
  if (data.content.email.sent > 0) add('email_blind', 'grow', { sent: data.content.email.sent });

  // The plan
  const pace = planPace(data.plan.tasks, beta.day);
  if (pace && pace.due > 0 && pace.done / pace.due < PLAN_LAGGING) add('plan_lagging', 'fix', { done: pace.done, due: pace.due });

  const order: Record<Tone, number> = { fix: 0, grow: 1, keep: 2 };
  return out.map((r, i) => ({ r, i })).sort((a, b) => order[a.r.tone] - order[b.r.tone] || a.i - b.i).map((x) => x.r);
}

/** The newest week of the series is still running: charts show it dimmed and the guide ignores it. */
export const isRunningWeek = (index: number, length: number): boolean => index === length - 1;
