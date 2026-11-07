import { userTimeZone } from '@/lib/dates';
import { rewardWeek, shareStanding, type LevelId, type LevelInfo, type LicenceRewards, type ShareStanding } from '@casecapture/shared';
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

/** The weekly goal, as the box shows it: this week's new cases against the owner's goal. Null when the goal is off or the server did not send the numbers. */
export interface WeeklyModel {
  cases: number;
  goal: number;
  /** Free cases for reaching it (0 = shown but pays nothing). */
  giftCredits: number;
  /** The gift for this week was already paid. */
  rewarded: boolean;
}

/** What the next streak gift needs: `toGift` more weeks in a row (counting this week when it is not done yet), and whether ONE case this week is enough. */
export interface StreakGiftModel {
  everyWeeks: number;
  giftCredits: number;
  toGift: number;
  earnsNow: boolean;
}

export interface StreakModel {
  weeks: number;
  doneThisWeek: boolean;
  /** Null when the owner's streak gift is 0 or off, or the server did not send the numbers. */
  gift: StreakGiftModel | null;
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
  /** Null when celebrations are off, the streak is switched off, or there is nothing to show. */
  streak: StreakModel | null;
  /** Null when celebrations are off, the goal is switched off, or the server did not send this week's numbers (an older server). */
  weekly: WeeklyModel | null;
  /** Every medal (1 to 1000 cases), reached or not. Null when celebrations are off. */
  badges: Medal[] | null;
  /** The reward to work towards next (see `pickNextReward`); null when there is nothing left to point at. */
  nextReward: NextReward | null;
  /** Colleagues who joined from the dentist's shared cases, and the sharer medal that count has reached (recognition only, no gift). Null when celebrations are off or the licence card is an older one without the number. */
  shares?: ShareStanding | null;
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
  /** Consecutive weeks with an export, and whether this week already has one (this device's own count; used when the licence card has no rewards). */
  streak: { weeks: number; doneThisWeek: boolean };
  /** The licence card's rewards (the server's count of new paid cases per week). Null or missing: an older server, or the first run offline. */
  rewards?: LicenceRewards | null;
  /** The moment the model is for (ms); the reward week is read from it. Default: now. */
  now?: number;
  /** The owner's streak and weekly-goal settings (from the public config; missing on an old cached config). */
  streakRule?: { enabled: boolean; everyWeeks: number; giftCredits: number } | null;
  weeklyRule?: { enabled: boolean; cases: number; giftCredits: number } | null;
  /** The invite reward on offer (free cases for the inviter), or null when invites are off, unknown or the monthly cap is reached. */
  invite?: { credits: number } | null;
  /** Exported cases on this device (used for the badges when there is no level). */
  casesCount: number;
}

/** This many cases (or fewer) to the next level is "almost there". */
export const ALMOST_THERE = 3;

/** Medals, in cases. */
export const MEDALS = [1, 10, 25, 50, 100, 250, 500, 1000] as const;

const toneOf = (left: number | null): SourceTone => (left === null ? 'normal' : left <= 0 ? 'empty' : left === 1 ? 'low' : 'normal');

/** Medals for `count` cases: reached ones, how far the others are, and the latest reached one. */
export function medalsFor(count: number): Medal[] {
  const reachedMax = MEDALS.filter((n) => count >= n).pop() ?? null;
  return MEDALS.map((n) => ({ n, reached: count >= n, remaining: Math.max(0, n - count), latest: n === reachedMax }));
}

/** What the licence card says about this week and the streak, read at `now`: a week that has begun since the card was signed counts as 0 and keeps the streak alive only if last week had a case. */
export interface WeekView {
  /** New paid cases this week. */
  cases: number;
  rewarded: boolean;
  weeks: number;
  doneThisWeek: boolean;
  week: number;
  lastGiftWeek: number | null;
}

export function weekView(rewards: LicenceRewards, now: number): WeekView {
  // the week is the one on the dentist's own calendar (Saturday 00:00 in their zone), the same the server counted their cases in
  const week = rewardWeek(now, userTimeZone());
  if (week > rewards.week) {
    const { lastWeek } = rewards.streak;
    const alive = lastWeek !== null && lastWeek >= week - 1;
    return { cases: 0, rewarded: false, weeks: alive ? rewards.streak.weeks : 0, doneThisWeek: false, week, lastGiftWeek: rewards.streak.lastGiftWeek };
  }
  return { cases: rewards.weekly.cases, rewarded: rewards.weekly.rewarded, weeks: rewards.streak.weeks, doneThisWeek: rewards.weekly.cases > 0, week, lastGiftWeek: rewards.streak.lastGiftWeek };
}

/**
 * The streak gift's progress. A run of `weeks` weeks in a row ends this week (done) or last week (still alive); only the weeks after the last
 * gift count towards the next one. The gift is paid in the week the Nth week gets its first case, so when this week is not done and one more week
 * completes it, ONE case this week earns it.
 */
export function streakGiftProgress(view: WeekView, rule: { everyWeeks: number; giftCredits: number }): StreakGiftModel {
  const { everyWeeks, giftCredits } = rule;
  const runEnd = view.doneThisWeek ? view.week : view.week - 1;
  const runStart = runEnd - view.weeks + 1;
  const from = view.lastGiftWeek === null ? runStart : Math.max(runStart, view.lastGiftWeek + 1);
  const counted = view.weeks > 0 ? Math.max(0, runEnd - from + 1) : 0;
  const earnsNow = !view.doneThisWeek && counted + 1 >= everyWeeks;
  const toGift = Math.max(1, everyWeeks - counted);
  return { everyWeeks, giftCredits, toGift, earnsNow };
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
  const badges = input.celebrations ? medalsFor(medalCount) : null;

  // Streak and weekly goal: the server's count of NEW paid cases when the card has it, else this device's own streak (no weekly goal then).
  const view = input.rewards ? weekView(input.rewards, input.now ?? Date.now()) : null;
  const streakOn = input.streakRule?.enabled ?? true;
  const weeks = view ? view.weeks : input.streak.weeks;
  const doneThisWeek = view ? view.doneThisWeek : input.streak.doneThisWeek;
  const streakRule = view && input.streakRule?.enabled && input.streakRule.giftCredits > 0 ? input.streakRule : null;
  const streak: StreakModel | null =
    input.celebrations && streakOn && (weeks > 0 || view)
      ? { weeks, doneThisWeek, gift: view && streakRule ? streakGiftProgress(view, streakRule) : null }
      : null;
  const weekly: WeeklyModel | null =
    input.celebrations && view && input.weeklyRule?.enabled ? { cases: view.cases, goal: input.weeklyRule.cases, giftCredits: input.weeklyRule.giftCredits, rewarded: view.rewarded } : null;
  const gifts = input.giftsEarned ?? input.rewards?.giftsEarned ?? null;

  return {
    total,
    totalTone: total === 'unlimited' ? 'normal' : toneOf(total),
    sources,
    detail,
    next: next ? next.id : null,
    notices,
    level,
    giftsEarned: gifts !== null && gifts > 0 ? gifts : null,
    streak,
    weekly,
    badges,
    // With celebrations off the box stays quiet: no invitation card (the invite chip is in the top row anyway).
    nextReward: pickNextReward({ level, weekly, streak, medals: badges, invite: input.celebrations ? (input.invite ?? null) : null }),
    shares: input.celebrations && input.rewards?.shares ? shareStanding(input.rewards.shares.joined) : null,
  };
}

/**
 * Is the balance low enough that the box should nudge the dentist to get more cases (the wide balance card moves its Invite button up)?
 * It is the box's own "running out" signal: the number's amber tone (exactly one case left, or none) or nothing covering the next case.
 * An unlimited plan is never low.
 */
export const isLowBalance = (model: HeroModel): boolean => model.total !== 'unlimited' && (model.totalTone !== 'normal' || model.next === null);


// Merged from nextReward.ts to break the heroModel/nextReward dependency cycle.

/**
 * The ONE reward the "Next reward" card points at (pure: no React, no network, no wording).
 *
 * "Nearest reward" order:
 *   1. A PRIZE reachable soonest in cases. Candidates: the weekly goal (when it pays and this week's gift is not earned yet), the next level
 *      (when it has a gift), and the streak gift - but only when ONE case this week earns it (it then counts as 1 case away). The fewest cases
 *      wins; on a tie the bigger prize wins, then weekly goal, streak, level.
 *   2. Something without a prize: the next level without a gift, or the weekly goal that pays nothing (fewest cases wins; a level wins a tie).
 *   3. The dentist is at the top level and nothing else is left: a thank-you with the next medal as the goal ('top').
 *   4. The next medal.
 *   5. Invite a colleague (only when invites are on and the monthly cap is not reached; the caller passes null otherwise).
 * Null when there is nothing left to point at.
 */

export type NextReward =
  /** Cases to the next level; `prize` is its gift in free cases (null = no gift). */
  | { kind: 'level'; name: string; cases: number; goal: number; remaining: number; prize: number | null }
  /** This week's goal in new cases. */
  | { kind: 'weekly'; cases: number; goal: number; remaining: number; prize: number | null }
  /** One case this week completes `everyWeeks` weeks in a row and pays the streak gift. */
  | { kind: 'streak'; everyWeeks: number; prize: number }
  /** The next medal, in cases. */
  | { kind: 'medal'; medal: number; cases: number; remaining: number }
  | { kind: 'invite'; prize: number }
  /** The top level and nothing else to reach: a thank-you. `medal` is the next medal when there is one. */
  | { kind: 'top'; medal: { medal: number; cases: number; remaining: number } | null };

export interface NextRewardInput {
  level: LevelModel | null;
  weekly: WeeklyModel | null;
  streak: StreakModel | null;
  medals: Medal[] | null;
  invite: { credits: number } | null;
}

interface Candidate {
  reward: NextReward;
  remaining: number;
  prize: number;
  /** Tie-break after remaining and prize: lower first. */
  rank: number;
}

const bySoonest = (a: Candidate, b: Candidate): number => a.remaining - b.remaining || b.prize - a.prize || a.rank - b.rank;

export function pickNextReward({ level, weekly, streak, medals, invite }: NextRewardInput): NextReward | null {
  const prizes: Candidate[] = [];
  if (weekly && weekly.giftCredits > 0 && !weekly.rewarded && weekly.cases < weekly.goal) {
    const remaining = weekly.goal - weekly.cases;
    prizes.push({ reward: { kind: 'weekly', cases: weekly.cases, goal: weekly.goal, remaining, prize: weekly.giftCredits }, remaining, prize: weekly.giftCredits, rank: 0 });
  }
  if (streak?.gift?.earnsNow) {
    prizes.push({ reward: { kind: 'streak', everyWeeks: streak.gift.everyWeeks, prize: streak.gift.giftCredits }, remaining: 1, prize: streak.gift.giftCredits, rank: 1 });
  }
  if (level?.next && level.next.giftCredits > 0 && level.next.remaining > 0) {
    prizes.push({
      reward: { kind: 'level', name: level.next.name, cases: level.cases, goal: level.next.minCases, remaining: level.next.remaining, prize: level.next.giftCredits },
      remaining: level.next.remaining,
      prize: level.next.giftCredits,
      rank: 2,
    });
  }
  const prize = prizes.sort(bySoonest)[0];
  if (prize) return prize.reward;

  const plain: Candidate[] = [];
  if (level?.next && level.next.remaining > 0) {
    plain.push({ reward: { kind: 'level', name: level.next.name, cases: level.cases, goal: level.next.minCases, remaining: level.next.remaining, prize: null }, remaining: level.next.remaining, prize: 0, rank: 0 });
  }
  if (weekly && weekly.giftCredits === 0 && !weekly.rewarded && weekly.cases < weekly.goal) {
    const remaining = weekly.goal - weekly.cases;
    plain.push({ reward: { kind: 'weekly', cases: weekly.cases, goal: weekly.goal, remaining, prize: null }, remaining, prize: 0, rank: 1 });
  }
  const cosmetic = plain.sort(bySoonest)[0];
  if (cosmetic) return cosmetic.reward;

  const next = medals?.find((m) => !m.reached);
  const medal = next ? { medal: next.n, cases: next.n - next.remaining, remaining: next.remaining } : null;
  if (level && !level.next) return { kind: 'top', medal };
  if (medal) return { kind: 'medal', ...medal };
  if (invite && invite.credits > 0) return { kind: 'invite', prize: invite.credits };
  return null;
}

