import { describe, expect, it } from 'vitest';
import { verifyLicence } from '@casecapture/shared';
import { sql } from 'drizzle-orm';
import { createTestContext, extractRefreshCookie, ADMIN_EMAIL } from '../test/helpers.js';
import { api, json, makeUser } from '../test/adminHelpers.js';

function jsonHeaders(cookie?: string): Record<string, string> {
  // (X-CC-Auth: the sign-in cookie's routes want the header our own app sends; see the test at the end for the refusal without it.)
  return { 'Content-Type': 'application/json', 'X-CC-Auth': '1', ...(cookie ? { Cookie: `cc_refresh=${cookie}` } : {}) };
}

const VALID_REGISTER = {
  name: 'Dr Mona Ali',
  phone: '01012345678',
  email: 'mona@example.com',
  password: 'goodpass1',
};

describe('POST /v1/auth/register', () => {
  it('creates an account, sends a verification email, and returns user/accessToken/licence', async () => {
    const ctx = await createTestContext();
    const res = await ctx.app.request('/v1/auth/register', {
      method: 'POST',
      headers: jsonHeaders(),
      body: JSON.stringify(VALID_REGISTER),
    });
    expect(res.status).toBe(201);
    const body = await (res.json() as Promise<any>);
    expect(body.user.email).toBe('mona@example.com');
    expect(body.user.phone).toBe('+201012345678');
    expect(body.user.role).toBe('user');
    expect(body.user.emailVerified).toBe(false);
    expect(typeof body.accessToken).toBe('string');
    expect(typeof body.licence).toBe('string');
    expect(res.headers.get('set-cookie')).toMatch(/cc_refresh=/);

    const mail = ctx.mailer.lastTo('mona@example.com');
    expect(mail).toBeDefined();
    expect(mail!.text).toContain('verify-email?token=');
  });

  it('remembers where the dentist first met us (a shared case or an exported file) and the owner overview counts it', async () => {
    const ctx = await createTestContext();
    const register = (n: number, extra: object) =>
      ctx.app.request('/v1/auth/register', {
        method: 'POST',
        headers: jsonHeaders(),
        body: JSON.stringify({ ...VALID_REGISTER, email: `src${n}@example.com`, phone: `0101234560${n}`, ...extra }),
      });
    expect((await register(1, { src: 'share' })).status).toBe(201);
    expect((await register(2, { src: 'share' })).status).toBe(201);
    expect((await register(3, { src: 'file' })).status).toBe(201);
    expect((await register(4, {})).status).toBe(201);
    const sources = await ctx.db.all<{ email: string; signup_source: string | null }>(sql`select email, signup_source from users order by email`);
    expect(sources).toEqual([
      { email: 'src1@example.com', signup_source: 'share' },
      { email: 'src2@example.com', signup_source: 'share' },
      { email: 'src3@example.com', signup_source: 'file' },
      { email: 'src4@example.com', signup_source: null },
    ]);

    const owner = await makeUser(ctx, 'owner');
    const overview = await json(await api(ctx, owner.token, '/v1/admin/overview'));
    expect(overview.conversion.sources30).toEqual({ share: 2, file: 1 });
    expect(overview.conversion.sourcesTotal).toEqual({ share: 2, file: 1 });
    // The source of an account is not part of what the account itself is shown.
    const me = await json(await api(ctx, (await json(await register(5, { src: 'share' }))).accessToken, '/v1/me'));
    expect(JSON.stringify(me)).not.toMatch(/signup|source|share/i);
  });

  it('allows many registrations from the same network (clinics and classes share one public IP)', async () => {
    const ctx = await createTestContext();
    for (let i = 1; i <= 6; i++) {
      const res = await ctx.app.request('/v1/auth/register', {
        method: 'POST',
        headers: jsonHeaders(),
        body: JSON.stringify({ ...VALID_REGISTER, email: `class${i}@example.com`, phone: `0101234560${i}` }),
      });
      expect(res.status).toBe(201);
    }
  });

  it('remembers a stage-specialist WhatsApp invite as its own source (invite_step), keeps it out of the account answer, and Insights counts it as an invite', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const register = (n: number, extra: object) =>
      ctx.app.request('/v1/auth/register', {
        method: 'POST',
        headers: jsonHeaders(),
        body: JSON.stringify({ ...VALID_REGISTER, email: `step${n}@example.com`, phone: `0101234570${n}`, ...extra }),
      });
    const first = await register(1, { src: 'invite_step' });
    expect(first.status).toBe(201);
    expect((await register(2, {})).status).toBe(201);
    expect((await register(3, { src: 'file' })).status).toBe(201);
    const sources = await ctx.db.all<{ email: string; signup_source: string | null }>(sql`select email, signup_source from users order by email`);
    expect(sources.map((s) => s.signup_source)).toEqual(['invite_step', null, 'file']);
    const me = await json(await api(ctx, (await json(first)).accessToken, '/v1/me'));
    expect(JSON.stringify(me)).not.toMatch(/invite_step/);

    const owner = await makeUser(ctx, 'owner');
    // The accounts were stamped with the real clock a moment after the test clock was read.
    ctx.advance(60_000);
    const insights = await json(await api(ctx, owner.token, '/v1/admin/insights?range=30&refresh=1'));
    expect(insights.signupSources).toMatchObject({ share: 0, file: 1, invite: 1, direct: 1 });
  });

  it('remembers a team-case invite as its own source (team) and Insights folds it into the invite bucket', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const register = (n: number, extra: object) =>
      ctx.app.request('/v1/auth/register', {
        method: 'POST',
        headers: jsonHeaders(),
        body: JSON.stringify({ ...VALID_REGISTER, email: `team${n}@example.com`, phone: `0101234580${n}`, ...extra }),
      });
    const first = await register(1, { src: 'team' });
    expect(first.status).toBe(201);
    expect((await register(2, {})).status).toBe(201);
    expect((await ctx.db.all<{ signup_source: string | null }>(sql`select signup_source from users order by email`)).map((s) => s.signup_source)).toEqual(['team', null]);
    const me = await json(await api(ctx, (await json(first)).accessToken, '/v1/me'));
    expect(JSON.stringify(me)).not.toMatch(/"team"/);
    const owner = await makeUser(ctx, 'owner');
    ctx.advance(60_000);
    const insights = await json(await api(ctx, owner.token, '/v1/admin/insights?range=30&refresh=1'));
    expect(insights.signupSources).toMatchObject({ share: 0, file: 0, invite: 1, direct: 1 });
  });

  it('refuses an unknown sign-up source with 422 and creates no account', async () => {
    const ctx = await createTestContext();
    for (const src of ['x', 'SHARE', '', 5]) {
      const res = await ctx.app.request('/v1/auth/register', { method: 'POST', headers: jsonHeaders(), body: JSON.stringify({ ...VALID_REGISTER, src }) });
      expect(res.status, String(src)).toBe(422);
    }
    expect(await ctx.db.all(sql`select id from users`)).toEqual([]);
  });

  it('registers the ADMIN_EMAIL address as the owner', async () => {
    const ctx = await createTestContext();
    const res = await ctx.app.request('/v1/auth/register', {
      method: 'POST',
      headers: jsonHeaders(),
      body: JSON.stringify({ ...VALID_REGISTER, email: ADMIN_EMAIL }),
    });
    expect(res.status).toBe(201);
    const body = await (res.json() as Promise<any>);
    expect(body.user.role).toBe('owner');
  });

  it('rejects a duplicate email with 409 email_taken', async () => {
    const ctx = await createTestContext();
    await ctx.app.request('/v1/auth/register', { method: 'POST', headers: jsonHeaders(), body: JSON.stringify(VALID_REGISTER) });
    const res = await ctx.app.request('/v1/auth/register', {
      method: 'POST',
      headers: jsonHeaders(),
      body: JSON.stringify({ ...VALID_REGISTER, phone: '01098765432' }),
    });
    expect(res.status).toBe(409);
    const body = await (res.json() as Promise<any>);
    expect(body.error.code).toBe('email_taken');
  });

  it('rejects a duplicate phone with 409 phone_taken', async () => {
    const ctx = await createTestContext();
    await ctx.app.request('/v1/auth/register', { method: 'POST', headers: jsonHeaders(), body: JSON.stringify(VALID_REGISTER) });
    const res = await ctx.app.request('/v1/auth/register', {
      method: 'POST',
      headers: jsonHeaders(),
      body: JSON.stringify({ ...VALID_REGISTER, email: 'other@example.com' }),
    });
    expect(res.status).toBe(409);
    const body = await (res.json() as Promise<any>);
    expect(body.error.code).toBe('phone_taken');
  });

  it('returns 422 with field codes for invalid input', async () => {
    const ctx = await createTestContext();
    const res = await ctx.app.request('/v1/auth/register', {
      method: 'POST',
      headers: jsonHeaders(),
      body: JSON.stringify({ name: 'A', phone: '123', email: 'not-an-email', password: '1234567' }),
    });
    expect(res.status).toBe(422);
    const body = await (res.json() as Promise<any>);
    const codes = body.error.fields.map((f: { code: string }) => f.code);
    expect(codes).toEqual(expect.arrayContaining(['name_invalid', 'phone_invalid', 'email_invalid', 'password_too_short']));
  });

  it('issues a licence that verifies with the public key, and rejects a tampered one', async () => {
    const ctx = await createTestContext();
    const res = await ctx.app.request('/v1/auth/register', { method: 'POST', headers: jsonHeaders(), body: JSON.stringify(VALID_REGISTER) });
    const body = await (res.json() as Promise<any>);

    const claims = await verifyLicence(body.licence, ctx.config.LICENCE_PUBLIC_JWK!);
    expect(claims.sub).toBe(body.user.id);
    expect(claims.plan.id).toBe('trial');
    expect(claims.v).toBe(2);
    expect(claims.quota).toMatchObject({ isTrial: true, trialLimit: 3, trialUsed: 0 });
    expect(claims.countRule).toBe('export');

    const tamperedParts = body.licence.split('.');
    const tamperedPayload = tamperedParts[1].slice(0, -1) + (tamperedParts[1].at(-1) === 'A' ? 'B' : 'A');
    const tampered = [tamperedParts[0], tamperedPayload, tamperedParts[2]].join('.');
    await expect(verifyLicence(tampered, ctx.config.LICENCE_PUBLIC_JWK!)).rejects.toThrow();
  });
});

describe('POST /v1/auth/login', () => {
  async function registerFixture(ctx: Awaited<ReturnType<typeof createTestContext>>) {
    const res = await ctx.app.request('/v1/auth/register', { method: 'POST', headers: jsonHeaders(), body: JSON.stringify(VALID_REGISTER) });
    return (res.json() as Promise<any>);
  }

  it('logs in with email', async () => {
    const ctx = await createTestContext();
    await registerFixture(ctx);
    const res = await ctx.app.request('/v1/auth/login', {
      method: 'POST',
      headers: jsonHeaders(),
      body: JSON.stringify({ identifier: 'mona@example.com', password: VALID_REGISTER.password }),
    });
    expect(res.status).toBe(200);
    const body = await (res.json() as Promise<any>);
    expect(body.user.email).toBe('mona@example.com');
  });

  it('logs in with a local-format phone number', async () => {
    const ctx = await createTestContext();
    await registerFixture(ctx);
    const res = await ctx.app.request('/v1/auth/login', {
      method: 'POST',
      headers: jsonHeaders(),
      body: JSON.stringify({ identifier: '01012345678', password: VALID_REGISTER.password }),
    });
    expect(res.status).toBe(200);
    const body = await (res.json() as Promise<any>);
    expect(body.user.phone).toBe('+201012345678');
  });

  it('rejects a wrong password with generic invalid_credentials', async () => {
    const ctx = await createTestContext();
    await registerFixture(ctx);
    const res = await ctx.app.request('/v1/auth/login', {
      method: 'POST',
      headers: jsonHeaders(),
      body: JSON.stringify({ identifier: 'mona@example.com', password: 'wrongpassword' }),
    });
    expect(res.status).toBe(401);
    const body = await (res.json() as Promise<any>);
    expect(body.error.code).toBe('invalid_credentials');
  });

  it('rejects an unknown identifier with the same generic error', async () => {
    const ctx = await createTestContext();
    const res = await ctx.app.request('/v1/auth/login', {
      method: 'POST',
      headers: jsonHeaders(),
      body: JSON.stringify({ identifier: 'nobody@example.com', password: 'whatever1' }),
    });
    expect(res.status).toBe(401);
    const body = await (res.json() as Promise<any>);
    expect(body.error.code).toBe('invalid_credentials');
  });
});

describe('refresh token rotation', () => {
  async function registerAndGetCookie(ctx: Awaited<ReturnType<typeof createTestContext>>) {
    const res = await ctx.app.request('/v1/auth/register', { method: 'POST', headers: jsonHeaders(), body: JSON.stringify(VALID_REGISTER) });
    const cookie = extractRefreshCookie(res)!;
    return cookie;
  }

  const refresh = (ctx: Awaited<ReturnType<typeof createTestContext>>, cookie?: string) =>
    ctx.app.request('/v1/auth/refresh', { method: 'POST', headers: jsonHeaders(cookie) });
  const errorCode = async (res: Response) => ((await res.json()) as any).error.code as string;

  it('rotates the refresh token', async () => {
    const ctx = await createTestContext();
    const oldCookie = await registerAndGetCookie(ctx);
    const res = await refresh(ctx, oldCookie);
    expect(res.status).toBe(200);
    expect(extractRefreshCookie(res)).not.toBe(oldCookie);
  });

  it('a repeat of the old token inside the 60 s grace window is harmless and gets a working token', async () => {
    const ctx = await createTestContext();
    const oldCookie = await registerAndGetCookie(ctx);
    const first = await refresh(ctx, oldCookie);
    const firstCookie = extractRefreshCookie(first)!;

    ctx.advance(30_000);
    const repeat = await refresh(ctx, oldCookie);
    expect(repeat.status).toBe(200);
    const repeatCookie = extractRefreshCookie(repeat)!;
    expect(repeatCookie).not.toBe(firstCookie);

    // Both siblings are alive and keep working.
    expect((await refresh(ctx, firstCookie)).status).toBe(200);
    expect((await refresh(ctx, repeatCookie)).status).toBe(200);
  });

  it('a repeat of the old token after the grace window revokes the whole family', async () => {
    const ctx = await createTestContext();
    const oldCookie = await registerAndGetCookie(ctx);
    const newCookie = extractRefreshCookie(await refresh(ctx, oldCookie))!;

    ctx.advance(61_000);
    const reuse = await refresh(ctx, oldCookie);
    expect(reuse.status).toBe(401);
    expect(await errorCode(reuse)).toBe('refresh_reused');

    // The newer token was never reused itself, but the family is shut down.
    const res = await refresh(ctx, newCookie);
    expect(res.status).toBe(401);
  });

  it('a signed-out token is never brought back, even inside the grace window', async () => {
    const ctx = await createTestContext();
    const cookie = await registerAndGetCookie(ctx);
    await ctx.app.request('/v1/auth/logout', { method: 'POST', headers: jsonHeaders(cookie) });
    const res = await refresh(ctx, cookie);
    expect(res.status).toBe(401);
    expect(await errorCode(res)).toBe('refresh_reused');
  });

  it('after sign-out, the older token of the family cannot be revived inside the window either', async () => {
    const ctx = await createTestContext();
    const oldCookie = await registerAndGetCookie(ctx);
    const newCookie = extractRefreshCookie(await refresh(ctx, oldCookie))!;
    await ctx.app.request('/v1/auth/logout', { method: 'POST', headers: jsonHeaders(newCookie) });
    const res = await refresh(ctx, oldCookie);
    expect(res.status).toBe(401);
  });

  it('caps how many repeat tokens one old token is answered with', async () => {
    const ctx = await createTestContext();
    const oldCookie = await registerAndGetCookie(ctx);
    await refresh(ctx, oldCookie);
    const statuses: number[] = [];
    for (let i = 0; i < 7; i++) statuses.push((await refresh(ctx, oldCookie)).status);
    expect(statuses.slice(0, 5)).toEqual([200, 200, 200, 200, 200]);
    expect(statuses[5]).toBe(401);
  });

  it('two simultaneous refreshes with the same token both succeed and get different tokens', async () => {
    const ctx = await createTestContext();
    const cookie = await registerAndGetCookie(ctx);
    const results = await Promise.all([refresh(ctx, cookie), refresh(ctx, cookie)]);
    expect(results.map((r) => r.status)).toEqual([200, 200]);
    expect(extractRefreshCookie(results[0]!)).not.toBe(extractRefreshCookie(results[1]!));
  });

  it('clears the cookie when the refresh fails', async () => {
    const ctx = await createTestContext();
    const oldCookie = await registerAndGetCookie(ctx);
    await refresh(ctx, oldCookie);
    ctx.advance(61_000);
    const reuse = await refresh(ctx, oldCookie);
    expect(reuse.status).toBe(401);
    expect(reuse.headers.get('set-cookie')).toMatch(/cc_refresh=;/);

    const unknown = await refresh(ctx, 'not-a-real-token');
    expect(unknown.status).toBe(401);
    expect(unknown.headers.get('set-cookie')).toMatch(/cc_refresh=;/);
  });

  it('an expired session answers refresh_expired and clears the cookie', async () => {
    const ctx = await createTestContext();
    const cookie = await registerAndGetCookie(ctx);
    ctx.advance(31 * 24 * 60 * 60 * 1000);
    const res = await refresh(ctx, cookie);
    expect(res.status).toBe(401);
    expect(await errorCode(res)).toBe('refresh_expired');
    expect(res.headers.get('set-cookie')).toMatch(/cc_refresh=;/);
  });

  it('rejects refresh with no cookie', async () => {
    const ctx = await createTestContext();
    const res = await ctx.app.request('/v1/auth/refresh', { method: 'POST', headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1',  'X-CC-Auth': '1' } });
    expect(res.status).toBe(401);
  });
});

describe('POST /v1/auth/logout', () => {
  it('revokes the session so the refresh token can no longer be used', async () => {
    const ctx = await createTestContext();
    const registerRes = await ctx.app.request('/v1/auth/register', { method: 'POST', headers: jsonHeaders(), body: JSON.stringify(VALID_REGISTER) });
    const cookie = extractRefreshCookie(registerRes)!;

    const logoutRes = await ctx.app.request('/v1/auth/logout', { method: 'POST', headers: jsonHeaders(cookie) });
    expect(logoutRes.status).toBe(204);

    const refreshRes = await ctx.app.request('/v1/auth/refresh', { method: 'POST', headers: jsonHeaders(cookie) });
    expect(refreshRes.status).toBe(401);
  });
});

describe('forgot / reset password', () => {
  async function register(ctx: Awaited<ReturnType<typeof createTestContext>>) {
    const res = await ctx.app.request('/v1/auth/register', { method: 'POST', headers: jsonHeaders(), body: JSON.stringify(VALID_REGISTER) });
    return (res.json() as Promise<any>);
  }

  it('always returns 200 ok for forgot, and emails a working link when the user exists', async () => {
    const ctx = await createTestContext();
    await register(ctx);

    const unknownRes = await ctx.app.request('/v1/auth/forgot', {
      method: 'POST',
      headers: jsonHeaders(),
      body: JSON.stringify({ email: 'nobody@example.com' }),
    });
    expect(unknownRes.status).toBe(200);
    expect((await (unknownRes.json() as Promise<any>)).ok).toBe(true);

    const knownRes = await ctx.app.request('/v1/auth/forgot', {
      method: 'POST',
      headers: jsonHeaders(),
      body: JSON.stringify({ email: 'mona@example.com' }),
    });
    expect(knownRes.status).toBe(200);

    const mail = ctx.mailer.lastTo('mona@example.com');
    expect(mail).toBeDefined();
    expect(mail!.text).toContain('reset-password?token=');
  });

  it('resets the password, invalidates the old one, and revokes all sessions', async () => {
    const ctx = await createTestContext();
    await register(ctx);
    await ctx.app.request('/v1/auth/forgot', { method: 'POST', headers: jsonHeaders(), body: JSON.stringify({ email: 'mona@example.com' }) });
    const mail = ctx.mailer.lastTo('mona@example.com')!;
    const token = new URL(mail.text.match(/https?:\/\/\S+/)![0]).searchParams.get('token')!;

    const resetRes = await ctx.app.request('/v1/auth/reset', {
      method: 'POST',
      headers: jsonHeaders(),
      body: JSON.stringify({ token, password: 'newpassword1' }),
    });
    expect(resetRes.status).toBe(200);

    const oldLoginRes = await ctx.app.request('/v1/auth/login', {
      method: 'POST',
      headers: jsonHeaders(),
      body: JSON.stringify({ identifier: 'mona@example.com', password: VALID_REGISTER.password }),
    });
    expect(oldLoginRes.status).toBe(401);

    const newLoginRes = await ctx.app.request('/v1/auth/login', {
      method: 'POST',
      headers: jsonHeaders(),
      body: JSON.stringify({ identifier: 'mona@example.com', password: 'newpassword1' }),
    });
    expect(newLoginRes.status).toBe(200);
  });

  it('is single-use: the same token cannot be used twice', async () => {
    const ctx = await createTestContext();
    await register(ctx);
    await ctx.app.request('/v1/auth/forgot', { method: 'POST', headers: jsonHeaders(), body: JSON.stringify({ email: 'mona@example.com' }) });
    const mail = ctx.mailer.lastTo('mona@example.com')!;
    const token = new URL(mail.text.match(/https?:\/\/\S+/)![0]).searchParams.get('token')!;

    const first = await ctx.app.request('/v1/auth/reset', { method: 'POST', headers: jsonHeaders(), body: JSON.stringify({ token, password: 'newpassword1' }) });
    expect(first.status).toBe(200);

    const second = await ctx.app.request('/v1/auth/reset', {
      method: 'POST',
      headers: jsonHeaders(),
      body: JSON.stringify({ token, password: 'anotherpass1' }),
    });
    expect(second.status).toBe(400);
    expect((await (second.json() as Promise<any>)).error.code).toBe('invalid_token');
  });

  it('expires after 30 minutes (fake clock)', async () => {
    const ctx = await createTestContext();
    await register(ctx);
    await ctx.app.request('/v1/auth/forgot', { method: 'POST', headers: jsonHeaders(), body: JSON.stringify({ email: 'mona@example.com' }) });
    const mail = ctx.mailer.lastTo('mona@example.com')!;
    const token = new URL(mail.text.match(/https?:\/\/\S+/)![0]).searchParams.get('token')!;

    ctx.advance(31 * 60 * 1000);

    const res = await ctx.app.request('/v1/auth/reset', { method: 'POST', headers: jsonHeaders(), body: JSON.stringify({ token, password: 'newpassword1' }) });
    expect(res.status).toBe(400);
    expect((await (res.json() as Promise<any>)).error.code).toBe('invalid_token');
  });
});

describe('email verification', () => {
  it('verifies with the mailed token', async () => {
    const ctx = await createTestContext();
    const registerRes = await ctx.app.request('/v1/auth/register', { method: 'POST', headers: jsonHeaders(), body: JSON.stringify(VALID_REGISTER) });
    const registerBody = await (registerRes.json() as Promise<any>);

    const mail = ctx.mailer.lastTo('mona@example.com')!;
    const token = new URL(mail.text.match(/https?:\/\/\S+/)![0]).searchParams.get('token')!;

    const verifyRes = await ctx.app.request('/v1/auth/verify-email', { method: 'POST', headers: jsonHeaders(), body: JSON.stringify({ token }) });
    expect(verifyRes.status).toBe(200);

    const meRes = await ctx.app.request('/v1/me', { headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', Authorization: `Bearer ${registerBody.accessToken}` } });
    const meBody = await (meRes.json() as Promise<any>);
    expect(meBody.user.emailVerified).toBe(true);
  });
});

describe('remember me', () => {
  const login = (ctx: Awaited<ReturnType<typeof createTestContext>>, remember?: boolean) =>
    ctx.app.request('/v1/auth/login', {
      method: 'POST',
      headers: jsonHeaders(),
      body: JSON.stringify({ identifier: VALID_REGISTER.email, password: VALID_REGISTER.password, ...(remember === undefined ? {} : { remember }) }),
    });

  async function setup() {
    const ctx = await createTestContext();
    await ctx.app.request('/v1/auth/register', { method: 'POST', headers: jsonHeaders(), body: JSON.stringify(VALID_REGISTER) });
    return ctx;
  }
  const refreshWith = (ctx: Awaited<ReturnType<typeof createTestContext>>, cookie: string) =>
    ctx.app.request('/v1/auth/refresh', { method: 'POST', headers: jsonHeaders(cookie) });

  it('remember on (or omitted by an older app): a 30-day cookie', async () => {
    const ctx = await setup();
    for (const remember of [true, undefined]) {
      const res = await login(ctx, remember);
      expect(res.status).toBe(200);
      expect(res.headers.get('set-cookie')).toMatch(/Max-Age=2592000/i);
    }
  });

  it('remember off: a session cookie (no Max-Age) and a 12-hour server session that stays that way when it rotates', async () => {
    const ctx = await setup();
    const res = await login(ctx, false);
    expect(res.headers.get('set-cookie')).not.toMatch(/Max-Age|Expires/i);
    const cookie = extractRefreshCookie(res)!;

    ctx.advance(13 * 60 * 60 * 1000);
    expect((await refreshWith(ctx, cookie)).status).toBe(401);

    const again = await login(ctx, false);
    const rotated = await refreshWith(ctx, extractRefreshCookie(again)!);
    expect(rotated.status).toBe(200);
    expect(rotated.headers.get('set-cookie')).not.toMatch(/Max-Age|Expires/i);
    const second = extractRefreshCookie(rotated)!;
    ctx.advance(11 * 60 * 60 * 1000);
    expect((await refreshWith(ctx, second)).status).toBe(200);
  });
});

describe('the sign-in cookie (also used inside a frame of another site)', () => {
  const errorCode = async (res: Response) => ((await res.json()) as { error: { code: string } }).error.code;
  it('refresh and logout refuse a call without the X-CC-Auth header and change nothing (a cross-site form or request cannot use the cookie)', async () => {
    const ctx = await createTestContext();
    const registerRes = await ctx.app.request('/v1/auth/register', { method: 'POST', headers: jsonHeaders(), body: JSON.stringify(VALID_REGISTER) });
    const cookie = extractRefreshCookie(registerRes)!;
    const bare = { Cookie: `cc_refresh=${cookie}` };

    const refused = await ctx.app.request('/v1/auth/refresh', { method: 'POST', headers: bare });
    expect(refused.status).toBe(403);
    expect(await errorCode(refused)).toBe('forbidden_call');
    expect(refused.headers.get('set-cookie')).toBeNull();
    const loggedOut = await ctx.app.request('/v1/auth/logout', { method: 'POST', headers: bare });
    expect(loggedOut.status).toBe(403);
    // the session is untouched: the same cookie still refreshes when the header is there
    expect((await ctx.app.request('/v1/auth/refresh', { method: 'POST', headers: jsonHeaders(cookie) })).status).toBe(200);
    // a wrong value is as good as none
    expect((await ctx.app.request('/v1/auth/refresh', { method: 'POST', headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', ...bare, 'X-CC-Auth': '0' } })).status).toBe(403);
  });

  it('the pre-flight for the header is answered for our own origin only', async () => {
    const ctx = await createTestContext();
    const ask = (origin: string) =>
      ctx.app.request('/v1/auth/refresh', { method: 'OPTIONS', headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', Origin: origin, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'x-cc-auth' } });
    const ours = await ask('http://localhost:5173');
    expect(ours.headers.get('access-control-allow-origin')).toBe('http://localhost:5173');
    expect(ours.headers.get('access-control-allow-headers')?.toLowerCase()).toContain('x-cc-auth');
    // another site is not named in the answer, so the browser never sends the real request
    const other = await ask('https://clinic-system.example');
    expect(other.headers.get('access-control-allow-origin')).not.toBe('https://clinic-system.example');
    expect(other.headers.get('access-control-allow-origin')).not.toBe('*');
  });

  it('the cookie is SameSite=None; Secure on https and stays Lax on local http', async () => {
    const secure = await createTestContext({ config: { APP_URL: 'https://casecapture.example' } });
    const made = await secure.app.request('/v1/auth/register', { method: 'POST', headers: jsonHeaders(), body: JSON.stringify(VALID_REGISTER) });
    const line = made.headers.get('set-cookie') ?? '';
    expect(line).toMatch(/SameSite=None/i);
    expect(line).toMatch(/Secure/);
    expect(line).toMatch(/HttpOnly/i);
    // clearing it carries the same attributes (a Secure cookie is not overwritten by a plain one)
    const out = await secure.app.request('/v1/auth/logout', { method: 'POST', headers: jsonHeaders(extractRefreshCookie(made)!) });
    expect(out.headers.get('set-cookie')).toMatch(/Secure/);

    const local = await createTestContext();
    const plain = await local.app.request('/v1/auth/register', { method: 'POST', headers: jsonHeaders(), body: JSON.stringify(VALID_REGISTER) });
    const plainLine = plain.headers.get('set-cookie') ?? '';
    expect(plainLine).toMatch(/SameSite=Lax/i);
    expect(plainLine).not.toMatch(/Secure/);
  });
});
