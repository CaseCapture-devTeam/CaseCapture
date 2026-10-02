import { importJWK, jwtVerify, type JWK } from 'jose';
import type { QuotaPeriod } from './billing.js';
import type { GlobalFeatures } from './settings.js';
import type { LevelInfo } from './wallet.js';

export type LicenceFormat = 'pptx' | 'pdf' | 'html';

export interface LicenceClaims {
  v: 2;
  sub: string;
  name: string;
  plan: {
    id: 'trial' | string;
    name: string;
    billing: 'monthly' | 'yearly' | null;
  };
  features: {
    formats: LicenceFormat[];
    watermark: boolean;
    branding: boolean;
    driveBackup: boolean;
    templates: boolean;
  };
  quota: {
    /** Cases per period; null = unlimited. For the trial this is null (use trialLimit). For `period: 'year'` it is the whole year's pool. */
    monthlyLimit: number | null;
    usedThisPeriod: number;
    /** ms epoch; 0 for the trial. */
    periodStart: number;
    /** ms epoch; 0 for the trial. For `period: 'year'` it is the end of the subscription. */
    periodEnd: number;
    /**
     * What the period is: 'month' = the plan's cases reset every month (also the trial); 'year' = a yearly pool, one allowance for the
     * whole subscription with no monthly reset. Missing on older cards = 'month'. Old apps ignore it and read the numbers as before.
     */
    period?: QuotaPeriod;
    /** Extra-pack cases still available (never expire). */
    bonusRemaining: number;
    trialLimit: number;
    trialUsed: number;
    isTrial: boolean;
  };
  /** ms epoch when the current subscription ends; null on the trial. */
  subscriptionEnd: number | null;
  countRule: 'export' | 'create';
  /** Owner's global kill switches; a feature that is off here is off for everyone. Missing on older cards = all on. */
  globalFeatures?: GlobalFeatures;
  /** Pay-as-you-go wallet at signing time (missing on older cards = no wallet). Piasters; `balance` can be negative. */
  wallet?: { balance: number; pricePerCase: number; enabled: boolean };
  /** Loyalty level at signing time (missing when levels are off or on older cards). */
  level?: LevelInfo;
  /** Reuse-guard settings the device applies (missing on older cards). */
  credits?: { freeWindowDays: number; photoChangeThresholdPct: number };
  /** Latest published content version at signing time (missing on older cards). */
  contentVersion?: number;
  /** ms epoch: how long the app may keep working offline before this licence goes stale. */
  offlineUntil: number;
  /** ms epoch: server clock at signing time, used to detect a rolled-back device clock. */
  serverTime: number;
  iat: number;
  exp: number;
}

const ISSUER = 'casecapture';
const AUDIENCE = 'casecapture-app';

/** Verify a signed licence card JWT (EdDSA/Ed25519) and return its claims. */
export async function verifyLicence(token: string, publicJwk: JWK): Promise<LicenceClaims> {
  const key = await importJWK(publicJwk, 'EdDSA');
  const { payload } = await jwtVerify(token, key, {
    issuer: ISSUER,
    audience: AUDIENCE,
  });
  return payload as unknown as LicenceClaims;
}

export type LicenceStatus = 'ok' | 'grace_expired' | 'clock_rollback';

const CLOCK_ROLLBACK_TOLERANCE_MS = 5 * 60 * 1000;

/**
 * Decide whether a previously-verified licence is still usable offline.
 * `now` is the device's current clock; `lastServerTime` is the most recent
 * `serverTime` this device has observed (persisted locally), used to catch a
 * clock that has been set backwards.
 */
export function licenceStatus(claims: LicenceClaims, now: number, lastServerTime: number): LicenceStatus {
  if (now < lastServerTime - CLOCK_ROLLBACK_TOLERANCE_MS) {
    return 'clock_rollback';
  }
  if (now > claims.offlineUntil) {
    return 'grace_expired';
  }
  return 'ok';
}

export interface CanCountResult {
  allowed: boolean;
  /** Cases that can still be counted (after `pendingLocal`); null = unlimited. */
  remaining: number | null;
  reason?: 'trial_exhausted' | 'limit_reached';
}

/**
 * Decide whether one more (not yet counted) case may be counted against the licence.
 * `pendingLocal` = cases this device has already counted but the server has not yet
 * seen in a licence. Trial: trialUsed + pending < trialLimit. Plan: an expired period
 * counts as 0 used; allowed if unlimited or used + pending < monthlyLimit + bonusRemaining.
 */
export function canCountCase(claims: Pick<LicenceClaims, 'quota'>, pendingLocal: number, now: number): CanCountResult {
  const q = claims.quota;
  const pending = Math.max(0, pendingLocal);
  if (q.isTrial) {
    const remaining = Math.max(0, q.trialLimit - q.trialUsed - pending);
    return remaining > 0 ? { allowed: true, remaining } : { allowed: false, remaining: 0, reason: 'trial_exhausted' };
  }
  if (q.monthlyLimit === null) return { allowed: true, remaining: null };
  const used = now > q.periodEnd ? 0 : q.usedThisPeriod;
  const remaining = Math.max(0, q.monthlyLimit + q.bonusRemaining - used - pending);
  return remaining > 0 ? { allowed: true, remaining } : { allowed: false, remaining: 0, reason: 'limit_reached' };
}
