import { importJWK, SignJWT } from 'jose';
import type { Config } from '../config.js';
import type { Db } from '../db/client.js';
import { getAppSettings } from '../services/settings.js';
import { getUsage } from '../services/usage.js';

export interface LicenceUser {
  id: string;
  name: string;
}

const ISSUER = 'casecapture';
const AUDIENCE = 'casecapture-app';
const DAY_MS = 24 * 60 * 60 * 1000;

/** Sign a fresh licence card JWT (EdDSA) for a user, using current app_settings. */
export async function issueLicence(config: Config, db: Db, user: LicenceUser, now: number): Promise<string> {
  if (!config.LICENCE_PRIVATE_JWK) {
    throw new Error('LICENCE_PRIVATE_JWK is not configured');
  }
  const settings = await getAppSettings(db);
  const usage = await getUsage(user.id);
  const offlineUntil = now + settings.offlineGraceDays * DAY_MS;

  const privateKey = await importJWK(config.LICENCE_PRIVATE_JWK, 'EdDSA');
  return new SignJWT({
    name: user.name,
    plan: { id: 'trial', name: 'Free trial' },
    limits: { cases: settings.trialCases },
    used: usage,
    countRule: settings.countRule,
    offlineUntil,
    serverTime: now,
  })
    .setProtectedHeader({ alg: 'EdDSA' })
    .setSubject(user.id)
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setIssuedAt(Math.floor(now / 1000))
    .setExpirationTime(Math.floor(offlineUntil / 1000))
    .sign(privateKey);
}
