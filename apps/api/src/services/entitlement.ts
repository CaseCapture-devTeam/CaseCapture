import { eq, sql } from 'drizzle-orm';
import { timeZoneValueSql, zoneFromValue } from './timeZone.js';
import type { LicenceClaims, QuotaPeriod } from '@casecapture/shared';
import type { Db } from '../db/client.js';
import { users } from '../db/schema.js';
import { allowanceWindow, type AllowanceSub } from '../lib/period.js';
import { getAppSettings, parseFeatures, type AppSettings } from './settings.js';
import { getCurrentSubscription, type SubscriptionWithPlan } from './subscriptions.js';

export interface Entitlement {
  isTrial: boolean;
  plan: LicenceClaims['plan'];
  features: LicenceClaims['features'];
  /** Cases per period; null = unlimited (or trial, which uses trialLimit). For a yearly pool (`period` 'year') it is the whole year's pool. */
  monthlyLimit: number | null;
  /** 'year' = a yearly pool: ONE allowance for the whole subscription, no monthly reset. 'month' otherwise (and for the trial). */
  period: QuotaPeriod;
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
    period: 'month',
    periodStart: 0,
    periodEnd: 0,
    subscriptionEnd: null,
    trialLimit: trialLimitOverride ?? settings.trialCases,
  };
}

/** The entitlement of a subscription that is in force at `now`: its features, its cases and the window they cover (see `allowanceWindow`), its end. Pure. */
export function entitlementOf(current: SubscriptionWithPlan, settings: AppSettings, trialLimit: number, now: number): Entitlement {
  const { sub, plan } = current;
  const window = allowanceWindow(sub as AllowanceSub, plan.casesPerMonth, now);
  return {
    isTrial: false,
    plan: { id: plan.code, name: plan.nameEn, billing: sub.billing as 'monthly' | 'yearly' },
    features: parseFeatures(plan.features, settings.trialFeatures),
    monthlyLimit: window.limit,
    period: window.pooled ? 'year' : 'month',
    periodStart: window.start,
    periodEnd: window.end,
    subscriptionEnd: sub.endsAt.getTime(),
    trialLimit,
  };
}

/** `getEntitlement` plus the subscription row it came from (undefined on the trial), for callers that decide something from it (the charge). */
export async function getEntitlementDetail(db: Db, userId: string, now: number, settings?: AppSettings): Promise<{ ent: Entitlement; current: SubscriptionWithPlan | undefined; timeZone: string }> {
  const s = settings ?? (await getAppSettings(db));
  // The owner can give one dentist a different free-trial limit than everyone else.
  // (the dentist's time zone rides on the same read: their reward week starts on Saturday 00:00 there)
  const [owner] = await db.select({ override: users.trialLimitOverride, tz: sql<string | null>`${timeZoneValueSql(users.id)}` }).from(users).where(eq(users.id, userId)).limit(1);
  const timeZone = zoneFromValue(owner?.tz);
  const trialLimit = owner?.override ?? s.trialCases;
  const current = await getCurrentSubscription(db, userId, now);
  if (!current) return { ent: trialEntitlement(s, owner?.override ?? null), current: undefined, timeZone };
  return { ent: entitlementOf(current, s, trialLimit, now), current, timeZone };
}

/**
 * What the user is currently entitled to: the plan of the subscription in force right now
 * (its features, its cases and the window they cover - see `allowanceWindow`: the monthly window anchored on the subscription
 * start, or the whole subscription for a yearly pool - and its end), otherwise the one-time free trial.
 * Queued renewals take over automatically once their start passes.
 */
export async function getEntitlement(db: Db, userId: string, now: number, settings?: AppSettings): Promise<Entitlement> {
  return (await getEntitlementDetail(db, userId, now, settings)).ent;
}
