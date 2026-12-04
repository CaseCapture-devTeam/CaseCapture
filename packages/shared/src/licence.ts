import { importJWK, jwtVerify, type JWK } from 'jose';
import { z } from 'zod';
import type { QuotaPeriod } from './billing.js';
import { licenceRewardsSchema, type LicenceRewards } from './rewards.js';
import { globalFeaturesSchema, LEVEL_IDS, type GlobalFeatures } from './settings.js';
import type { LevelInfo } from './levels.js';
import type { LicenceFormat } from './formats.js';

export type { LicenceFormat } from './formats.js';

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
  /** Weekly goal, streak and recent gifts at signing time (missing on older cards and while the server does not send it; old apps ignore it). */
  rewards?: LicenceRewards;
  /** Reuse-guard settings the device applies (missing on older cards). */
  credits?: { freeWindowDays: number; photoChangeThresholdPct: number };
  /** The free first patient pages: how many the owner gives every dentist and how many of them this dentist still has (missing on older cards). */
  patientPages?: { free: number; freeLeft: number };
  /** The free first team cases: how many the owner gives every dentist and how many of them this dentist still has (missing on older cards). */
  teamCases?: { free: number; freeLeft: number };
  /** The free first case videos: how many the owner gives every dentist and how many of them this dentist still has (missing on older cards). */
  videos?: { free: number; freeLeft: number };
  /** Latest published content version at signing time (missing on older cards). */
  contentVersion?: number;
  /** ms epoch: how long the app may keep working offline before this licence goes stale. */
  offlineUntil: number;
  /** ms epoch: server clock at signing time, used to detect a rolled-back device clock. */
  serverTime: number;
  iat: number;
  exp: number;
}

const licenceFormatSchema = z.enum(['pptx', 'pdf', 'html']);

const licenceClaimsSchema = z.object({
  v: z.literal(2),
  sub: z.string(),
  name: z.string(),
  plan: z.object({
    id: z.string(),
    name: z.string(),
    billing: z.enum(['monthly', 'yearly']).nullable(),
  }),
  features: z.object({
    formats: z.array(licenceFormatSchema),
    watermark: z.boolean(),
    branding: z.boolean(),
    driveBackup: z.boolean(),
    templates: z.boolean(),
  }),
  quota: z.object({
    monthlyLimit: z.number().nullable(),
    usedThisPeriod: z.number(),
    periodStart: z.number(),
    periodEnd: z.number(),
    period: z.enum(['month', 'year']).optional(),
    bonusRemaining: z.number(),
    trialLimit: z.number(),
    trialUsed: z.number(),
    isTrial: z.boolean(),
  }),
  subscriptionEnd: z.number().nullable(),
  countRule: z.enum(['export', 'create']),
  globalFeatures: globalFeaturesSchema.optional(),
  wallet: z
    .object({
      balance: z.number().int(),
      pricePerCase: z.number().int(),
      enabled: z.boolean(),
    })
    .optional(),
  level: z
    .object({
      id: z.enum(LEVEL_IDS),
      name: z.object({ en: z.string(), ar: z.string() }),
      cases: z.number().int(),
      next: z.object({ id: z.enum(LEVEL_IDS), name: z.object({ en: z.string(), ar: z.string() }), minCases: z.number().int(), giftCredits: z.number().int() }).nullable(),
    })
    .optional(),
  rewards: licenceRewardsSchema.optional(),
  credits: z
    .object({
      freeWindowDays: z.number(),
      photoChangeThresholdPct: z.number(),
    })
    .optional(),
  patientPages: z
    .object({
      free: z.number(),
      freeLeft: z.number(),
    })
    .optional(),
  teamCases: z
    .object({
      free: z.number(),
      freeLeft: z.number(),
    })
    .optional(),
  videos: z
    .object({
      free: z.number(),
      freeLeft: z.number(),
    })
    .optional(),
  contentVersion: z.number().optional(),
  offlineUntil: z.number(),
  serverTime: z.number(),
  iat: z.number(),
  exp: z.number(),
  iss: z.string().optional(),
  aud: z.string().or(z.array(z.string())).optional(),
});

const ISSUER = 'casecapture';
const AUDIENCE = 'casecapture-app';

// RFC 8032 section 7.1 test vector 2 (public key, message 0x72, signature): used once to ask "can this device do Ed25519 itself?".
const PROBE_KEY = hex('3d4017c3e843895a92b70aa74d1b7ebc9c982ccf2ec4968cc0cd55f12af4660c');
const PROBE_MESSAGE = hex('72');
const PROBE_SIGNATURE = hex('92a009a9f0d4cab8720e820b5f642540a2b27b5416503f8fb3762223ebdb69da085ac1e43e15996e458f3613d0f11d8c387b2eaeb4302aeeb00d291612bb0c00');

function hex(value: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(value.match(/../g) ?? [], (byte) => parseInt(byte, 16));
}

let nativeEd25519: Promise<boolean> | undefined;

/**
 * Does this device's WebCrypto verify Ed25519? Asked once (a known-good signature must verify), then remembered.
 * Safari / iOS before 17, Firefox before 129 and older Chrome / Android WebViews say no.
 */
export function hasNativeEd25519(): Promise<boolean> {
  nativeEd25519 ??= (async () => {
    try {
      const subtle = globalThis.crypto?.subtle;
      if (!subtle) return false;
      const key = await subtle.importKey('raw', PROBE_KEY, { name: 'Ed25519' }, false, ['verify']);
      return (await subtle.verify({ name: 'Ed25519' }, key, PROBE_SIGNATURE, PROBE_MESSAGE)) === true;
    } catch {
      return false;
    }
  })();
  return nativeEd25519;
}

/** For tests only: forget the remembered answer of {@link hasNativeEd25519}. */
export function resetNativeEd25519Probe(): void {
  nativeEd25519 = undefined;
}

/** The platform said "I cannot do this" (as opposed to "this signature is wrong"). */
function isUnsupportedByPlatform(e: unknown): boolean {
  const err = e as { name?: unknown; code?: unknown } | null;
  return err?.name === 'NotSupportedError' || err?.code === 'ERR_JOSE_NOT_SUPPORTED';
}

async function verifyNative(token: string, publicJwk: JWK): Promise<LicenceClaims> {
  const key = await importJWK(publicJwk, 'EdDSA');
  const { payload } = await jwtVerify(token, key, { issuer: ISSUER, audience: AUDIENCE });
  return licenceClaimsSchema.parse(payload);
}

async function verifyPureJs(token: string, publicJwk: JWK): Promise<LicenceClaims> {
  // Loaded only now, only on devices without native Ed25519 (a separate download).
  const { verifyJwtWithPureJs } = await import('./licenceFallback.js');
  return licenceClaimsSchema.parse(await verifyJwtWithPureJs(token, publicJwk, { issuer: ISSUER, audience: AUDIENCE }));
}

/**
 * Verify a signed licence card JWT (EdDSA/Ed25519) and return its claims.
 * The browser's own WebCrypto is used where it can do Ed25519. Where it cannot (older iPhones and iPads, older Safari / Firefox /
 * Android WebViews) the same check runs in plain JavaScript instead. A card whose signature is wrong is rejected on both paths:
 * only "this device cannot do Ed25519" switches path, never "the signature did not match".
 */
export async function verifyLicence(token: string, publicJwk: JWK): Promise<LicenceClaims> {
  if (!(await hasNativeEd25519())) return verifyPureJs(token, publicJwk);
  try {
    return await verifyNative(token, publicJwk);
  } catch (e) {
    // Safety net: the probe said yes but this key or format is refused. The pure-JS check is complete on its own, so it is safe.
    if (isUnsupportedByPlatform(e)) return verifyPureJs(token, publicJwk);
    throw e;
  }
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
