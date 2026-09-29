import type { LicenceClaims } from '@casecapture/shared';
import type { Db } from '../db/client.js';
import { getAppSettings, type AppSettings } from './settings.js';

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
export function trialEntitlement(settings: AppSettings): Entitlement {
  return {
    isTrial: true,
    plan: { id: 'trial', name: 'Free trial', billing: null },
    features: settings.trialFeatures,
    monthlyLimit: null,
    periodStart: 0,
    periodEnd: 0,
    subscriptionEnd: null,
    trialLimit: settings.trialCases,
  };
}

/**
 * What the user is currently entitled to.
 *
 * Branch 5 (subscriptions) plugs in here: look up the user's active subscription and,
 * when one exists, return a plan entitlement (plan id/name/billing, plan features,
 * cases per month, `monthlyPeriod(subscription.start, now)` as period, subscription end).
 * Until then everyone is on the trial.
 */
export async function getEntitlement(db: Db, _userId: string, _now: number, settings?: AppSettings): Promise<Entitlement> {
  const s = settings ?? (await getAppSettings(db));
  return trialEntitlement(s);
}
