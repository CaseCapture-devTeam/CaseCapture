import type { LevelId, LevelInfo } from '@casecapture/shared';
import type { Standing } from '@/features/billing/logic';
import { levelProgress } from '@/features/engagement/levels';

/**
 * The model behind the "Your cases" box (no React, no network, no wording): given what the device knows, work out the one big
 * total, one bar per source in the order the app spends them, which bar the next case uses, the notices, the level and the
 * milestone badges. The component only turns this into words and pixels.
 *
 * Spending order (same as the server and `nextChargeSource`): free trial cases, then the plan's monthly cases, then extra-case
 * pack cases (subscribers only), then credits.
 */

export type BarId = 'trial' | 'plan' | 'pack' | 'credits';
export type BarTone = 'normal' | 'low' | 'empty';
export type BarAction = 'renew' | 'recharge' | 'plans';
/** The one short line under a bar (the component words it); `followOn` says what takes over when a bar is used up. */
export type BarNote = 'unlimited' | 'usedUp' | 'trialFinished' | 'neverExpire' | 'creditsEmpty' | null;

export interface Bar {
  id: BarId;
  /** The plan's own name (plan bar only). */
  planName: string | null;
  unit: 'cases' | 'credits';
  /** What is left; null = unlimited. */
  left: number | null;
  /** The size of the bar: the monthly limit / free-case limit / the credits scale; null for unlimited and extra cases. */
  max: number | null;
  /** True when the bar reads "left of max" (plan and free cases). */
  showOf: boolean;
  /** 0-100, how full the bar is. */
  pct: number;
  tone: BarTone;
  /** The next case is paid from this bar. */
  isNext: boolean;
  unlimited: boolean;
  /** ISO date the plan ends (plan bar only). */
  endsAt: string | null;
  note: BarNote;
  /** For a used-up bar: the bar that takes over now (null = nothing does). */
  followOn: BarId | null;
  action: BarAction | null;
  /**
   * The row's action is THE one the dentist most needs to take (drawn as the filled white pill). At most one bar in the whole
   * model has it; every other action is a quiet glass pill. Always false for a bar without an action.
   */
  primary: boolean;
}

export type Notice =
  | { kind: 'nothingNext'; recharge: boolean }
  | { kind: 'nextPlan'; name: string; startsAt: string }
  | { kind: 'negative' };

export interface LevelModel {
  id: LevelId;
  name: string;
  cases: number;
  next: { name: string; remaining: number; giftCredits: number; minCases: number } | null;
  pct: number;
  /** Only a few cases to the next level: the line gets an encouraging wording and the bar an amber spark. */
  almost: boolean;
}

export interface Medal {
  n: number;
  reached: boolean;
  /** Cases still to go (0 once reached). */
  remaining: number;
  /** The highest medal reached so far (it gets the shine). */
  latest: boolean;
}

export interface HeroModel {
  /** Everything the dentist can spend right now; 'unlimited' for an unlimited plan. */
  total: number | 'unlimited';
  bars: Bar[];
  next: BarId | null;
  notices: Notice[];
  level: LevelModel | null;
  /** Gift cases earned so far (from the server's wallet answer); null when not known or none. */
  giftsEarned: number | null;
  /** Null when celebrations are off or there is nothing to show. */
  streak: { weeks: number; doneThisWeek: boolean } | null;
  /** Null when celebrations are off. */
  badges: Medal[] | null;
}

export interface HeroInput {
  standing: Standing | null;
  /** Cases counted on this device that the licence card does not include yet (they are already inside `standing.used`). */
  pending: number;
  /** Display name of the plan, already in the reader's language. */
  planName: string;
  /** The queued plan that starts after the current one (from the server's answer, when loaded). */
  nextPlan: { name: string; startsAt: string } | null;
  /** Whole credits the wallet covers (0 when unknown or below zero). */
  credits: number;
  negativeBalance: boolean;
  /** The owner's pay-as-you-go switch; null when not known yet (an old licence card without a wallet). */
  creditsEnabled: boolean | null;
  /** The most credits held since the wallet was last empty (see `nextCreditsHigh`). */
  creditsHigh: number;
  level: LevelInfo | null;
  /** The owner's loyalty-levels switch. */
  levelsOn: boolean;
  /** The owner's celebrations switch: streak and badges hide when it is off. */
  celebrations: boolean;
  lang: string;
  /** Gift cases earned so far; null when the server has not said. */
  giftsEarned: number | null;
  /** Consecutive weeks with an export, and whether this week already has one. */
  streak: { weeks: number; doneThisWeek: boolean };
  /** Exported cases on this device (used for the badges when there is no level). */
  casesCount: number;
}

/** This many cases (or fewer) to the next level is "almost there". */
export const ALMOST_THERE = 3;

/** Medals, in cases. */
export const MEDALS = [1, 10, 25, 50, 100] as const;

/** A "used up" plan with a week or less to go gets a Renew button even when it still has cases. */
const RENEW_SOON_DAYS = 7;

const clampPct = (n: number): number => Math.max(0, Math.min(100, Math.round(n)));
const pctOf = (left: number, max: number): number => (max > 0 ? clampPct((left / max) * 100) : 0);
const toneOf = (left: number | null): BarTone => (left === null ? 'normal' : left <= 0 ? 'empty' : left === 1 ? 'low' : 'normal');

/**
 * The credits bar's scale: the most credits the wallet held since it was last empty, so a wallet that went from 20 to 12 reads
 * "12 of 20", not a full bar. It rises with the balance and starts again from zero when the wallet is empty.
 */
export function nextCreditsHigh(prev: number, credits: number): number {
  if (!(credits > 0)) return 0;
  return credits > prev ? credits : Math.max(prev, 0);
}

/** How full the credits bar is (0-100) and what it is measured against. */
export function creditsScale(credits: number, high: number): { max: number; pct: number } {
  const max = Math.max(high, credits, 1);
  return { max, pct: pctOf(Math.max(0, credits), max) };
}

/** Medals for `count` cases: reached ones, how far the others are, and the latest reached one. */
export function medalsFor(count: number): Medal[] {
  const reachedMax = MEDALS.filter((n) => count >= n).pop() ?? null;
  return MEDALS.map((n) => ({ n, reached: count >= n, remaining: Math.max(0, n - count), latest: n === reachedMax }));
}

export function buildHeroModel(input: HeroInput): HeroModel | null {
  const { standing } = input;
  if (!standing) return null;

  const trial = standing.kind === 'trial';
  const credits = input.negativeBalance ? 0 : Math.max(0, Math.floor(input.credits));
  // Credits show when the owner has them on, and also when an existing balance can still be spent after they were switched off.
  const creditsShown = input.creditsEnabled === true || credits > 0;
  const bars: Bar[] = [];
  /** The plan ends within a week and no renewal is queued. */
  let planEndsSoon = false;

  const base = (id: BarId, unit: Bar['unit']): Bar => ({
    id,
    planName: null,
    unit,
    left: 0,
    max: null,
    showOf: false,
    pct: 0,
    tone: 'normal',
    isNext: false,
    unlimited: false,
    endsAt: null,
    note: null,
    followOn: null,
    action: null,
    primary: false,
  });

  if (trial) {
    const limit = standing.limit ?? 0;
    if (limit > 0) {
      const left = Math.max(0, limit - standing.used);
      bars.push({ ...base('trial', 'cases'), left, max: limit, showOf: true, pct: pctOf(left, limit), tone: toneOf(left), action: left <= 1 ? 'plans' : null });
    }
  } else {
    const limited = standing.limit !== null;
    const planLeft = limited ? Math.max(0, standing.limit! - standing.used) : null;
    const days = standing.daysLeft;
    const endingSoon = days !== null && days <= RENEW_SOON_DAYS;
    planEndsSoon = endingSoon && !input.nextPlan;
    const tone = toneOf(planLeft);
    bars.push({
      ...base('plan', 'cases'),
      planName: input.planName,
      left: planLeft,
      max: limited ? standing.limit : null,
      showOf: limited,
      pct: limited ? pctOf(planLeft!, standing.limit!) : 100,
      tone,
      unlimited: !limited,
      endsAt: standing.endsAt,
      note: limited ? null : 'unlimited',
      // "Ending soon" is not a reason to renew when the renewal is already queued (the notice says when the next plan starts);
      // running out (one case left or none) still is.
      action: tone !== 'normal' || planEndsSoon ? 'renew' : null,
    });
    // Extra cases come after the plan's own, and only while the plan has a limit to run out of.
    if (limited && standing.bonusRemaining > 0) {
      // The server's count is net of extra cases already used; only cases waiting on this device spill over from the plan into them.
      const usedOnServer = Math.max(0, standing.used - Math.max(0, input.pending));
      const spill = Math.max(0, input.pending - Math.max(0, standing.limit! - usedOnServer));
      const left = Math.max(0, standing.bonusRemaining - spill);
      bars.push({ ...base('pack', 'cases'), left, max: standing.bonusRemaining, pct: pctOf(left, standing.bonusRemaining), tone: toneOf(left) });
    }
  }

  if (creditsShown) {
    const { max, pct } = creditsScale(credits, input.creditsHigh);
    bars.push({
      ...base('credits', 'credits'),
      left: credits,
      max,
      pct,
      tone: toneOf(credits),
      note: credits > 0 ? 'neverExpire' : 'creditsEmpty',
      action: input.creditsEnabled === true ? 'recharge' : null,
    });
  }

  // Which bar the next case uses = the first one with something in it (the same answer as `nextChargeSource`).
  const next = bars.find((b) => b.unlimited || (b.left ?? 0) > 0) ?? null;
  if (next) next.isNext = true;

  // What takes over when a bar is used up.
  for (const [i, bar] of bars.entries()) {
    if (bar.left !== 0 || bar.unlimited) continue;
    const follow = bars.slice(i + 1).find((b) => b.unlimited || (b.left ?? 0) > 0) ?? null;
    bar.followOn = follow ? follow.id : null;
    if (bar.id === 'plan') bar.note = 'usedUp';
    if (bar.id === 'trial') bar.note = 'trialFinished';
  }

  // At most ONE filled pill: the action of the row that needs acting on. Nothing covers the next case: Recharge (else the plan's
  // Renew, else the free cases' See plans). Otherwise a plan that is used up or ends within a week (with no renewal queued).
  const withAction = (id: BarId) => bars.find((b) => b.id === id && b.action !== null);
  const primary = !next
    ? ((withAction('credits')?.action === 'recharge' ? withAction('credits') : undefined) ?? withAction('plan') ?? withAction('trial'))
    : withAction('plan')?.action === 'renew' && (withAction('plan')!.left === 0 || planEndsSoon)
      ? withAction('plan')
      : undefined;
  if (primary) primary.primary = true;

  const unlimited = bars.some((b) => b.unlimited);
  const total = unlimited ? 'unlimited' : bars.reduce((sum, b) => sum + (b.left ?? 0), 0);

  const notices: Notice[] = [];
  if (!next) notices.push({ kind: 'nothingNext', recharge: input.creditsEnabled === true });
  if (input.nextPlan) notices.push({ kind: 'nextPlan', name: input.nextPlan.name, startsAt: input.nextPlan.startsAt });
  if (input.negativeBalance) notices.push({ kind: 'negative' });

  let level: LevelModel | null = null;
  if (input.levelsOn && input.level) {
    const p = levelProgress(input.level, input.lang);
    level = {
      id: p.id,
      name: p.name,
      cases: p.cases,
      next: p.next ? { name: p.next.name, remaining: p.next.remaining, giftCredits: p.next.giftCredits, minCases: input.level.next!.minCases } : null,
      pct: p.pct,
      almost: !!p.next && p.next.remaining > 0 && p.next.remaining <= ALMOST_THERE,
    };
  }

  // The medals count the server's tally when there is one (every charged case), else the exported cases kept on this device.
  const medalCount = input.level ? input.level.cases : input.casesCount;
  return {
    total,
    bars,
    next: next ? next.id : null,
    notices,
    level,
    giftsEarned: input.giftsEarned !== null && input.giftsEarned > 0 ? input.giftsEarned : null,
    streak: input.celebrations && input.streak.weeks > 0 ? { weeks: input.streak.weeks, doneThisWeek: input.streak.doneThisWeek } : null,
    badges: input.celebrations ? medalsFor(medalCount) : null,
  };
}
