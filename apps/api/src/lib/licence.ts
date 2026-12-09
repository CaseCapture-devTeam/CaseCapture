import { importJWK, SignJWT } from 'jose';
import type { LicenceClaims } from '@casecapture/shared';
import type { Config } from '../config.js';
import type { Db } from '../db/client.js';
import { getAppSettings } from '../services/settings.js';
import { getEngagementSettings, getGlobalFeatures } from '../services/consoleSettings.js';
import { getEntitlementDetail } from '../services/entitlement.js';
import { getCreditsSettings } from '../services/consoleSettings.js';
import { levelInfoOf } from '../services/levels.js';
import { getRewardsSnapshot } from '../services/rewards.js';
import { getUsage } from '../services/usage.js';
import { currentContentVersion } from '../services/content.js';

export interface LicenceUser {
  id: string;
  name: string;
}

const ISSUER = 'casecapture';
const AUDIENCE = 'casecapture-app';
const DAY_MS = 24 * 60 * 60 * 1000;

/** Sign a fresh licence card (v2) JWT (EdDSA) for a user from their entitlement, usage and app_settings. */
export async function issueLicence(config: Config, db: Db, user: LicenceUser, now: number): Promise<string> {
  if (!config.LICENCE_PRIVATE_JWK) {
    throw new Error('LICENCE_PRIVATE_JWK is not configured');
  }
  const settings = await getAppSettings(db);
  const { ent, timeZone } = await getEntitlementDetail(db, user.id, now, settings);
  const usage = await getUsage(db, user.id, ent);
  const globalFeatures = await getGlobalFeatures(db);
  const credits = await getCreditsSettings(db);
  // The balance, the loyalty level and the rewards (streak, weekly goal, gifts) come from ONE batched read, not one call each.
  const engagement = await getEngagementSettings(db);
  const snapshot = await getRewardsSnapshot(db, user.id, { now, pricePerCase: credits.pricePerCase, timeZone });
  const walletBalance = snapshot.balance;
  const level = levelInfoOf(engagement.levels, snapshot.levelCases);
  const offlineUntil = now + settings.offlineGraceDays * DAY_MS;

  const claims: Omit<LicenceClaims, 'sub' | 'iat' | 'exp'> = {
    v: 2,
    name: user.name,
    plan: ent.plan,
    features: ent.features,
    quota: {
      monthlyLimit: ent.monthlyLimit,
      usedThisPeriod: usage.usedThisPeriod,
      periodStart: ent.periodStart,
      periodEnd: ent.periodEnd,
      // 'year' = a yearly pool (limit = the pool, the period = the whole subscription). Old apps ignore this field and read the numbers as before.
      period: ent.period,
      bonusRemaining: usage.bonusRemaining,
      trialLimit: ent.trialLimit,
      trialUsed: usage.trialUsed,
      isTrial: ent.isTrial,
    },
    subscriptionEnd: ent.subscriptionEnd,
    countRule: settings.countRule,
    globalFeatures,
    // Pay-as-you-go wallet and the reuse-guard settings (older apps ignore both).
    wallet: { balance: walletBalance, pricePerCase: credits.pricePerCase, enabled: credits.enabled },
    credits: { freeWindowDays: credits.freeWindowDays, photoChangeThresholdPct: credits.photoChangeThresholdPct },
    ...(level ? { level } : {}),
    // Streak, weekly goal and gift history for the Rewards box (older apps ignore it; the app falls back to what it had when it is missing).
    rewards: snapshot.rewards,
    // The free first patient pages (older apps ignore it).
    patientPages: snapshot.patientPages,
    // The free first team cases, cases shared with colleagues (older apps ignore it).
    teamCases: snapshot.teamCases,
    // The free first case videos (older apps ignore it).
    videos: snapshot.videos,
    contentVersion: await currentContentVersion(db),
    offlineUntil,
    serverTime: now,
  };

  const privateKey = await importJWK(config.LICENCE_PRIVATE_JWK, 'EdDSA');
  return new SignJWT({ ...claims })
    .setProtectedHeader({ alg: 'EdDSA' })
    .setSubject(user.id)
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setIssuedAt(Math.floor(now / 1000))
    .setExpirationTime(Math.floor(offlineUntil / 1000))
    .sign(privateKey);
}
