import { LEVEL_IDS, type EngagementSettings, type LevelId } from '@casecapture/shared';

type Tier = EngagementSettings['levels']['tiers'][number];

/** Starting names for a level the owner adds (they can rename it). */
export const DEFAULT_LEVEL_NAMES: Record<LevelId, { en: string; ar: string }> = {
  bronze: { en: 'Bronze', ar: 'برونزي' },
  silver: { en: 'Silver', ar: 'فضي' },
  gold: { en: 'Gold', ar: 'ذهبي' },
  platinum: { en: 'Platinum', ar: 'بلاتيني' },
  diamond: { en: 'Diamond', ar: 'ماسي' },
};

/** How many cases more than the last level a new level asks for at first (the owner changes it). */
const NEW_LEVEL_STEP = 100;

/** The level the "Add level" button adds: the first id (in the natural order bronze, silver, gold, platinum, diamond) that is not used yet; null when all five are used. */
export function nextLevel(tiers: readonly Tier[]): Tier | null {
  const id = LEVEL_IDS.find((candidate) => !tiers.some((t) => t.id === candidate));
  if (!id) return null;
  const last = tiers.reduce((max, t) => (Number.isFinite(t.minCases) ? Math.max(max, t.minCases) : max), 0);
  return { id, name: { ...DEFAULT_LEVEL_NAMES[id] }, minCases: last + NEW_LEVEL_STEP, giftCredits: 0 };
}

const isWhole = (n: number, min: number, max: number): boolean => Number.isInteger(n) && n >= min && n <= max;

/** What is wrong with the draft, as the same codes the server answers with (so the same sentences are shown before and after saving). */
export function engagementProblems(draft: EngagementSettings): { levels?: 'level_invalid'; streak?: 'streak_invalid'; weeklyGoal?: 'weekly_goal_invalid' } {
  const out: ReturnType<typeof engagementProblems> = {};
  const tiers = draft.levels.tiers;
  const tiersOk =
    tiers.length >= 1 &&
    tiers.length <= LEVEL_IDS.length &&
    tiers[0]?.minCases === 0 &&
    new Set(tiers.map((t) => t.id)).size === tiers.length &&
    tiers.every(
      (t, i) =>
        t.name.en.trim() !== '' && t.name.ar.trim() !== '' && isWhole(t.minCases, 0, 1_000_000) && isWhole(t.giftCredits, 0, 1_000) && (i === 0 || t.minCases > tiers[i - 1]!.minCases),
    );
  if (!tiersOk) out.levels = 'level_invalid';
  const { streak, weeklyGoal } = draft;
  if (!isWhole(streak.everyWeeks, 2, 12) || !isWhole(streak.giftCredits, 0, 100)) out.streak = 'streak_invalid';
  if (!isWhole(weeklyGoal.cases, 1, 50) || !isWhole(weeklyGoal.giftCredits, 0, 100) || weeklyGoal.giftCredits >= weeklyGoal.cases) out.weeklyGoal = 'weekly_goal_invalid';
  return out;
}
