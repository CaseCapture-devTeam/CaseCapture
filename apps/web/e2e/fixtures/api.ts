import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { SignJWT, importJWK, type JWK } from 'jose';
import type { AppConfigResponse, LicenceClaims } from '@casecapture/shared';
import { DEFAULT_ENGAGEMENT_SETTINGS, DEFAULT_GLOBAL_FEATURES, DEFAULT_SUPPORT_CHAT, PULSE_DEFAULT_MS } from '@casecapture/shared';

/**
 * What the app needs from the server to count as "signed in", built from the shared types. The licence card is signed with the
 * throw-away key that e2e/support/serve.mjs made and built into the app (its public half), exactly as the real server signs one.
 */

export const TEST_USER = {
  id: '00000000-0000-4000-8000-000000000e2e',
  name: 'Dr. E2E Tester',
  email: 'e2e@example.test',
  phone: '+201000000000',
  role: 'user' as const,
  emailVerified: true,
  createdAt: '2026-01-01T00:00:00.000Z',
};
/** Used by the sign-in form only; the mocked server accepts anything. Not a real credential. */
export const TEST_LOGIN = { identifier: TEST_USER.email, password: 'not-a-real-password-e2e' };

interface Keys {
  publicJwk: JWK;
  privateJwk: JWK;
}
let keys: Keys | null = null;
function loadKeys(): Keys {
  keys ??= JSON.parse(readFileSync(fileURLToPath(new URL('../.generated/keys.json', import.meta.url)), 'utf8')) as Keys;
  return keys;
}

export async function signLicence(over: Partial<Omit<LicenceClaims, 'iat' | 'exp'>> = {}): Promise<string> {
  const now = Date.now();
  const offlineUntil = now + 30 * 24 * 60 * 60 * 1000;
  const claims: Omit<LicenceClaims, 'iat' | 'exp'> = {
    v: 2,
    sub: TEST_USER.id,
    name: TEST_USER.name,
    plan: { id: 'e2e', name: 'E2E plan', billing: 'monthly' },
    features: { formats: ['pptx', 'pdf', 'html'], watermark: false, branding: true, driveBackup: false, templates: true },
    quota: { monthlyLimit: null, usedThisPeriod: 0, periodStart: now - 1000, periodEnd: now + 30 * 24 * 60 * 60 * 1000, bonusRemaining: 0, trialLimit: 3, trialUsed: 0, isTrial: false },
    subscriptionEnd: now + 30 * 24 * 60 * 60 * 1000,
    countRule: 'export',
    globalFeatures: DEFAULT_GLOBAL_FEATURES,
    offlineUntil,
    serverTime: now,
    ...over,
  };
  const key = await importJWK(loadKeys().privateJwk, 'EdDSA');
  return new SignJWT({ ...claims })
    .setProtectedHeader({ alg: 'EdDSA' })
    .setIssuer('casecapture')
    .setAudience('casecapture-app')
    .setIssuedAt()
    .setExpirationTime(Math.floor(offlineUntil / 1000))
    .sign(key);
}

export async function authPayload() {
  return { user: TEST_USER, accessToken: 'e2e-access-pass', licence: await signLicence() };
}

export function appConfig(): AppConfigResponse {
  return {
    registrationOpen: true,
    emailVerificationRequired: false,
    maintenance: { active: false, messageEn: '', messageAr: '' },
    support: { whatsapp: '', email: '', helpEn: '', helpAr: '', chat: DEFAULT_SUPPORT_CHAT },
    legalVersion: 1,
    globalFeatures: DEFAULT_GLOBAL_FEATURES,
    engagement: DEFAULT_ENGAGEMENT_SETTINGS,
    pulseEveryMs: PULSE_DEFAULT_MS,
    driveClientId: null,
    paymentsRead: false,
  };
}
