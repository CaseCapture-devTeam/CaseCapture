// @vitest-environment node
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { SignJWT, exportJWK, generateKeyPair } from 'jose';
import { createSessionStore, defaultSessionDeps, type SessionDeps } from './session';
import { ApiError, type AuthPayload, type LoginResult, type UserDto } from './api';
import { memoryMeta } from '@/test/memoryMeta';
import { ensureAccountLock } from '@/features/team/accountLock';

vi.mock('@/features/team/accountLock', () => ({ ensureAccountLock: vi.fn(async () => true) }));

/** What the session hands on after a sign-in: the typed password goes to `onPassword` (never for staff or a silent refresh) and never makes the sign-in slower or fail. */

const DAY = 24 * 60 * 60 * 1000;
const PASSWORD = 'The-Typed-Password-1!';
let privateKey: CryptoKey;
let publicJwk: Awaited<ReturnType<typeof exportJWK>>;

beforeAll(async () => {
  const pair = await generateKeyPair('EdDSA', { crv: 'Ed25519', extractable: true });
  privateKey = pair.privateKey;
  publicJwk = await exportJWK(pair.publicKey);
});

const licence = (sub = 'u1') => {
  const now = Date.now();
  return new SignJWT({
    v: 2,
    name: 'Dr Mona',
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
};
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
const payload = async (u: UserDto = user()): Promise<AuthPayload> => ({ user: u, accessToken: 'token', licence: await licence(u.id) });

function setup(
  over: {
    login?: () => Promise<LoginResult>;
    register?: () => Promise<AuthPayload>;
    refresh?: () => Promise<AuthPayload>;
    mfa?: SessionDeps['api']['mfa'];
    onPassword?: SessionDeps['onPassword'] | null;
  } = {},
) {
  const meta = memoryMeta({});
  const onPassword = over.onPassword === null ? undefined : (over.onPassword ?? vi.fn());
  const deps: SessionDeps = {
    meta,
    api: {
      login: vi.fn(over.login ?? (async () => payload())),
      register: vi.fn(over.register ?? (async () => payload())),
      logout: vi.fn(async () => undefined),
      refresh: vi.fn(over.refresh ?? (async () => Promise.reject(new ApiError(0, 'offline')))),
      mfa: over.mfa,
    },
    publicJwk,
    now: () => Date.now(),
    openUserDb: vi.fn(async () => undefined),
    claimLegacy: vi.fn(async () => undefined),
    closeUserDb: vi.fn(),
    setAccessToken: vi.fn(),
    wait: vi.fn(async () => undefined),
    ...(onPassword ? { onPassword } : {}),
  };
  return { store: createSessionStore(deps), deps, meta, onPassword };
}

describe('the typed password after a sign-in', () => {
  it('login hands it to onPassword once, after the app is open', async () => {
    const seen: string[] = [];
    const { store, onPassword } = setup({
      onPassword: vi.fn((p: string) => {
        seen.push(`${p}|${store.getState().status}`);
      }),
    });
    await store.getState().boot();
    expect(onPassword).not.toHaveBeenCalled();
    await store.getState().login('mona@example.com', PASSWORD);
    expect(onPassword).toHaveBeenCalledTimes(1);
    expect(seen).toEqual([`${PASSWORD}|signedIn`]);
  });

  it('sign-up hands it on too, with the password of the form', async () => {
    const { store, onPassword } = setup();
    await store.getState().boot();
    await store.getState().register({ name: 'Dr Mona', phone: '+201012345678', email: 'mona@example.com', password: PASSWORD });
    expect(onPassword).toHaveBeenCalledTimes(1);
    expect(onPassword).toHaveBeenCalledWith(PASSWORD);
  });

  it('never for staff: not after a staff login without the code step, not after the code step', async () => {
    const staff = user({ id: 'staff1', role: 'owner' });
    const mfa = vi.fn(async () => payload(staff));
    const { store, onPassword } = setup({ login: async () => payload(staff), mfa });
    await store.getState().boot();
    await store.getState().login('owner@example.com', PASSWORD);
    expect(store.getState().user?.role).toBe('owner');
    expect(onPassword).not.toHaveBeenCalled();
    await store.getState().completeMfa('step-one', { code: '123456' });
    expect(onPassword).not.toHaveBeenCalled();
    for (const role of ['manager', 'payments', 'support', 'content', 'marketing', 'viewer'] as const) {
      const s = setup({ login: async () => payload(user({ id: 'staff1', role })) });
      await s.store.getState().boot();
      await s.store.getState().login('s@example.com', PASSWORD);
      expect(s.onPassword, role).not.toHaveBeenCalled();
    }
  });

  it('a staff login that stops at the code step carries the password no further', async () => {
    const { store, onPassword } = setup({ login: async () => ({ mfaRequired: true, mfaToken: 'step-one' }) });
    await store.getState().boot();
    expect(await store.getState().login('owner@example.com', PASSWORD)).toEqual({ kind: 'mfa', mfaToken: 'step-one', remember: true });
    expect(onPassword).not.toHaveBeenCalled();
  });

  it('not on a failed sign-in, a refused sign-up, a licence that does not verify, a silent refresh, or a payload adopted from another call', async () => {
    const failed = setup({ login: async () => Promise.reject(new ApiError(401, 'invalid_credentials')), register: async () => Promise.reject(new ApiError(409, 'email_taken')) });
    await failed.store.getState().boot();
    await expect(failed.store.getState().login('mona@example.com', 'wrong')).rejects.toMatchObject({ code: 'invalid_credentials' });
    await expect(failed.store.getState().register({ name: 'x', phone: 'y', email: 'z', password: 'wrong-pass' })).rejects.toMatchObject({ code: 'email_taken' });
    expect(failed.onPassword).not.toHaveBeenCalled();

    const forged = setup({ login: async () => ({ ...(await payload()), licence: 'not-a-licence' }) });
    await forged.store.getState().boot();
    await expect(forged.store.getState().login('mona@example.com', PASSWORD)).rejects.toMatchObject({ code: 'licence_invalid' });
    expect(forged.onPassword).not.toHaveBeenCalled();

    const quiet = setup({ refresh: async () => payload() });
    await quiet.store.getState().boot();
    await quiet.store.getState().login('mona@example.com', PASSWORD);
    const afterLogin = (quiet.onPassword as ReturnType<typeof vi.fn>).mock.calls.length;
    await quiet.store.getState().refresh();
    await quiet.store.getState().adopt(await payload());
    await quiet.store.getState().setUser(user({ name: 'Dr Mona Z' }));
    expect((quiet.onPassword as ReturnType<typeof vi.fn>).mock.calls.length).toBe(afterLogin);
  });

  it('a throwing onPassword (or a rejected one) does not fail the sign-in', async () => {
    const throwing = setup({
      onPassword: vi.fn(() => {
        throw new Error('boom');
      }),
    });
    await throwing.store.getState().boot();
    await expect(throwing.store.getState().login('mona@example.com', PASSWORD)).resolves.toEqual({ kind: 'done' });
    expect(throwing.store.getState().status).toBe('signedIn');

    const rejecting = setup({ onPassword: vi.fn(async () => Promise.reject(new Error('boom'))) });
    await rejecting.store.getState().boot();
    await expect(rejecting.store.getState().login('mona@example.com', PASSWORD)).resolves.toEqual({ kind: 'done' });
    await expect(rejecting.store.getState().register({ name: 'x', phone: 'y', email: 'z', password: PASSWORD })).resolves.toBeUndefined();
    expect(rejecting.store.getState().status).toBe('signedIn');
  });

  it('the sign-in resolves without waiting for onPassword', async () => {
    let finish!: () => void;
    const slow = new Promise<void>((r) => (finish = r));
    const { store, onPassword } = setup({ onPassword: vi.fn(() => slow) });
    await store.getState().boot();
    // If login waited for the slow promise this would hang and the test would time out.
    await expect(store.getState().login('mona@example.com', PASSWORD)).resolves.toEqual({ kind: 'done' });
    expect(onPassword).toHaveBeenCalledTimes(1);
    expect(store.getState().status).toBe('signedIn');
    finish();
  });

  it('works with no onPassword at all', async () => {
    const { store } = setup({ onPassword: null });
    await store.getState().boot();
    await expect(store.getState().login('mona@example.com', PASSWORD)).resolves.toEqual({ kind: 'done' });
  });

  it('the password is kept nowhere: not in the session state, not in what is remembered on the device', async () => {
    const { store, meta } = setup();
    await store.getState().boot();
    await store.getState().login('mona@example.com', PASSWORD);
    expect(JSON.stringify(store.getState())).not.toContain(PASSWORD);
    expect(JSON.stringify([...meta.accounts.values()])).not.toContain(PASSWORD);
  });

  it("the app's own wiring hands the typed password to the account lock", async () => {
    await defaultSessionDeps.onPassword!(PASSWORD);
    expect(ensureAccountLock).toHaveBeenCalledWith(PASSWORD);
  });
});
