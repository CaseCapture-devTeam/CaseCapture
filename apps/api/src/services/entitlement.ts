import { eq } from 'drizzle-orm';
import type { LicenceClaims } from '@casecapture/shared';
import type { Db } from '../db/client.js';
import { users } from '../db/schema.js';
import { monthlyPeriod } from '../lib/period.js';
import { getAppSettings, parseFeatures, type AppSettings } from './settings.js';
import { getCurrentSubscription } from './subscriptions.js';

export interface Entitlement {
  isTrial: boolean;
  plan: LicenceClaims['plan'];
  features: LicenceClaims['features'];
  /** Cases per period; null = unlimited (or trial, which uses trialLimit). */
  monthlyLimit: number | null;
  /** ms epoch; 0 for the trial. */
  periodStart: number;
  periodEnd: number;
  subscriptionEnd: number | null;
  trialLimit: number;
}

/** The entitlement of a user without any subscription: the one-time free trial. */
export function trialEntitlement(settings: AppSettings, trialLimitOverride: number | null = null): Entitlement {
  return {
    isTrial: true,
    plan: { id: 'trial', name: 'Free trial', billing: null },
    features: settings.trialFeatures,
    monthlyLimit: null,
    periodStart: 0,
    periodEnd: 0,
    subscriptionEnd: null,
    trialLimit: trialLimitOverride ?? settings.trialCases,
  };
}

/**
 * What the user is currently entitled to: the plan of the subscription in force right now
 * (its features, cases per month, the monthly window anchored on the subscription start, its end),
 * otherwise the one-time free trial. Queued renewals take over automatically once their start passes.
 */
export async function getEntitlement(db: Db, userId: string, now: number, settings?: AppSettings): Promise<Entitlement> {
  const s = settings ?? (await getAppSettings(db));
  // The owner can give one dentist a different free-trial limit than everyone else.
  const [owner] = await db.select({ override: users.trialLimitOverride }).from(users).where(eq(users.id, userId)).limit(1);
  const trialLimit = owner?.override ?? s.trialCases;
  const current = await getCurrentSubscription(db, userId, now);
  if (!current) return trialEntitlement(s, owner?.override ?? null);

  const { sub, plan } = current;
  const period = monthlyPeriod(sub.startsAt.getTime(), now);
  return {
    isTrial: false,
    plan: { id: plan.code, name: plan.nameEn, billing: sub.billing as 'monthly' | 'yearly' },
    features: parseFeatures(plan.features, s.trialFeatures),
    monthlyLimit: plan.casesPerMonth,
    periodStart: period.start,
    periodEnd: period.end,
    subscriptionEnd: sub.endsAt.getTime(),
    trialLimit,
  };
}
