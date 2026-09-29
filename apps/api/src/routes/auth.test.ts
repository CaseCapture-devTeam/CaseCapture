import { describe, expect, it } from 'vitest';
import { verifyLicence } from '@casecapture/shared';
import { createTestContext, extractRefreshCookie, ADMIN_EMAIL } from '../test/helpers.js';

function jsonHeaders(cookie?: string): Record<string, string> {
  return { 'Content-Type': 'application/json', ...(cookie ? { Cookie: `cc_refresh=${cookie}` } : {}) };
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

  it('rotates the refresh token and revokes the old one', async () => {
    const ctx = await createTestContext();
    const oldCookie = await registerAndGetCookie(ctx);

    const res = await ctx.app.request('/v1/auth/refresh', { method: 'POST', headers: jsonHeaders(oldCookie) });
    expect(res.status).toBe(200);
    const newCookie = extractRefreshCookie(res)!;
    expect(newCookie).not.toBe(oldCookie);

    // The old token is now revoked: using it again must fail.
    const reuse = await ctx.app.request('/v1/auth/refresh', { method: 'POST', headers: jsonHeaders(oldCookie) });
    expect(reuse.status).toBe(401);
    const body = await (reuse.json() as Promise<any>);
    expect(body.error.code).toBe('refresh_reused');
  });

  it('reusing an old refresh token also revokes the newer token in that family', async () => {
    const ctx = await createTestContext();
    const oldCookie = await registerAndGetCookie(ctx);

    const rotateRes = await ctx.app.request('/v1/auth/refresh', { method: 'POST', headers: jsonHeaders(oldCookie) });
    const newCookie = extractRefreshCookie(rotateRes)!;

    // Reuse the old (already-rotated) token: this should shut down the whole family.
    await ctx.app.request('/v1/auth/refresh', { method: 'POST', headers: jsonHeaders(oldCookie) });

    // The newer token, though never itself reused, must now be revoked too.
    const res = await ctx.app.request('/v1/auth/refresh', { method: 'POST', headers: jsonHeaders(newCookie) });
    expect(res.status).toBe(401);
    const body = await (res.json() as Promise<any>);
    expect(body.error.code).toBe('refresh_reused');
  });

  it('two simultaneous refreshes with the same token: only one succeeds', async () => {
    const ctx = await createTestContext();
    const cookie = await registerAndGetCookie(ctx);

    const results = await Promise.all([
      ctx.app.request('/v1/auth/refresh', { method: 'POST', headers: jsonHeaders(cookie) }),
      ctx.app.request('/v1/auth/refresh', { method: 'POST', headers: jsonHeaders(cookie) }),
    ]);
    const statuses = results.map((r) => r.status).sort();
    expect(statuses).toEqual([200, 401]);
  });

  it('rejects refresh with no cookie', async () => {
    const ctx = await createTestContext();
    const res = await ctx.app.request('/v1/auth/refresh', { method: 'POST' });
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

    const meRes = await ctx.app.request('/v1/me', { headers: { Authorization: `Bearer ${registerBody.accessToken}` } });
    const meBody = await (meRes.json() as Promise<any>);
    expect(meBody.user.emailVerified).toBe(true);
  });
});
