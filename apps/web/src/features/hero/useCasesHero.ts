import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useLiveQuery } from 'dexie-react-hooks';
import { useDebouncedLiveQuery } from '@/lib/liveQuery';
import { db, kvGet } from '@/storage/db';
import { useQuota } from '@/features/sync/useQuota';
import { useBilling } from '@/features/billing/store';
import { useCreditsBalance } from '@/features/billing/useCreditsBalance';
import { standingFromLicence, standingFromSubscription, type Standing } from '@/features/billing/logic';
import { useAppConfig } from '@/features/appconfig/store';
import { useReferral } from '@/features/referral/store';
import { inviteVisible } from '@/features/referral/logic';
import { seedExportWeeks, weekStreak, WEEKS_KEY } from '@/features/engagement/weekStreak';
import { buildHeroModel, type HeroModel } from './heroModel';
import { useQueuedPlan } from './queuedPlan';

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
  const { credits, negative } = useCreditsBalance();
  const engagement = useAppConfig((s) => s.config?.engagement);
  // The invite reward is only read here (the chip owns the request): it is the last thing the Next reward card points at.
  const referral = useReferral((s) => s.data);
  // The renewal already queued behind the plan: from the subscription, a delivered notice or the last-known stamp (no network call).
  const queued = useQueuedPlan();

  const weeks = useLiveQuery(() => kvGet<string[]>(WEEKS_KEY, []), [], []);
  const exportedCount = useDebouncedLiveQuery(['cases'], () => db.cases.filter((c) => !!c.exportedAt && !c.deletedAt).count(), 0);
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
    nextPlan: queued,
    credits,
    negativeBalance: negative,
    creditsEnabled: wallet?.enabled ?? claims?.wallet?.enabled ?? null,
    // The server's own answer wins once it is loaded (it is null there when the owner switched levels off).
    level: wallet ? wallet.level : (claims?.level ?? null),
    levelsOn: engagement?.levels.enabled ?? true,
    celebrations: engagement?.celebrations ?? true,
    lang,
    giftsEarned: wallet?.giftsEarned ?? null,
    streak: weekStreak(weeks ?? [], now),
    now,
    // The server's count of new paid cases (missing on an older server: the device's own streak is shown then). An old cached config has no streak / weekly goal.
    rewards: claims?.rewards ?? null,
    streakRule: engagement?.streak ?? null,
    weeklyRule: engagement?.weeklyGoal ?? null,
    invite: referral && inviteVisible(referral) && referral.inviterCredits > 0 && (referral.monthlyCap === 0 || referral.rewardedThisMonth < referral.monthlyCap) ? { credits: referral.inviterCredits } : null,
    casesCount: exportedCount ?? 0,
  });
  return { state: 'ready', model, standing };
}
