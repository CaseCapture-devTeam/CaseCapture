import { describe, expect, it } from 'vitest';
import { generateKeyPair, exportJWK, SignJWT } from 'jose';
import { verifyLicence, licenceStatus, canCountCase, type LicenceClaims } from './licence.js';

const TRIAL_FIELDS = {
  v: 2 as const,
  plan: { id: 'trial', name: 'Free trial', billing: null },
  features: { formats: ['pptx', 'pdf', 'html'] as ('pptx' | 'pdf' | 'html')[], watermark: false, branding: true, driveBackup: false, templates: true },
  quota: { monthlyLimit: null, usedThisPeriod: 0, periodStart: 0, periodEnd: 0, bonusRemaining: 0, trialLimit: 3, trialUsed: 0, isTrial: true },
  subscriptionEnd: null,
};

async function makeKeys() {
  const { publicKey, privateKey } = await generateKeyPair('EdDSA', { crv: 'Ed25519', extractable: true });
  const publicJwk = await exportJWK(publicKey);
  const privateJwk = await exportJWK(privateKey);
  return { publicJwk, privateJwk, privateKey };
}

async function signLicence(privateKey: CryptoKey, overrides: Partial<Omit<LicenceClaims, 'iat' | 'exp'>> = {}) {
  const now = Date.now();
  const offlineUntil = now + 14 * 24 * 60 * 60 * 1000;
  const claims: Omit<LicenceClaims, 'iat' | 'exp'> = {
    sub: 'user-1',
    name: 'Dr Mona',
    ...TRIAL_FIELDS,
    countRule: 'export',
    offlineUntil,
    serverTime: now,
    ...overrides,
  };
  return new SignJWT({ ...claims })
    .setProtectedHeader({ alg: 'EdDSA' })
    .setIssuer('casecapture')
    .setAudience('casecapture-app')
    .setIssuedAt()
    .setExpirationTime(Math.floor(offlineUntil / 1000))
    .sign(privateKey);
}

describe('verifyLicence', () => {
  it('verifies a validly signed licence and returns its claims', async () => {
    const { publicJwk, privateKey } = await makeKeys();
    const token = await signLicence(privateKey);
    const claims = await verifyLicence(token, publicJwk);
    expect(claims.sub).toBe('user-1');
    expect(claims.plan.id).toBe('trial');
    expect(claims.quota.trialLimit).toBe(3);
    expect(claims.v).toBe(2);
  });

  it('rejects a tampered token', async () => {
    const { publicJwk, privateKey } = await makeKeys();
    const token = await signLicence(privateKey);
    const parts = token.split('.');
    // Flip a character in the payload segment to invalidate the signature.
    const tamperedPayload = parts[1].slice(0, -1) + (parts[1].at(-1) === 'A' ? 'B' : 'A');
    const tampered = [parts[0], tamperedPayload, parts[2]].join('.');
    await expect(verifyLicence(tampered, publicJwk)).rejects.toThrow();
  });

  it('rejects a token signed by a different key', async () => {
    const { privateKey } = await makeKeys();
    const { publicJwk: otherPublicJwk } = await makeKeys();
    const token = await signLicence(privateKey);
    await expect(verifyLicence(token, otherPublicJwk)).rejects.toThrow();
  });

  it('rejects a validly signed card with malformed claims', async () => {
    const { publicJwk, privateKey } = await makeKeys();
    const token = await signLicence(privateKey, { quota: { monthlyLimit: 'unlimited' } as unknown as LicenceClaims['quota'] });
    await expect(verifyLicence(token, publicJwk)).rejects.toThrow();
  });
});

describe('licenceStatus', () => {
  const base: LicenceClaims = {
    sub: 'user-1',
    name: 'Dr Mona',
    ...TRIAL_FIELDS,
    countRule: 'export',
    offlineUntil: 1_000_000,
    serverTime: 500_000,
    iat: 400,
    exp: 1000,
  };

  it('is ok when within the offline window and clock has not rolled back', () => {
    expect(licenceStatus(base, 600_000, 500_000)).toBe('ok');
  });

  it('is grace_expired once now passes offlineUntil', () => {
    expect(licenceStatus(base, 1_000_001, 500_000)).toBe('grace_expired');
  });

  it('is clock_rollback when now is well before the last known server time', () => {
    const lastServerTime = 600_000;
    const now = lastServerTime - 6 * 60 * 1000; // 6 minutes back, beyond the 5 min tolerance
    expect(licenceStatus(base, now, lastServerTime)).toBe('clock_rollback');
  });

  it('tolerates small clock drift under 5 minutes', () => {
    const lastServerTime = 600_000;
    const now = lastServerTime - 2 * 60 * 1000;
    expect(licenceStatus(base, now, lastServerTime)).toBe('ok');
  });
});

type Quota = LicenceClaims['quota'];
const q = (over: Partial<Quota>): Pick<LicenceClaims, 'quota'> => ({ quota: { ...TRIAL_FIELDS.quota, ...over } });

describe('canCountCase', () => {
  it('trial: allows until trialUsed + pending reaches trialLimit', () => {
    expect(canCountCase(q({ trialUsed: 1 }), 0, 0)).toEqual({ allowed: true, remaining: 2 });
    expect(canCountCase(q({ trialUsed: 1 }), 1, 0)).toEqual({ allowed: true, remaining: 1 });
    expect(canCountCase(q({ trialUsed: 1 }), 2, 0)).toEqual({ allowed: false, remaining: 0, reason: 'trial_exhausted' });
    expect(canCountCase(q({ trialUsed: 3 }), 0, 0).reason).toBe('trial_exhausted');
  });

  const plan = { isTrial: false, monthlyLimit: 20, periodStart: 1000, periodEnd: 2000 };

  it('plan: unlimited is always allowed with null remaining', () => {
    expect(canCountCase(q({ ...plan, monthlyLimit: null, usedThisPeriod: 999 }), 50, 1500)).toEqual({ allowed: true, remaining: null });
  });

  it('plan: allowed while used + pending < limit', () => {
    expect(canCountCase(q({ ...plan, usedThisPeriod: 18 }), 1, 1500)).toEqual({ allowed: true, remaining: 1 });
    expect(canCountCase(q({ ...plan, usedThisPeriod: 18 }), 2, 1500)).toEqual({ allowed: false, remaining: 0, reason: 'limit_reached' });
  });

  it('plan: bonus cases extend the limit', () => {
    expect(canCountCase(q({ ...plan, usedThisPeriod: 20, bonusRemaining: 5 }), 4, 1500)).toEqual({ allowed: true, remaining: 1 });
    expect(canCountCase(q({ ...plan, usedThisPeriod: 20, bonusRemaining: 5 }), 5, 1500).allowed).toBe(false);
  });

  it('a yearly pool reads like any other period: the limit is the pool and the period is the whole subscription', () => {
    const pool = { isTrial: false, monthlyLimit: 180, periodStart: 1000, periodEnd: 100_000, period: 'year' as const };
    expect(canCountCase(q({ ...pool, usedThisPeriod: 179 }), 0, 50_000)).toEqual({ allowed: true, remaining: 1 });
    expect(canCountCase(q({ ...pool, usedThisPeriod: 180 }), 0, 50_000)).toEqual({ allowed: false, remaining: 0, reason: 'limit_reached' });
    // no monthly reset: still used up long after a month would have rolled over; only the end of the subscription resets the count
    expect(canCountCase(q({ ...pool, usedThisPeriod: 180 }), 0, 99_999).allowed).toBe(false);
  });

  it('plan: an expired period counts as zero used', () => {
    expect(canCountCase(q({ ...plan, usedThisPeriod: 20 }), 0, 2001)).toEqual({ allowed: true, remaining: 20 });
    expect(canCountCase(q({ ...plan, usedThisPeriod: 20 }), 0, 2000).allowed).toBe(false);
  });
});
