import type { LevelModel, Medal, StreakModel, WeeklyModel } from './heroModel';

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
