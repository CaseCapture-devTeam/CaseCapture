// @vitest-environment node
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { SignJWT, exportJWK, generateKeyPair } from 'jose';
import { createSessionStore, type SessionDeps } from './session';
import { resetNativeEd25519Probe } from '@casecapture/shared';
import { ApiError } from './api';
import { memoryMeta } from '@/test/memoryMeta';
import type { DeviceAccount } from '@/storage/metaDb';

const DAY = 24 * 60 * 60 * 1000;
let privateKey: CryptoKey;
let publicJwk: Awaited<ReturnType<typeof exportJWK>>;

beforeAll(async () => {
  const pair = await generateKeyPair('EdDSA', { crv: 'Ed25519', extractable: true });
  privateKey = pair.privateKey;
  publicJwk = await exportJWK(pair.publicKey);
});

/** A version 2 licence card as the server signs it. */
function card(over: { trialUsed?: number; serverTime?: number; sub?: string } = {}) {
  const serverTime = over.serverTime ?? Date.now();
  const offlineUntil = serverTime + 14 * DAY;
  return new SignJWT({
    v: 2,
    name: 'Dr Mona',
    plan: { id: 'trial', name: 'Free trial', billing: null },
    features: { formats: ['pptx'], watermark: true, branding: false, driveBackup: false, templates: false },
    quota: { monthlyLimit: null, usedThisPeriod: 0, periodStart: 0, periodEnd: 0, bonusRemaining: 0, trialLimit: 3, trialUsed: over.trialUsed ?? 0, isTrial: true },
    subscriptionEnd: null,
    countRule: 'export',
    offlineUntil,
    serverTime,
  })
    .setProtectedHeader({ alg: 'EdDSA' })
    .setSubject(over.sub ?? 'u1')
    .setIssuer('casecapture')
    .setAudience('casecapture-app')
    .setIssuedAt(Math.floor(serverTime / 1000))
    .setExpirationTime(Math.floor(offlineUntil / 1000))
    .sign(privateKey);
}

const account = (licenceToken: string | null): DeviceAccount => ({
  userId: 'u1',
  name: 'Dr Mona',
  email: 'mona@example.com',
  phone: '+201012345678',
  role: 'user',
  emailVerified: true,
  licenceToken,
  lastServerTime: Date.now() - 1000,
  lastSignedInAt: Date.now(),
});

async function signedIn(token: string) {
  const meta = memoryMeta({ account: account(token) });
  const deps: SessionDeps = {
    meta,
    api: { login: vi.fn(), register: vi.fn(), logout: vi.fn(async () => undefined), refresh: vi.fn(async () => Promise.reject(new ApiError(0, 'offline'))) },
    publicJwk,
    now: () => Date.now(),
    openUserDb: vi.fn(async () => undefined),
    claimLegacy: vi.fn(async () => undefined),
    closeUserDb: vi.fn(),
    setAccessToken: vi.fn(),
  };
  const store = createSessionStore(deps);
  await store.getState().boot();
  return { store, meta };
}

describe('applyLicence()', () => {
  it('verifies a fresh card, updates the claims and stores it for offline use', async () => {
    const { store, meta } = await signedIn(await card({ trialUsed: 0, serverTime: Date.now() - 5000 }));
    expect(store.getState().status).toBe('signedIn');
    expect(store.getState().licence?.quota.trialUsed).toBe(0);

    const fresh = await card({ trialUsed: 2 });
    await store.getState().applyLicence(fresh);
    expect(store.getState().licence?.quota.trialUsed).toBe(2);
    expect(store.getState().status).toBe('signedIn');
    const saved = await meta.getAccount('u1');
    expect(saved?.licenceToken).toBe(fresh);
    expect(saved?.lastServerTime).toBeGreaterThan(Date.now() - 2000);
  });

  it('ignores a card with a bad signature, someone else’s card, and an older answer arriving late', async () => {
    const original = await card({ trialUsed: 1 });
    const { store, meta } = await signedIn(original);

    await store.getState().applyLicence('not.a.jwt');
    await store.getState().applyLicence(await card({ sub: 'someone-else', trialUsed: 3 }));
    await store.getState().applyLicence(await card({ trialUsed: 3, serverTime: Date.now() - 60 * 60 * 1000 }));
    expect(store.getState().licence?.quota.trialUsed).toBe(1);
    expect((await meta.getAccount('u1'))?.licenceToken).toBe(original);
  });

  it('locks the app when the fresh card shows the device clock was set back (same rule as sign-in)', async () => {
    const { store } = await signedIn(await card({ serverTime: Date.now() - 1000 }));
    // a card stamped a day in the future: the local clock is behind the server clock
    await store.getState().applyLicence(await card({ serverTime: Date.now() + DAY }));
    expect(store.getState().status).toBe('locked');
    expect(store.getState().lockReason).toBe('clock_rollback');
  });

  it('does nothing when nobody is signed in', async () => {
    const meta = memoryMeta();
    const store = createSessionStore({
      meta,
      api: { login: vi.fn(), register: vi.fn(), logout: vi.fn(), refresh: vi.fn() },
      publicJwk,
      now: () => Date.now(),
      openUserDb: vi.fn(),
      claimLegacy: vi.fn(),
      closeUserDb: vi.fn(),
      setAccessToken: vi.fn(),
    });
    await store.getState().applyLicence(await card());
    expect(store.getState().licence).toBeNull();
    expect(meta.accounts.size).toBe(0);
  });
});

describe('on a device whose browser has no Ed25519 (iPhone / iPad before iOS 17)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    resetNativeEd25519Probe();
  });

  /** Make WebCrypto refuse Ed25519 the way old Safari does. */
  function oldBrowser() {
    const real = crypto.subtle.importKey.bind(crypto.subtle) as (...a: unknown[]) => Promise<CryptoKey>;
    vi.spyOn(crypto.subtle, 'importKey').mockImplementation(((format: string, data: unknown, algorithm: { name?: string } | string, ...rest: unknown[]) => {
      if ((typeof algorithm === 'string' ? algorithm : algorithm?.name) === 'Ed25519') return Promise.reject(new DOMException('Unrecognized name.', 'NotSupportedError'));
      return real(format, data, algorithm, ...rest);
    }) as typeof crypto.subtle.importKey);
    resetNativeEd25519Probe();
  }

  it('still signs the dentist in from the stored card', async () => {
    const token = await card({ serverTime: Date.now() - 5000 });
    oldBrowser();
    const { store } = await signedIn(token);
    expect(store.getState().status).toBe('signedIn');
    expect(store.getState().licence?.sub).toBe('u1');
  });

  it('still tells a stale card ("connect to continue") from a forged one (signed out)', async () => {
    const stale = await card({ serverTime: Date.now() - 20 * DAY });
    const [h, p, sig] = (await card({ serverTime: Date.now() - 5000 })).split('.');
    const forged = [h, p, sig.slice(0, 10) + (sig[10] === 'A' ? 'B' : 'A') + sig.slice(11)].join('.');
    oldBrowser();
    const a = await signedIn(stale);
    expect(a.store.getState().status).toBe('locked');
    expect(a.store.getState().lockReason).toBe('grace_expired');
    const b = await signedIn(forged);
    expect(b.store.getState().status).toBe('signedOut');
  });
});

