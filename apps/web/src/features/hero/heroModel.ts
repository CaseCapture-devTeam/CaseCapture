import type { LevelId, LevelInfo } from '@casecapture/shared';
import type { Standing } from '@/features/billing/logic';
import { levelProgress } from '@/features/engagement/levels';
import { pick } from '@/features/billing/logic';

/**
 * The model behind the "Your cases" box (no React, no network, no wording): given what the device knows, work out the ONE number
 * the dentist can spend (the case balance), the quiet line that explains where it comes from, which source the next case uses, the
 * notices, the level and the milestone badges. The component only turns this into words and pixels.
 *
 * Spending order (same as the server and `nextChargeSource`): free trial cases, then the plan's monthly cases, then extra-case
 * pack cases (subscribers only), then credits.
 */

export type SourceId = 'trial' | 'plan' | 'pack' | 'credits';
/** `low` = exactly one case left, `empty` = none. */
export type SourceTone = 'normal' | 'low' | 'empty';

/** One place the dentist's cases come from. The box no longer draws a row per source: they explain the balance. */
export interface Source {
  id: SourceId;
  unit: 'cases' | 'credits';
  /** What is left; null = unlimited. */
  left: number | null;
  /** The limit "left of max" is read against (monthly limit / free-case limit); null for unlimited, extra cases and credits. */
  max: number | null;
  /** True when the source reads "left of max" (plan and free cases). */
  showOf: boolean;
  tone: SourceTone;
  /** The next case is paid from this source. */
  isNext: boolean;
  unlimited: boolean;
  /** ISO date the plan ends (plan source only). */
  endsAt: string | null;
  /** The plan's name in the dentist's language (plan source only; '' otherwise and when the licence card has none). */
  planName: string;
  /** What `max` covers: 'month' (resets every month) or 'year' (a yearly pool for the whole subscription). Only the plan source can be 'year'. */
  period: 'month' | 'year';
}

/**
 * One piece of the quiet line under the balance: a source that applies, in the order the app spends them. `renews` is true only
 * when a renewal is already queued behind the plan (the plan does not renew by itself, so the line says "ends" otherwise).
 */
export type DetailPart =
  | { kind: 'trial'; left: number; max: number }
  | { kind: 'plan'; left: number; max: number; endsAt: string | null; renews: boolean }
  | { kind: 'unlimited'; endsAt: string | null; renews: boolean }
  | { kind: 'pack'; left: number }
  | { kind: 'credits'; left: number };

export type Notice = { kind: 'nothingNext' } | { kind: 'nextPlan'; name: string; startsAt: string } | { kind: 'negative' };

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
  /** Everything the dentist can spend right now (the case balance); 'unlimited' for an unlimited plan. */
  total: number | 'unlimited';
  /** The balance's tone: amber for exactly one case (`low`) and for none (`empty`). */
  totalTone: SourceTone;
  sources: Source[];
  /** The quiet line under the balance, in the order the sources are spent; only the parts that apply. */
  detail: DetailPart[];
  next: SourceId | null;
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
  /** The queued plan that starts after the current one (from the server's answer, when loaded). */
  nextPlan: { name: string; startsAt: string } | null;
  /** Whole credits the wallet covers (0 when unknown or below zero). */
  credits: number;
  negativeBalance: boolean;
  /** The owner's pay-as-you-go switch; null when not known yet (an old licence card without a wallet). */
  creditsEnabled: boolean | null;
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

const toneOf = (left: number | null): SourceTone => (left === null ? 'normal' : left <= 0 ? 'empty' : left === 1 ? 'low' : 'normal');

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
  const sources: Source[] = [];

  const base = (id: SourceId, unit: Source['unit']): Source => ({ id, unit, left: 0, max: null, showOf: false, tone: 'normal', isNext: false, unlimited: false, endsAt: null, planName: '', period: 'month' });

  if (trial) {
    const limit = standing.limit ?? 0;
    if (limit > 0) {
      const left = Math.max(0, limit - standing.used);
      sources.push({ ...base('trial', 'cases'), left, max: limit, showOf: true, tone: toneOf(left) });
    }
  } else {
    const limited = standing.limit !== null;
    const planLeft = limited ? Math.max(0, standing.limit! - standing.used) : null;
    sources.push({
      ...base('plan', 'cases'),
      left: planLeft,
      max: limited ? standing.limit : null,
      showOf: limited,
      tone: toneOf(planLeft),
      unlimited: !limited,
      endsAt: standing.endsAt,
      planName: typeof standing.planName === 'string' ? standing.planName : pick(standing.planName, input.lang),
      period: standing.period === 'year' ? 'year' : 'month',
    });
    // Extra cases come after the plan's own, and only while the plan has a limit to run out of.
    if (limited && standing.bonusRemaining > 0) {
      // The server's count is net of extra cases already used; only cases waiting on this device spill over from the plan into them.
      const usedOnServer = Math.max(0, standing.used - Math.max(0, input.pending));
      const spill = Math.max(0, input.pending - Math.max(0, standing.limit! - usedOnServer));
      const left = Math.max(0, standing.bonusRemaining - spill);
      sources.push({ ...base('pack', 'cases'), left, tone: toneOf(left) });
    }
  }

  if (creditsShown) sources.push({ ...base('credits', 'credits'), left: credits, tone: toneOf(credits) });

  // Which source the next case uses = the first one with something in it (the same answer as `nextChargeSource`).
  const next = sources.find((s) => s.unlimited || (s.left ?? 0) > 0) ?? null;
  if (next) next.isNext = true;

  const unlimited = sources.some((s) => s.unlimited);
  const total = unlimited ? 'unlimited' : sources.reduce((sum, s) => sum + (s.left ?? 0), 0);

  // The quiet line: every source that applies, in the order they are spent. An empty pack is not worth a mention.
  const renews = !!input.nextPlan;
  const detail: DetailPart[] = [];
  for (const s of sources) {
    if (s.id === 'trial') detail.push({ kind: 'trial', left: s.left ?? 0, max: s.max ?? 0 });
    else if (s.id === 'plan') detail.push(s.unlimited ? { kind: 'unlimited', endsAt: s.endsAt, renews } : { kind: 'plan', left: s.left ?? 0, max: s.max ?? 0, endsAt: s.endsAt, renews });
    else if (s.id === 'pack') {
      if ((s.left ?? 0) > 0) detail.push({ kind: 'pack', left: s.left ?? 0 });
    } else detail.push({ kind: 'credits', left: s.left ?? 0 });
  }

  const notices: Notice[] = [];
  if (!next) notices.push({ kind: 'nothingNext' });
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
    totalTone: total === 'unlimited' ? 'normal' : toneOf(total),
    sources,
    detail,
    next: next ? next.id : null,
    notices,
    level,
    giftsEarned: input.giftsEarned !== null && input.giftsEarned > 0 ? input.giftsEarned : null,
    streak: input.celebrations && input.streak.weeks > 0 ? { weeks: input.streak.weeks, doneThisWeek: input.streak.doneThisWeek } : null,
    badges: input.celebrations ? medalsFor(medalCount) : null,
  };
}
