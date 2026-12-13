import type { SubscriptionResponse } from '@casecapture/shared';
import type { Db } from '../db/client.js';
import { getEntitlement } from './entitlement.js';
import { getAppSettings } from './settings.js';
import { getCurrentSubscription, getQueuedSubscriptions, getSubscriptionHistory, toSubscriptionDto } from './subscriptions.js';
import { getUsage } from './usage.js';

/** Everything the dentist's subscription page needs in one call. */
export async function getSubscriptionOverview(db: Db, userId: string, now: number): Promise<SubscriptionResponse> {
  const settings = await getAppSettings(db);
  const ent = await getEntitlement(db, userId, now, settings);
  const usage = await getUsage(db, userId, ent);
  const [current, queued, history] = await Promise.all([
    getCurrentSubscription(db, userId, now),
    getQueuedSubscriptions(db, userId, now),
    getSubscriptionHistory(db, userId),
  ]);

  return {
    current: current ? toSubscriptionDto(current) : null,
    scheduled: queued.map(toSubscriptionDto),
    history: history.map(toSubscriptionDto),
    trial: {
      limit: ent.trialLimit,
      used: usage.trialUsed,
      remaining: Math.max(0, ent.trialLimit - usage.trialUsed),
    },
    usage: {
      monthlyLimit: ent.monthlyLimit,
      usedThisPeriod: usage.usedThisPeriod,
      periodStart: ent.isTrial ? null : new Date(ent.periodStart).toISOString(),
      periodEnd: ent.isTrial ? null : new Date(ent.periodEnd).toISOString(),
      period: ent.period,
      bonusRemaining: usage.bonusRemaining,
    },
  };
}
