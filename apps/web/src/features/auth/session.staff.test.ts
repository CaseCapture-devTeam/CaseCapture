// @vitest-environment node
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { SignJWT, exportJWK, generateKeyPair } from 'jose';
import { createSessionStore, type SessionDeps } from './session';
import { ApiError, type AuthPayload, type LoginResult, type UserDto } from './api';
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

function licence(sub = 'staff1') {
  const now = Date.now();
  return new SignJWT({
    v: 2,
    name: 'Owner',
    plan: { id: 'trial', name: 'Free trial', billing: null },
    features: { formats: ['pptx', 'pdf', 'html'], watermark: false, branding: true, driveBackup: false, templates: true },
    quota: { monthlyLimit: null, usedThisPeriod: 0, periodStart: 0, periodEnd: 0, bonusRemaining: 0, trialLimit: 3, trialUsed: 0, isTrial: true },
    subscriptionEnd: null,
    countRule: 'export',
    offlineUntil: now + 14 * DAY,
    serverTime: now,
  })
    .setProtectedHeader({ alg: 'EdDSA' })
    .setSubject(sub)
    .setIssuer('casecapture')
    .setAudience('casecapture-app')
    .setIssuedAt(Math.floor(now / 1000))
    .setExpirationTime(Math.floor((now + 14 * DAY) / 1000))
    .sign(privateKey);
}

const owner = (over: Partial<UserDto> = {}): UserDto => ({
  id: 'staff1',
  name: 'Owner',
  email: 'owner@example.com',
  phone: '+201012345678',
  role: 'owner',
  emailVerified: true,
  createdAt: '2026-01-01T00:00:00.000Z',
  ...over,
});

async function payload(over: Partial<AuthPayload> = {}): Promise<AuthPayload> {
  return { user: owner(), accessToken: 'token', licence: await licence(), ...over };
}

function setup(opts: { login?: () => Promise<LoginResult>; mfa?: SessionDeps['api']['mfa']; account?: DeviceAccount } = {}) {
  const meta = memoryMeta({ account: opts.account });
  const deps: SessionDeps = {
    meta,
    api: {
      login: vi.fn(opts.login ?? (async () => payload())),
      register: vi.fn(),
      logout: vi.fn(async () => undefined),
      refresh: vi.fn(async () => Promise.reject(new ApiError(0, 'offline'))),
      mfa: opts.mfa,
    },
    publicJwk,
    now: () => Date.now(),
    openUserDb: vi.fn(async () => undefined),
    claimLegacy: vi.fn(async () => undefined),
    closeUserDb: vi.fn(),
    setAccessToken: vi.fn(),
  };
  return { store: createSessionStore(deps), deps, meta };
}

describe('staff sign-in with two-step login', () => {
  it('after the password, an account with two-step login is NOT signed in: it is asked for the code', async () => {
    const { store, deps } = setup({ login: async () => ({ mfaRequired: true, mfaToken: 'step-one' }) });
    await store.getState().boot();
    const outcome = await store.getState().login('owner@example.com', 'secret-password');
    expect(outcome).toEqual({ kind: 'mfa', mfaToken: 'step-one', remember: true });
    expect(store.getState().status).toBe('signedOut');
    expect(store.getState().user).toBeNull();
    expect(deps.openUserDb).not.toHaveBeenCalled();
  });

  it('the right code finishes the sign-in and opens the account', async () => {
    const mfa = vi.fn(async () => payload());
    const { store, deps } = setup({ login: async () => ({ mfaRequired: true, mfaToken: 'step-one' }), mfa });
    await store.getState().boot();
    const outcome = await store.getState().login('owner@example.com', 'secret-password');
    if (outcome.kind !== 'mfa') throw new Error('expected the code step');
    await store.getState().completeMfa(outcome.mfaToken, { code: '123456' });
    expect(mfa).toHaveBeenCalledWith('step-one', { code: '123456' });
    expect(store.getState().status).toBe('signedIn');
    expect(store.getState().user?.role).toBe('owner');
    expect(deps.openUserDb).toHaveBeenCalledWith('staff1');
  });

  it('passes the remember choice through the two-step flow', async () => {
    const mfa = vi.fn(async () => payload());
    const { store, meta } = setup({ login: async () => ({ mfaRequired: true, mfaToken: 'step-one' }), mfa });
    await store.getState().boot();
    const outcome = await store.getState().login('owner@example.com', 'secret-password', false);
    expect(outcome).toEqual({ kind: 'mfa', mfaToken: 'step-one', remember: false });
    if (outcome.kind !== 'mfa') throw new Error('expected the code step');
    await store.getState().completeMfa(outcome.mfaToken, { code: '123456' }, false);
    const acc = await meta.getAccount('staff1');
    expect(acc?.rememberMe).toBe(false);
  });

  it('a recovery code is passed on as a recovery code', async () => {
    const mfa = vi.fn(async () => payload());
    const { store } = setup({ mfa });
    await store.getState().boot();
    await store.getState().completeMfa('step-one', { recoveryCode: 'abcde-fghij' });
    expect(mfa).toHaveBeenCalledWith('step-one', { recoveryCode: 'abcde-fghij' });
  });

  it('a wrong code stays on the code step (the error reaches the screen, nobody is signed in)', async () => {
    const mfa = vi.fn(async () => Promise.reject(new ApiError(401, 'invalid_mfa_code')));
    const { store } = setup({ mfa });
    await store.getState().boot();
    await expect(store.getState().completeMfa('step-one', { code: '000000' })).rejects.toMatchObject({ code: 'invalid_mfa_code' });
    expect(store.getState().status).toBe('signedOut');
  });

  it('remembers that the console still needs two-step set-up, and forgets it once the server stops saying so', async () => {
    const { store } = setup({ login: async () => payload({ mfaSetupRequired: true }) });
    await store.getState().boot();
    await store.getState().login('owner@example.com', 'secret-password');
    expect(store.getState().mfaSetupRequired).toBe(true);
    await store.getState().adopt(await payload());
    expect(store.getState().mfaSetupRequired).toBe(false);
  });

  it('a normal dentist login is unaffected', async () => {
    const { store } = setup({ login: async () => payload({ user: owner({ role: 'user' }) }) });
    await store.getState().boot();
    expect(await store.getState().login('owner@example.com', 'secret-password')).toEqual({ kind: 'done' });
    expect(store.getState().mfaSetupRequired).toBe(false);
  });
});

describe('roles and profile on this device', () => {
  it("an older device that remembered the owner as 'admin' now opens as 'owner'", async () => {
    const acc: DeviceAccount = {
      userId: 'staff1',
      name: 'Owner',
      email: 'owner@example.com',
      phone: '+201012345678',
      role: 'admin' as never,
      emailVerified: true,
      licenceToken: await licence(),
      lastServerTime: Date.now(),
      lastSignedInAt: Date.now(),
    };
    const { store } = setup({ account: acc });
    await store.getState().boot();
    expect(store.getState().user?.role).toBe('owner');
  });

  it('saving the practice answers updates the signed-in user and the copy kept on the device', async () => {
    const { store, meta } = setup({ login: async () => payload({ user: owner({ role: 'user', governorate: null, city: null, mainSpecialty: null, clinicType: null, marketingOptIn: false }) }) });
    await store.getState().boot();
    await store.getState().login('owner@example.com', 'secret-password');
    await store.getState().setUser({ ...store.getState().user!, governorate: 'cairo', mainSpecialty: 'ortho' });
    expect(store.getState().user?.governorate).toBe('cairo');
    expect((await meta.getAccount('staff1'))?.mainSpecialty).toBe('ortho');
  });
});
