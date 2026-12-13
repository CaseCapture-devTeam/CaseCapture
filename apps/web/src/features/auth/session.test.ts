// @vitest-environment node
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { SignJWT, exportJWK, generateKeyPair } from 'jose';
import type { LicenceClaims } from '@casecapture/shared';
import { createSessionStore, type SessionDeps } from './session';
import { ApiError, type AuthPayload, type UserDto } from './api';
import { memoryMeta } from '@/test/memoryMeta';
import type { DeviceAccount } from '@/storage/metaDb';

const DAY = 24 * 60 * 60 * 1000;

let privateKey: CryptoKey;
let publicJwk: Awaited<ReturnType<typeof exportJWK>>;
let otherPublicJwk: Awaited<ReturnType<typeof exportJWK>>;

beforeAll(async () => {
  const pair = await generateKeyPair('EdDSA', { crv: 'Ed25519', extractable: true });
  privateKey = pair.privateKey;
  publicJwk = await exportJWK(pair.publicKey);
  otherPublicJwk = await exportJWK((await generateKeyPair('EdDSA', { crv: 'Ed25519', extractable: true })).publicKey);
});

/** Sign a licence card the way the server does. `offlineUntil` doubles as the card's own expiry. */
function licence(over: Partial<Pick<LicenceClaims, 'offlineUntil' | 'serverTime'>> = {}, sub = 'u1') {
  const now = Date.now();
  const offlineUntil = over.offlineUntil ?? now + 14 * DAY;
  const serverTime = over.serverTime ?? now;
  return new SignJWT({
    v: 2,
    name: 'Dr Mona',
    plan: { id: 'trial', name: 'Free trial', billing: null },
    features: { formats: ['pptx', 'pdf', 'html'], watermark: false, branding: true, driveBackup: false, templates: true },
    quota: { monthlyLimit: null, usedThisPeriod: 0, periodStart: 0, periodEnd: 0, bonusRemaining: 0, trialLimit: 3, trialUsed: 0, isTrial: true },
    subscriptionEnd: null,
    countRule: 'export',
    offlineUntil,
    serverTime,
  })
    .setProtectedHeader({ alg: 'EdDSA' })
    .setSubject(sub)
    .setIssuer('casecapture')
    .setAudience('casecapture-app')
    .setIssuedAt(Math.floor(serverTime / 1000))
    .setExpirationTime(Math.floor(offlineUntil / 1000))
    .sign(privateKey);
}

const user = (over: Partial<UserDto> = {}): UserDto => ({
  id: 'u1',
  name: 'Dr Mona',
  email: 'mona@example.com',
  phone: '+201012345678',
  role: 'user',
  emailVerified: false,
  createdAt: '2026-01-01T00:00:00.000Z',
  ...over,
});

const account = (licenceToken: string | null, over: Partial<DeviceAccount> = {}): DeviceAccount => ({
  userId: 'u1',
  name: 'Dr Mona',
  email: 'mona@example.com',
  phone: '+201012345678',
  role: 'user',
  emailVerified: false,
  licenceToken,
  lastServerTime: Date.now(),
  lastSignedInAt: Date.now(),
  ...over,
});

function setup(opts: { account?: DeviceAccount; jwk?: SessionDeps['publicJwk']; refresh?: SessionDeps['api']['refresh'] } = {}) {
  const meta = memoryMeta({ account: opts.account });
  const calls: string[] = [];
  const deps: SessionDeps = {
    meta,
    // By default the network is down, as in a clinic with no wifi.
    api: {
      login: vi.fn(),
      register: vi.fn(),
      logout: vi.fn(async () => undefined),
      refresh: opts.refresh ?? vi.fn(async () => Promise.reject(new ApiError(0, 'offline'))),
    },
    publicJwk: opts.jwk ?? publicJwk,
    now: () => Date.now(),
    openUserDb: vi.fn(async (id: string) => void calls.push(`open:${id}`)),
    claimLegacy: vi.fn(async (id: string) => void calls.push(`claim:${id}`)),
    closeUserDb: vi.fn(() => void calls.push('close')),
    setAccessToken: vi.fn(),
    wait: vi.fn(async () => undefined),
  };
  return { store: createSessionStore(deps), deps, meta, calls };
}

describe('session boot (offline-first)', () => {
  it('opens straight into the app on a valid stored licence, even with no internet', async () => {
    const { store, deps } = setup({ account: account(await licence()) });
    await store.getState().boot();
    const s = store.getState();
    expect(s.status).toBe('signedIn');
    expect(s.user?.id).toBe('u1');
    expect(s.licence?.plan.id).toBe('trial');
    expect(deps.openUserDb).toHaveBeenCalledWith('u1');
  });

  it('does not wait for the network: the app is open while the background refresh is still pending', async () => {
    let release!: (p: AuthPayload) => void;
    const refresh = vi.fn(() => new Promise<AuthPayload>((r) => (release = r)));
    const { store } = setup({ account: account(await licence()), refresh });
    await store.getState().boot();
    expect(store.getState().status).toBe('signedIn');
    expect(refresh).toHaveBeenCalledTimes(1);
    release(undefined as never);
  });

  it('locks when the offline window has run out', async () => {
    const past = Date.now() - DAY;
    const token = await licence({ offlineUntil: past, serverTime: past - 14 * DAY });
    const { store, deps } = setup({ account: account(token, { lastServerTime: past - 14 * DAY }) });
    await store.getState().boot();
    expect(store.getState().status).toBe('locked');
    expect(store.getState().lockReason).toBe('grace_expired');
    expect(deps.openUserDb).not.toHaveBeenCalled();
  });

  it('locks when the device clock was set back before the last server time', async () => {
    const future = Date.now() + 60 * 60 * 1000; // server time an hour "ahead" of this device's clock
    const token = await licence({ serverTime: future, offlineUntil: future + 14 * DAY });
    const { store, deps } = setup({ account: account(token, { lastServerTime: future }) });
    await store.getState().boot();
    expect(store.getState().status).toBe('locked');
    expect(store.getState().lockReason).toBe('clock_rollback');
    expect(deps.openUserDb).not.toHaveBeenCalled();
  });

  it('shows the login screen when nobody has signed in on this device', async () => {
    const { store } = setup();
    await store.getState().boot();
    expect(store.getState().status).toBe('signedOut');
    expect(store.getState().user).toBeNull();
  });

  it('shows the login screen after a "keep my data" log-out (account row kept, no licence)', async () => {
    const { store } = setup({ account: account(null) });
    await store.getState().boot();
    expect(store.getState().status).toBe('signedOut');
  });

  it('refuses a licence card signed by a different key and clears it', async () => {
    const { store, meta } = setup({ account: account(await licence()), jwk: otherPublicJwk });
    await store.getState().boot();
    expect(store.getState().status).toBe('signedOut');
    expect(meta.accounts.get('u1')?.licenceToken).toBeNull();
    expect(meta.current()).toBeNull();
  });
});

describe('session refresh', () => {
  it('updates the user and the stored licence when the background refresh succeeds', async () => {
    const fresh = await licence({ serverTime: Date.now() + 1000 });
    const refresh = vi.fn(async () => ({ user: user({ emailVerified: true }), accessToken: 'a', licence: fresh }));
    const { store, meta } = setup({ account: account(await licence()), refresh });
    await store.getState().boot();
    await vi.waitFor(() => expect(store.getState().user?.emailVerified).toBe(true));
    expect(store.getState().status).toBe('signedIn');
    expect(meta.accounts.get('u1')?.licenceToken).toBe(fresh);
    expect(meta.accounts.get('u1')?.emailVerified).toBe(true);
  });

  it('keeps working when the refresh fails because the network is down', async () => {
    const { store } = setup({ account: account(await licence()) });
    await store.getState().boot();
    await store.getState().refresh();
    expect(store.getState().status).toBe('signedIn');
    // ...and the "Offline" badge shows, because the server can't be reached.
    expect(store.getState().online).toBe(false);
  });

  it('signs out (keeping the data) when the server says the sign-in ended', async () => {
    const refresh = vi.fn(async () => Promise.reject(new ApiError(401, 'refresh_reused')));
    const { store, meta } = setup({ account: account(await licence()), refresh });
    await store.getState().boot();
    await vi.waitFor(() => expect(store.getState().status).toBe('signedOut'));
    expect(store.getState().notice).toBe('session_expired');
    expect(meta.accounts.get('u1')?.licenceToken).toBeNull();
  });

  it('looks again once before signing out: a first "ended" answer followed by success keeps the dentist signed in', async () => {
    const fresh = await licence();
    const refresh = vi
      .fn<SessionDeps['api']['refresh']>()
      .mockRejectedValueOnce(new ApiError(401, 'refresh_reused'))
      .mockResolvedValue({ user: user(), accessToken: 'a', licence: fresh });
    const { store, deps } = setup({ account: account(await licence()), refresh });
    await store.getState().boot();
    await vi.waitFor(() => expect(refresh).toHaveBeenCalledTimes(2));
    await new Promise((r) => setTimeout(r, 10));
    expect(deps.wait).toHaveBeenCalledWith(1500);
    expect(store.getState().status).toBe('signedIn');
    expect(store.getState().notice).toBeNull();
  });

  it('signs out only after the second "ended" answer', async () => {
    const refresh = vi.fn(async () => Promise.reject(new ApiError(401, 'invalid_refresh')));
    const { store } = setup({ account: account(await licence()), refresh });
    await store.getState().boot();
    await vi.waitFor(() => expect(store.getState().status).toBe('signedOut'));
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it('a suspended account is signed out at once, with no second look', async () => {
    const refresh = vi.fn(async () => Promise.reject(new ApiError(403, 'account_suspended')));
    const { store } = setup({ account: account(await licence()), refresh });
    await store.getState().boot();
    await vi.waitFor(() => expect(store.getState().status).toBe('signedOut'));
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('unlocks once a refresh brings a fresh licence', async () => {
    const past = Date.now() - DAY;
    const stale = await licence({ offlineUntil: past, serverTime: past - 14 * DAY });
    const fresh = await licence();
    const refresh = vi.fn(async () => ({ user: user(), accessToken: 'a', licence: fresh }));
    const { store, deps } = setup({ account: account(stale, { lastServerTime: past - 14 * DAY }), refresh });
    await store.getState().boot();
    expect(store.getState().status).toBe('locked');
    await store.getState().refresh();
    expect(store.getState().status).toBe('signedIn');
    expect(deps.openUserDb).toHaveBeenCalledWith('u1');
  });
});

describe('sign in and log out', () => {
  it('login stores the account, opens the private database, then claims pre-accounts data', async () => {
    const { store, deps, meta, calls } = setup();
    (deps.api.login as ReturnType<typeof vi.fn>).mockResolvedValue({ user: user(), accessToken: 'a', licence: await licence() });
    await store.getState().login('mona@example.com', 'secret-pass-1');
    expect(deps.api.login).toHaveBeenCalledWith('mona@example.com', 'secret-pass-1', true);
    expect(store.getState().status).toBe('signedIn');
    expect(meta.current()).toBe('u1');
    expect(meta.accounts.get('u1')?.licenceToken).toBeTruthy();
    expect(calls).toEqual(['open:u1', 'claim:u1']);
  });

  it('a licence that fails its signature check never signs anyone in', async () => {
    const { store, deps } = setup({ jwk: otherPublicJwk });
    (deps.api.login as ReturnType<typeof vi.fn>).mockResolvedValue({ user: user(), accessToken: 'a', licence: await licence() });
    await expect(store.getState().login('mona@example.com', 'secret-pass-1')).rejects.toMatchObject({ code: 'licence_invalid' });
    expect(store.getState().status).not.toBe('signedIn');
    expect(deps.openUserDb).not.toHaveBeenCalled();
  });

  it('log out always keeps the per-user database and account row, and clears only the tokens', async () => {
    const { store, deps, meta, calls } = setup({ account: account(await licence()) });
    await store.getState().boot();
    await store.getState().logout();
    expect(store.getState().status).toBe('signedOut');
    expect(deps.api.logout).toHaveBeenCalled();
    expect(meta.accounts.has('u1')).toBe(true);
    expect(meta.accounts.get('u1')?.licenceToken).toBeNull();
    expect(meta.current()).toBeNull();
    expect(deps.setAccessToken).toHaveBeenCalledWith(null);
    expect(calls).not.toContainEqual(expect.stringMatching(/^delete:/));
  });

  it('logging out works with no internet', async () => {
    const { store, deps } = setup({ account: account(await licence()) });
    (deps.api.logout as ReturnType<typeof vi.fn>).mockRejectedValue(new ApiError(0, 'offline'));
    await store.getState().boot();
    await store.getState().logout();
    expect(store.getState().status).toBe('signedOut');
  });
});
