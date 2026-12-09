import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DRIVE_SCOPE, type DriveTokenRequest, type DriveTokenResponse } from '@casecapture/shared';
import { ApiError } from '@/features/auth/api';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { AUTH_KEY, GOOGLE_AUTH_URL, GOOGLE_REVOKE_URL, OAUTH_SESSION_KEY, base64url, buildAuthUrl, createDriveAuth, pkceChallenge, safeReturnTo, type AuthDeps, type DriveAuthRecord } from './auth';
import { AuthExpired, Offline, RateLimited, ServerError, TimedOut } from './provider';

let userId: string;
let n = 0;
beforeEach(async () => {
  userId = `drive-auth-${++n}`;
  await openUserDb(userId);
});
afterEach(async () => {
  closeUserDb();
  await deleteUserDb(userId);
  localStorage.clear();
});

class FakeSession {
  data = new Map<string, string>();
  getItem(k: string) {
    return this.data.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.data.set(k, v);
  }
  removeItem(k: string) {
    this.data.delete(k);
  }
}

function setup(over: Partial<AuthDeps> = {}) {
  const session = new FakeSession();
  const navigated: string[] = [];
  const tokenCalls: DriveTokenRequest[] = [];
  let clock = 1_000_000;
  let seed = 0;
  const driveToken = vi.fn(async (body: DriveTokenRequest): Promise<DriveTokenResponse> => {
    tokenCalls.push(body);
    return body.grant === 'code'
      ? { accessToken: 'access-1', expiresIn: 3600, refreshToken: 'refresh-1', scope: DRIVE_SCOPE }
      : { accessToken: `access-${tokenCalls.length + 1}`, expiresIn: 3600, scope: DRIVE_SCOPE };
  });
  const fetchMock = vi.fn(async () => new Response('{}', { status: 200 }));
  const deps: AuthDeps = {
    api: { driveToken },
    kv: {
      get: async (k) => (await db.kv.get(k))?.value,
      set: async (k, v) => void (await db.kv.put({ key: k, value: v })),
      delete: async (k) => db.kv.delete(k),
    },
    session: session as unknown as Storage,
    fetch: fetchMock as unknown as typeof fetch,
    now: () => clock,
    origin: () => 'https://app.test',
    here: () => '/cases/abc/photos?x=1#top',
    navigate: (u) => void navigated.push(u),
    userId: () => userId,
    random: (len) => Uint8Array.from({ length: len }, () => ++seed),
    email: async () => 'dr@example.com',
    ...over,
  };
  return { auth: createDriveAuth(deps), session, navigated, tokenCalls, driveToken, fetchMock, advance: (ms: number) => (clock += ms), deps };
}

const stored = (session: FakeSession) => JSON.parse(session.getItem(OAUTH_SESSION_KEY)!) as { state: string; verifier: string; returnTo: string };

describe('PKCE', () => {
  it('the S256 challenge matches the RFC 7636 appendix B test vector', async () => {
    expect(await pkceChallenge('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
  });

  it('base64url has no padding or + /', () => {
    expect(base64url(Uint8Array.from([251, 255, 254]))).toBe('-__-');
    expect(base64url(Uint8Array.from([1]))).toBe('AQ');
  });
});

describe('startConnect', () => {
  it('goes to Google with offline access, forced consent, S256, our redirect and the one narrow scope', async () => {
    const { auth, navigated, session } = setup();
    await auth.startConnect('client-123');
    expect(navigated).toHaveLength(1);
    const url = new URL(navigated[0]!);
    expect(url.origin + url.pathname).toBe(GOOGLE_AUTH_URL);
    const p = url.searchParams;
    expect(Object.fromEntries(p)).toMatchObject({
      client_id: 'client-123',
      redirect_uri: 'https://app.test/oauth/drive',
      response_type: 'code',
      scope: 'https://www.googleapis.com/auth/drive.file',
      access_type: 'offline',
      prompt: 'consent',
      include_granted_scopes: 'false',
      code_challenge_method: 'S256',
    });
    const s = stored(session);
    expect(p.get('state')).toBe(s.state);
    expect(p.get('code_challenge')).toBe(await pkceChallenge(s.verifier));
    expect(s.verifier.length).toBeGreaterThanOrEqual(43);
    expect(s.returnTo).toBe('/cases/abc/photos?x=1#top');
    // The challenge is public, the verifier is not: it is nowhere in the address.
    expect(navigated[0]).not.toContain(s.verifier);
  });

  it('makes a different verifier and state each time', async () => {
    const a = setup();
    await a.auth.startConnect('c');
    const first = stored(a.session);
    await a.auth.startConnect('c');
    const second = stored(a.session);
    expect(second.state).not.toBe(first.state);
    expect(second.verifier).not.toBe(first.verifier);
  });

  it('builds the address from plain parts', () => {
    const u = buildAuthUrl({ clientId: 'c', redirectUri: 'https://x/oauth/drive', state: 's', challenge: 'ch' });
    expect(u.startsWith(`${GOOGLE_AUTH_URL}?`)).toBe(true);
    expect(new URL(u).searchParams.has('login_hint')).toBe(false);
  });

  it('tells Google which account to pick (login_hint) when it is given, and not otherwise', () => {
    const base = { clientId: 'c', redirectUri: 'https://x/oauth/drive', state: 's', challenge: 'ch' };
    expect(new URL(buildAuthUrl({ ...base, loginHint: 'dr@example.com' })).searchParams.get('login_hint')).toBe('dr@example.com');
    expect(new URL(buildAuthUrl({ ...base, loginHint: null })).searchParams.has('login_hint')).toBe(false);
  });

  it("every connect uses the account's Google e-mail (the hint from the server) as the login hint", async () => {
    const { auth, navigated } = setup({ loginHint: () => 'cases@example.com' });
    await auth.startConnect('client-123');
    expect(new URL(navigated[0]!).searchParams.get('login_hint')).toBe('cases@example.com');
    // An account with no hint sends none; an explicit hint (or none) wins over the default.
    const none = setup({ loginHint: () => null });
    await none.auth.startConnect('client-123');
    expect(new URL(none.navigated[0]!).searchParams.has('login_hint')).toBe(false);
    await auth.startConnect('client-123', undefined, { loginHint: 'other@example.com' });
    expect(new URL(navigated[1]!).searchParams.get('login_hint')).toBe('other@example.com');
    await auth.startConnect('client-123', undefined, { loginHint: null });
    expect(new URL(navigated[2]!).searchParams.has('login_hint')).toBe(false);
  });

  it('remembers why the dentist is connecting through the redirect (intent mirror), and returns it with the outcome', async () => {
    const ctx = setup();
    await ctx.auth.startConnect('client-123', '/', { intent: 'mirror' });
    expect(JSON.parse(ctx.session.getItem(OAUTH_SESSION_KEY)!).intent).toBe('mirror');
    const s = stored(ctx.session);
    const out = await ctx.auth.completeConnect(`?code=c&state=${s.state}`);
    expect(out).toMatchObject({ kind: 'ok', intent: 'mirror', email: 'dr@example.com' });
    // A plain connect carries no intent.
    const plain = setup();
    await plain.auth.startConnect('client-123');
    expect(JSON.parse(plain.session.getItem(OAUTH_SESSION_KEY)!).intent).toBeUndefined();
    expect(await plain.auth.completeConnect(`?code=c&state=${stored(plain.session).state}`)).toMatchObject({ kind: 'ok', intent: null });
  });
});

describe('safeReturnTo', () => {
  it('keeps in-app paths and refuses anything else (open redirects, the return page itself)', () => {
    expect(safeReturnTo('/cases/1')).toBe('/cases/1');
    expect(safeReturnTo('/settings/data?x=1')).toBe('/settings/data?x=1');
    for (const bad of ['//evil.test', 'https://evil.test', '/\\evil', '', null, undefined, '/oauth/drive', '/oauth/drive?code=1', 'cases']) expect(safeReturnTo(bad)).toBe('/settings/data');
  });
});

describe('completeConnect', () => {
  async function started(over: Partial<AuthDeps> = {}) {
    const ctx = setup(over);
    await ctx.auth.startConnect('client-123');
    return { ...ctx, ...stored(ctx.session) };
  }

  it('swaps the code through our server, saves the tokens ONLY in the per-user kv, and returns where the dentist was', async () => {
    const { auth, session, tokenCalls, state, verifier } = await started();
    const out = await auth.completeConnect(`?code=4%2F0abc&state=${state}`);
    expect(out).toEqual({ kind: 'ok', returnTo: '/cases/abc/photos?x=1#top', email: 'dr@example.com', intent: null });
    expect(tokenCalls).toEqual([{ grant: 'code', code: '4/0abc', codeVerifier: verifier, redirectUri: 'https://app.test/oauth/drive' }]);

    const rec = (await db.kv.get(AUTH_KEY))!.value as DriveAuthRecord;
    expect(rec).toMatchObject({ refreshToken: 'refresh-1', accessToken: 'access-1', scope: DRIVE_SCOPE, email: 'dr@example.com', expiresAt: 1_000_000 + 3_600_000 });
    // The one-time secrets are forgotten, and no token is anywhere else.
    expect(session.getItem(OAUTH_SESSION_KEY)).toBeNull();
    for (const place of [JSON.stringify([...session.data]), JSON.stringify({ ...localStorage })]) {
      expect(place).not.toContain('refresh-1');
      expect(place).not.toContain('access-1');
    }
  });

  it('rejects a state that does not match (and a missing one, a missing start, another account) without calling the server', async () => {
    const a = await started();
    expect((await a.auth.completeConnect('?code=x&state=WRONG')).kind).toBe('state_mismatch');
    expect(a.driveToken).not.toHaveBeenCalled();
    expect(a.session.getItem(OAUTH_SESSION_KEY)).toBeNull();

    const b = await started();
    expect((await b.auth.completeConnect('?code=x')).kind).toBe('state_mismatch');

    const c = setup();
    expect((await c.auth.completeConnect('?code=x&state=abc')).kind).toBe('state_mismatch');
    expect(c.driveToken).not.toHaveBeenCalled();

    let who = userId;
    const d = await started({ userId: () => who });
    who = 'someone-else';
    expect((await d.auth.completeConnect(`?code=x&state=${d.state}`)).kind).toBe('state_mismatch');
    expect(await db.kv.get(AUTH_KEY)).toBeUndefined();
  });

  it('a replay of the same address does nothing (the secrets were used up)', async () => {
    const { auth, state, driveToken } = await started();
    expect((await auth.completeConnect(`?code=x&state=${state}`)).kind).toBe('ok');
    expect((await auth.completeConnect(`?code=x&state=${state}`)).kind).toBe('state_mismatch');
    expect(driveToken).toHaveBeenCalledTimes(1);
  });

  it('access_denied is a friendly "denied"; other Google errors and a missing code are errors; nothing is saved', async () => {
    const a = await started();
    expect(await a.auth.completeConnect(`?error=access_denied&state=${a.state}`)).toEqual({ kind: 'denied' });
    const b = await started();
    expect(await b.auth.completeConnect(`?error=server_error&state=${b.state}`)).toEqual({ kind: 'error', code: 'server_error' });
    const c = await started();
    expect(await c.auth.completeConnect(`?state=${c.state}`)).toEqual({ kind: 'error', code: 'no_code' });
    expect(await db.kv.get(AUTH_KEY)).toBeUndefined();
  });

  it('a missing refresh token (Google gave none) or a missing permission is reported and nothing is saved', async () => {
    const noRefresh = await started({ api: { driveToken: async () => ({ accessToken: 'a', expiresIn: 10, scope: DRIVE_SCOPE }) } });
    expect(await noRefresh.auth.completeConnect(`?code=x&state=${noRefresh.state}`)).toEqual({ kind: 'no_refresh' });
    const noScope = await started({ api: { driveToken: async () => ({ accessToken: 'a', refreshToken: 'r', expiresIn: 10, scope: 'openid' }) } });
    expect(await noScope.auth.completeConnect(`?code=x&state=${noScope.state}`)).toEqual({ kind: 'scope_missing' });
    expect(await db.kv.get(AUTH_KEY)).toBeUndefined();
  });

  it('reports offline and server errors from the token call', async () => {
    const off = await started({ api: { driveToken: async () => Promise.reject(new ApiError(0, 'offline')) } });
    expect(await off.auth.completeConnect(`?code=x&state=${off.state}`)).toEqual({ kind: 'offline' });
    const bad = await started({ api: { driveToken: async () => Promise.reject(new ApiError(400, 'invalid_grant')) } });
    expect(await bad.auth.completeConnect(`?code=x&state=${bad.state}`)).toEqual({ kind: 'error', code: 'invalid_grant' });
  });
});

describe('getAccessToken', () => {
  async function connected() {
    const ctx = setup();
    await ctx.auth.startConnect('c');
    const { state } = stored(ctx.session);
    await ctx.auth.completeConnect(`?code=x&state=${state}`);
    ctx.tokenCalls.length = 0;
    ctx.driveToken.mockClear();
    return ctx;
  }

  it('returns the saved token without calling the server while it is fresh', async () => {
    const { auth, driveToken } = await connected();
    expect(await auth.getAccessToken()).toBe('access-1');
    expect(driveToken).not.toHaveBeenCalled();
  });

  it('refreshes through the server when under a minute is left, and saves the new token', async () => {
    const { auth, advance, tokenCalls } = await connected();
    advance(3_600_000 - 30_000);
    const t = await auth.getAccessToken();
    expect(tokenCalls).toEqual([{ grant: 'refresh', refreshToken: 'refresh-1' }]);
    expect(t).toBe('access-2');
    expect(((await db.kv.get(AUTH_KEY))!.value as DriveAuthRecord).accessToken).toBe('access-2');
    expect(((await db.kv.get(AUTH_KEY))!.value as DriveAuthRecord).refreshToken).toBe('refresh-1');
    expect(await auth.getAccessToken()).toBe('access-2');
    expect(tokenCalls).toHaveLength(1);
  });

  it('many callers at once share ONE refresh (single flight)', async () => {
    const { auth, advance, tokenCalls, driveToken } = await connected();
    advance(3_600_000);
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    driveToken.mockImplementationOnce(async (b) => {
      tokenCalls.push(b);
      await gate;
      return { accessToken: 'shared', expiresIn: 3600, scope: DRIVE_SCOPE };
    });
    const all = [auth.getAccessToken(), auth.getAccessToken(), auth.getAccessToken(), auth.getAccessToken({ force: true })];
    release();
    expect(await Promise.all(all)).toEqual(['shared', 'shared', 'shared', 'shared']);
    expect(tokenCalls).toHaveLength(1);
    // And a later renewal is a new flight.
    advance(3_600_000);
    expect(await auth.getAccessToken()).not.toBe('shared');
    expect(tokenCalls).toHaveLength(2);
  });

  it('force renews even a fresh token', async () => {
    const { auth, tokenCalls } = await connected();
    expect(await auth.getAccessToken({ force: true })).toBe('access-2');
    expect(tokenCalls).toHaveLength(1);
  });

  it('invalid_grant marks the connection as needing a new sign-in and throws AuthExpired; later calls fail without the server', async () => {
    const { auth, advance, driveToken } = await connected();
    advance(3_600_000);
    driveToken.mockRejectedValueOnce(new ApiError(400, 'invalid_grant'));
    await expect(auth.getAccessToken()).rejects.toBeInstanceOf(AuthExpired);
    expect(((await db.kv.get(AUTH_KEY))!.value as DriveAuthRecord).revoked).toBe(true);
    driveToken.mockClear();
    await expect(auth.getAccessToken()).rejects.toBeInstanceOf(AuthExpired);
    expect(driveToken).not.toHaveBeenCalled();
  });

  it('maps offline, rate limit and server problems to the typed errors (the connection is kept)', async () => {
    const { auth, driveToken } = await connected();
    driveToken.mockRejectedValueOnce(new ApiError(0, 'offline'));
    await expect(auth.getAccessToken({ force: true })).rejects.toBeInstanceOf(Offline);
    driveToken.mockRejectedValueOnce(new ApiError(429, 'rate_limited'));
    await expect(auth.getAccessToken({ force: true })).rejects.toBeInstanceOf(RateLimited);
    driveToken.mockRejectedValueOnce(new ApiError(502, 'google_unavailable'));
    await expect(auth.getAccessToken({ force: true })).rejects.toBeInstanceOf(ServerError);
    driveToken.mockRejectedValueOnce(new Error('boom'));
    await expect(auth.getAccessToken({ force: true })).rejects.toBeInstanceOf(ServerError);
    expect(((await db.kv.get(AUTH_KEY))!.value as DriveAuthRecord).revoked).toBeUndefined();
  });

  it('is AuthExpired when nothing is connected', async () => {
    const { auth } = setup();
    await expect(auth.getAccessToken()).rejects.toBeInstanceOf(AuthExpired);
  });
});

describe('disconnect', () => {
  it('revokes the key at Google (best effort) and removes the tokens, leaving other settings alone', async () => {
    const ctx = setup();
    await ctx.auth.startConnect('c');
    await ctx.auth.completeConnect(`?code=x&state=${stored(ctx.session).state}`);
    await db.kv.put({ key: 'settings', value: { doctor: 'Dr' } });
    await ctx.auth.disconnect();
    expect(ctx.fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = ctx.fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(GOOGLE_REVOKE_URL);
    expect(init.method).toBe('POST');
    expect(init.body).toBe('token=refresh-1');
    expect(await db.kv.get(AUTH_KEY)).toBeUndefined();
    expect(await db.kv.get('settings')).toBeDefined();
    await expect(ctx.auth.getAccessToken()).rejects.toBeInstanceOf(AuthExpired);
  });

  it('still removes the tokens when Google cannot be reached, and does nothing when not connected', async () => {
    const ctx = setup({ fetch: (async () => Promise.reject(new TypeError('offline'))) as unknown as typeof fetch });
    await ctx.auth.startConnect('c');
    await ctx.auth.completeConnect(`?code=x&state=${stored(ctx.session).state}`);
    await ctx.auth.disconnect();
    expect(await db.kv.get(AUTH_KEY)).toBeUndefined();
    await ctx.auth.disconnect();
  });
});

describe('where tokens live', () => {
  it('a second dentist on the same device has their own, empty, connection', async () => {
    const ctx = setup();
    await ctx.auth.startConnect('c');
    await ctx.auth.completeConnect(`?code=x&state=${stored(ctx.session).state}`);
    expect(await ctx.auth.readRecord()).not.toBeNull();
    const other = `${userId}-other`;
    await openUserDb(other);
    expect(await ctx.auth.readRecord()).toBeNull();
    closeUserDb();
    await deleteUserDb(other);
    await openUserDb(userId);
  });
});

describe('the sign-in renewal when our own server is slow or away', () => {
  async function connected() {
    const ctx = setup();
    await ctx.auth.startConnect('c');
    await ctx.auth.completeConnect(`?code=x&state=${stored(ctx.session).state}`);
    return ctx;
  }

  it('a time-out on our server is a TimedOut error that says it was our server (and still an Offline)', async () => {
    const { auth, driveToken } = await connected();
    const slow = new ApiError(0, 'offline', 'Timed out');
    slow.reason = 'timeout';
    driveToken.mockRejectedValueOnce(slow);
    const e = await auth.getAccessToken({ force: true }).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(TimedOut);
    expect(e).toBeInstanceOf(Offline);
    expect((e as TimedOut).where).toBe('server');
  });

  it('our server being unreachable is an Offline that says it was our server', async () => {
    const { auth, driveToken } = await connected();
    driveToken.mockRejectedValueOnce(new ApiError(0, 'offline'));
    const e = await auth.getAccessToken({ force: true }).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(Offline);
    expect(e).not.toBeInstanceOf(TimedOut);
    expect((e as Offline).where).toBe('server');
  });
});
