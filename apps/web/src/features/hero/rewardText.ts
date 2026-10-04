import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import type { NextReward } from './nextReward';
import type { Medal } from './heroModel';

/** The words and the ring numbers of the reward the card points at. */
export interface RewardTexts {
  /** "3 more cases to Silver". */
  headline: string;
  /** "Prize: +2 free cases", or what is unlocked / the next medal when there is no prize; null when there is nothing to add. */
  prize: string | null;
  /** True when `prize` is a real prize (free cases). */
  hasPrize: boolean;
  /** A second small line (the thank-you at the top level). */
  note: string | null;
  /** ONE short line for the phone's collapsed row: the goal and the prize ("3 to Silver · +2 free"). */
  row: string;
  /** The ring: what it counts, or null for a ring with nothing to count (an invite). */
  ring: { value: number; max: number; unit: 'cases' | 'weeks' } | null;
  /** Reward amber on the ring: only a few cases to go. */
  almost: boolean;
}

/** The medal's short name ("Steady hand"); the number itself for a count that has no name. */
export const medalName = (t: TFunction, n: number): string => t(`rewards.medals.name.${n}`, { defaultValue: String(n) });

/** Cases this near the goal turn the ring amber (the same "almost there" the level used to have). */
export const ALMOST_RING = 3;

export function rewardTexts(t: TFunction, next: NextReward | null): RewardTexts | null {
  if (!next) return null;
  const free = (count: number) => ` · ${t('rewards.row.free', { count })}`;
  switch (next.kind) {
    case 'level':
      return {
        headline: t('rewards.next.level', { count: next.remaining, name: next.name }),
        prize: next.prize ? t('rewards.prize', { count: next.prize }) : t('rewards.unlocks', { name: next.name }),
        hasPrize: !!next.prize,
        note: null,
        row: t('rewards.row.level', { count: next.remaining, name: next.name }) + (next.prize ? free(next.prize) : ''),
        ring: { value: next.cases, max: next.goal, unit: 'cases' },
        almost: next.remaining <= ALMOST_RING,
      };
    case 'weekly':
      return {
        headline: t('rewards.next.weekly', { count: next.remaining }),
        prize: next.prize ? t('rewards.prize', { count: next.prize }) : t('rewards.weeklyGoalLine', { count: next.goal }),
        hasPrize: !!next.prize,
        note: null,
        row: t('rewards.row.weekly', { count: next.remaining }) + (next.prize ? free(next.prize) : ''),
        ring: { value: next.cases, max: next.goal, unit: 'cases' },
        almost: next.remaining <= ALMOST_RING,
      };
    case 'streak':
      return {
        headline: t('rewards.next.streak', { count: next.everyWeeks }),
        prize: t('rewards.prize', { count: next.prize }),
        hasPrize: true,
        note: null,
        row: t('rewards.row.streak') + free(next.prize),
        ring: { value: next.everyWeeks - 1, max: next.everyWeeks, unit: 'weeks' },
        almost: true,
      };
    case 'medal':
      return {
        headline: t('rewards.next.medal', { count: next.remaining, name: medalName(t, next.medal) }),
        prize: t('rewards.nextMedal', { count: next.medal }),
        hasPrize: false,
        note: null,
        row: t('rewards.row.medal', { count: next.remaining, name: medalName(t, next.medal) }),
        ring: { value: next.cases, max: next.medal, unit: 'cases' },
        almost: next.remaining <= ALMOST_RING,
      };
    case 'invite':
      return {
        headline: t('rewards.next.invite'),
        prize: t('rewards.prize', { count: next.prize }),
        hasPrize: true,
        note: t('rewards.inviteLine'),
        row: t('rewards.row.invite') + free(next.prize),
        ring: null,
        almost: false,
      };
    case 'top':
      return {
        headline: t('rewards.next.top'),
        prize: next.medal ? t('rewards.nextMedal', { count: next.medal.medal }) : null,
        hasPrize: false,
        note: next.medal ? t('rewards.next.topThanks') : t('rewards.next.allDone'),
        row: t('rewards.row.top'),
        ring: next.medal ? { value: next.medal.cases, max: next.medal.medal, unit: 'cases' } : null,
        almost: false,
      };
  }
}

export function useRewardTexts(next: NextReward | null): RewardTexts | null {
  const { t } = useTranslation();
  return rewardTexts(t, next);
}

/** The medals the card shows: the last one reached and the next two (the first three when none is reached yet). */
export function visibleMedals(medals: Medal[]): Medal[] {
  const lastReached = medals.reduce((idx, m, i) => (m.reached ? i : idx), -1);
  const start = Math.max(0, Math.min(lastReached, medals.length - 3));
  return medals.slice(start, start + 3);
}
