import { describe, expect, it } from 'vitest';
import { generateKeyPair, exportJWK, SignJWT } from 'jose';
import { verifyLicence, licenceStatus, type LicenceClaims } from './licence.js';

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
    plan: { id: 'trial', name: 'Free trial' },
    limits: { cases: 3 },
    used: { cases: 0 },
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
    expect(claims.limits.cases).toBe(3);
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
});

describe('licenceStatus', () => {
  const base: LicenceClaims = {
    sub: 'user-1',
    name: 'Dr Mona',
    plan: { id: 'trial', name: 'Free trial' },
    limits: { cases: 3 },
    used: { cases: 0 },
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
