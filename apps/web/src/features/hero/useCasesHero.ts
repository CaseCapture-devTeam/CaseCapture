import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, kvGet, kvSet } from '@/storage/db';
import { useQuota } from '@/features/sync/useQuota';
import { useBilling } from '@/features/billing/store';
import { useCreditsBalance } from '@/features/billing/useCreditsBalance';
import { pick, standingFromLicence, standingFromSubscription, type Standing } from '@/features/billing/logic';
import { useAppConfig } from '@/features/appconfig/store';
import { seedExportWeeks, weekStreak, WEEKS_KEY } from '@/features/engagement/weekStreak';
import { buildHeroModel, nextCreditsHigh, type HeroModel } from './heroModel';
import { useQueuedPlan } from './queuedPlan';

/** Device-only (the `hero.` prefix never travels in a backup): the most credits held since the wallet was last empty. */
export const CREDITS_HIGH_KEY = 'hero.creditsHigh';

/**
 * Remember the most credits the wallet has held since it was last empty, so the credits bar can say "12 of 20".
 * `known` = the balance is really known (an unknown balance must never reset the mark). Returns the mark to draw with.
 */
export function useCreditsHigh(credits: number, known: boolean): number {
  const stored = useLiveQuery(() => kvGet<number>(CREDITS_HIGH_KEY, 0), [], undefined);
  useEffect(() => {
    if (!known || stored === undefined) return;
    const next = nextCreditsHigh(stored, credits);
    if (next !== stored) void kvSet(CREDITS_HIGH_KEY, next);
  }, [known, stored, credits]);
  return known ? nextCreditsHigh(stored ?? 0, credits) : (stored ?? 0);
}

export interface CasesHero {
  state: 'loading' | 'error' | 'ready';
  model: HeroModel | null;
  standing: Standing | null;
}

/**
 * Everything the "Your cases" box needs, from what this device already has: the licence card (works offline, no new network
 * call), made fresher by the plan and wallet answers when the plans page has loaded them.
 */
export function useCasesHero(): CasesHero {
  const { i18n } = useTranslation();
  const lang = i18n.language;
  const { claims, pending } = useQuota();
  const sub = useBilling((s) => s.subscription);
  const subState = useBilling((s) => s.subState);
  const wallet = useBilling((s) => s.wallet);
  const { balance, credits, negative } = useCreditsBalance();
  const engagement = useAppConfig((s) => s.config?.engagement);
  // The renewal already queued behind the plan: from the subscription, a delivered notice or the last-known stamp (no network call).
  const queued = useQueuedPlan();

  const high = useCreditsHigh(credits, balance !== null);
  const weeks = useLiveQuery(() => kvGet<string[]>(WEEKS_KEY, []), [], []);
  const exportedCount = useLiveQuery(() => db.cases.filter((c) => !!c.exportedAt && !c.deletedAt).count(), [], 0);
  // Rebuild the streak list from the cases on this device the first time, and again when a restore brings new exported cases.
  useEffect(() => {
    void seedExportWeeks();
  }, [exportedCount]);

  const now = Date.now();
  const standing: Standing | null = sub ? standingFromSubscription(sub, pending, now) : claims?.quota ? standingFromLicence(claims, pending, now) : null;
  if (!standing) return { state: subState.status === 'error' ? 'error' : 'loading', model: null, standing: null };

  const model = buildHeroModel({
    standing,
    pending,
    planName: typeof standing.planName === 'string' ? standing.planName : pick(standing.planName, lang),
    nextPlan: queued,
    credits,
    negativeBalance: negative,
    creditsEnabled: wallet?.enabled ?? claims?.wallet?.enabled ?? null,
    creditsHigh: high,
    // The server's own answer wins once it is loaded (it is null there when the owner switched levels off).
    level: wallet ? wallet.level : (claims?.level ?? null),
    levelsOn: engagement?.levels.enabled ?? true,
    celebrations: engagement?.celebrations ?? true,
    lang,
    giftsEarned: wallet?.giftsEarned ?? null,
    streak: weekStreak(weeks ?? [], now),
    casesCount: exportedCount ?? 0,
  });
  return { state: 'ready', model, standing };
}
