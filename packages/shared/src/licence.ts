import { importJWK, jwtVerify, type JWK } from 'jose';

export interface LicenceClaims {
  sub: string;
  name: string;
  plan: {
    id: 'trial' | string;
    name: string;
  };
  limits: {
    cases: number | null;
  };
  used: {
    cases: number;
  };
  countRule: 'export' | 'create';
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
