import { desc, eq } from 'drizzle-orm';
import { decodeJwt } from 'jose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestContext, extractRefreshCookie, type TestContext } from '../test/helpers.js';
import { ADMIN_EMAIL } from '../test/helpers.js';
import { PASSWORD, api, json, makeUser } from '../test/adminHelpers.js';
import { authEvents, sessions, staffRecoveryCodes, staffTotp, users } from '../db/schema.js';
import { loadConfig, resetConfigCache } from '../config.js';
import { signAccessToken, signMfaToken } from '../lib/tokens.js';
import { totp } from '../lib/totp.js';
import { beginTotpSetup, confirmTotpSetup } from '../services/staffMfa.js';

const post = (ctx: TestContext, path: string, body: unknown, headers: Record<string, string> = {}) =>
  ctx.app.request(path, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CC-Auth': '1', ...headers }, body: JSON.stringify(body) });

const login = (ctx: TestContext, identifier: string, password = PASSWORD, headers: Record<string, string> = {}) => post(ctx, '/v1/auth/login', { identifier, password }, headers);

/** Turn on two-step login for an account without going through HTTP; returns the secret. */
async function enableTotp(ctx: TestContext, user: { id: string; email: string }) {
  const { secret } = await beginTotpSetup(ctx.db, ctx.config, user, ctx.now());
  const codes = await confirmTotpSetup(ctx.db, ctx.config, user.id, totp(secret, ctx.now()), ctx.now());
  return { secret, codes };
}

describe('two-step login for staff', () => {
  let ctx: TestContext;
  let ownerId: string;
  let token: string;
  let secret: string;
  let recoveryCodes: string[];

  beforeAll(async () => {
    ctx = await createTestContext({ skipStaffMfa: false });
    // The owner registers with ADMIN_EMAIL, exactly as in real life.
    const res = await post(ctx, '/v1/auth/register', { name: 'The Owner', phone: '01099999999', email: ADMIN_EMAIL, password: PASSWORD });
    expect(res.status).toBe(201);
    const body = await json(res);
    ownerId = body.user.id;
    token = body.accessToken;
    const verifyMail = ctx.mailer.lastTo(ADMIN_EMAIL)!;
    const verifyToken = new URL(verifyMail.text.match(/https?:\/\/\S+/)![0]).searchParams.get('token')!;
    await ctx.app.request('/v1/auth/verify-email', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CC-Auth': '1' }, body: JSON.stringify({ token: verifyToken }) });
    expect(body.user.role).toBe('owner');
    expect(body.mfaSetupRequired).toBe(true);
    expect(decodeJwt(token).mfa).toBe('setup_required');
  }, 30_000);
  afterAll(() => ctx.close());

  it('until two-step login is set up, every console route answers 403 mfa_setup_required (but the app itself still works)', async () => {
    for (const path of ['/v1/admin/overview', '/v1/admin/me', '/v1/admin/users', '/v1/admin/payment-requests', '/v1/admin/settings', '/v1/admin/team', '/v1/admin/audit']) {
      const res = await api(ctx, token, path);
      expect([path, res.status, (await json(res)).error.code]).toEqual([path, 403, 'mfa_setup_required']);
    }
    expect((await api(ctx, token, '/v1/admin/plans/basic/archive', { body: {} })).status).toBe(403);
    expect((await api(ctx, token, '/v1/me')).status).toBe(200);
    expect((await api(ctx, token, '/v1/licence')).status).toBe(200);
    expect(await json(await api(ctx, token, '/v1/auth/mfa/status'))).toEqual({ enabled: false, required: true });
  });

  it('setup: dentists cannot enrol; wrong code is refused; the right code returns 10 one-time recovery codes and unlocks the console', async () => {
    const dentist = await makeUser(ctx, 'user');
    expect((await api(ctx, dentist.token, '/v1/auth/mfa/setup', { body: {} })).status).toBe(403);
    expect((await api(ctx, null, '/v1/auth/mfa/setup', { body: {} })).status).toBe(401);
    expect((await api(ctx, token, '/v1/auth/mfa/enable', { body: { code: '123456' } })).status).toBe(409); // not started yet

    const first = await json(await api(ctx, token, '/v1/auth/mfa/setup', { body: {} }));
    expect(first.secret).toMatch(/^[A-Z2-7]{32}$/);
    expect(first.otpauthUrl).toContain(`secret=${first.secret}`);
    expect(first.otpauthUrl).toContain('issuer=CaseCapture');
    expect(first.otpauthUrl).toContain(encodeURIComponent(ADMIN_EMAIL));
    const restarted = await json(await api(ctx, token, '/v1/auth/mfa/setup', { body: {} })); // starting again just replaces the pending secret
    expect(restarted.secret).not.toBe(first.secret);
    secret = restarted.secret;

    const [row] = await ctx.db.select().from(staffTotp).where(eq(staffTotp.userId, ownerId));
    expect(row!.secretEnc).not.toContain(secret); // stored encrypted
    expect(row!.enabledAt).toBeNull();

    const good = totp(secret, ctx.now());
    const wrong = good === '000000' ? '000001' : '000000';
    const bad = await api(ctx, token, '/v1/auth/mfa/enable', { body: { code: wrong } });
    expect(bad.status).toBe(401);
    expect((await json(bad)).error.code).toBe('invalid_mfa_code');
    expect((await api(ctx, token, '/v1/auth/mfa/enable', { body: { code: 'abc' } })).status).toBe(422);
    expect((await api(ctx, token, '/v1/admin/overview')).status).toBe(403); // still locked

    const ok = await api(ctx, token, '/v1/auth/mfa/enable', { body: { code: good } });
    expect(ok.status).toBe(200);
    recoveryCodes = (await json(ok)).recoveryCodes;
    expect(recoveryCodes).toHaveLength(10);
    expect(new Set(recoveryCodes).size).toBe(10);
    for (const c of recoveryCodes) expect(c).toMatch(/^[a-z2-9]{5}-[a-z2-9]{5}$/);
    const stored = await ctx.db.select().from(staffRecoveryCodes).where(eq(staffRecoveryCodes.userId, ownerId));
    expect(stored).toHaveLength(10);
    expect(stored.some((r) => recoveryCodes.some((c) => r.codeHash.includes(c)))).toBe(false); // only hashes are stored

    // The same token works at once: the database, not the token, decides.
    expect((await api(ctx, token, '/v1/admin/overview')).status).toBe(200);
    expect(await json(await api(ctx, token, '/v1/admin/me'))).toMatchObject({ role: 'owner', mfa: { enabled: true } });
    expect(await json(await api(ctx, token, '/v1/auth/mfa/status'))).toEqual({ enabled: true, required: true });

    // Already on: no second setup or enable.
    expect((await api(ctx, token, '/v1/auth/mfa/setup', { body: {} })).status).toBe(409);
    expect((await api(ctx, token, '/v1/auth/mfa/enable', { body: { code: totp(secret, ctx.now() + 30_000) } })).status).toBe(409);

    const types = (await ctx.db.select().from(authEvents).where(eq(authEvents.userId, ownerId))).map((e) => e.type);
    expect(types).toEqual(expect.arrayContaining(['mfa_failed', 'mfa_enabled']));
  }, 30_000);

  it('password login answers mfaRequired and creates NO session until the code is right', async () => {
    const sessionsBefore = (await ctx.db.select().from(sessions).where(eq(sessions.userId, ownerId))).length;
    const res = await login(ctx, ADMIN_EMAIL);
    expect(res.status).toBe(200);
    expect(res.headers.get('set-cookie')).toBeNull();
    const body = await json(res);
    expect(Object.keys(body).sort()).toEqual(['mfaRequired', 'mfaToken']);
    expect(body.mfaRequired).toBe(true);
    expect((await ctx.db.select().from(sessions).where(eq(sessions.userId, ownerId))).length).toBe(sessionsBefore);

    // The mfaToken opens nothing else.
    expect((await api(ctx, body.mfaToken, '/v1/me')).status).toBe(401);
    expect((await api(ctx, body.mfaToken, '/v1/admin/overview')).status).toBe(401);

    expect((await login(ctx, ADMIN_EMAIL, 'wrong-password-1')).status).toBe(401);
  });

  it('a wrong code is 401 and logged; the right code gives a normal session (short staff lifetimes)', async () => {
    ctx.advance(30_000); // a fresh 30-second step (the enable step cannot be reused)
    const { mfaToken } = await json(await login(ctx, ADMIN_EMAIL));
    const good = totp(secret, ctx.now());
    const wrong = good === '000000' ? '000001' : '000000';

    const bad = await post(ctx, '/v1/auth/mfa', { mfaToken, code: wrong });
    expect(bad.status).toBe(401);
    expect((await json(bad)).error.code).toBe('invalid_mfa_code');
    expect(bad.headers.get('set-cookie')).toBeNull();

    const ok = await post(ctx, '/v1/auth/mfa', { mfaToken, code: good });
    expect(ok.status).toBe(200);
    const body = await json(ok);
    expect(body.user).toMatchObject({ id: ownerId, role: 'owner' });
    expect(body.mfaSetupRequired).toBeUndefined();
    expect(typeof body.licence).toBe('string');
    const claims = decodeJwt(body.accessToken);
    expect(claims.exp! - claims.iat!).toBe(10 * 60); // staff access tokens: 10 minutes
    expect(claims.mfa).toBeUndefined();
    expect(ok.headers.get('set-cookie')).toMatch(/Max-Age=43200/); // staff refresh cookie: 12 hours
    const [session] = await ctx.db.select().from(sessions).where(eq(sessions.userId, ownerId)).orderBy(desc(sessions.createdAt)).limit(1);
    expect(session!.expiresAt.getTime() - ctx.now()).toBe(12 * 60 * 60 * 1000);
    expect((await api(ctx, body.accessToken, '/v1/admin/overview')).status).toBe(200);

    // Refreshing keeps the short staff lifetime and does not ask for a code again.
    const refresh = await ctx.app.request('/v1/auth/refresh', { method: 'POST', headers: { 'X-CC-Auth': '1', Cookie: `cc_refresh=${extractRefreshCookie(ok)}` } });
    expect(refresh.status).toBe(200);
    expect(refresh.headers.get('set-cookie')).toMatch(/Max-Age=43200/);
    const rotated = await ctx.db.select().from(sessions).where(eq(sessions.userId, ownerId)).orderBy(desc(sessions.createdAt)).limit(1);
    expect(rotated[0]!.expiresAt.getTime() - ctx.now()).toBe(12 * 60 * 60 * 1000);
    expect(decodeJwt((await json(refresh)).accessToken).exp! - ctx.now() / 1000).toBeLessThanOrEqual(10 * 60);

    const events = (await ctx.db.select().from(authEvents).where(eq(authEvents.userId, ownerId))).map((e) => e.type);
    expect(events).toEqual(expect.arrayContaining(['login', 'mfa_failed', 'refresh']));
  }, 30_000);

  it('a code cannot be used twice (replay protection)', async () => {
    ctx.advance(30_000);
    const code = totp(secret, ctx.now());
    const first = await json(await login(ctx, ADMIN_EMAIL));
    expect((await post(ctx, '/v1/auth/mfa', { mfaToken: first.mfaToken, code })).status).toBe(200);
    const second = await json(await login(ctx, ADMIN_EMAIL));
    const replay = await post(ctx, '/v1/auth/mfa', { mfaToken: second.mfaToken, code });
    expect(replay.status).toBe(401);
    expect((await json(replay)).error.code).toBe('invalid_mfa_code');
  }, 30_000);

  it('recovery codes work exactly once each (case and dashes do not matter)', async () => {
    const use = async (recoveryCode: string) => {
      const { mfaToken } = await json(await login(ctx, ADMIN_EMAIL));
      return post(ctx, '/v1/auth/mfa', { mfaToken, recoveryCode });
    };
    expect((await use(recoveryCodes[0]!)).status).toBe(200);
    const reused = await use(recoveryCodes[0]!);
    expect(reused.status).toBe(401);
    expect((await json(reused)).error.code).toBe('invalid_mfa_code');
    expect((await use(recoveryCodes[1]!.toUpperCase().replace('-', ' '))).status).toBe(200);
    expect((await use('aaaaa-bbbbb')).status).toBe(401);
    expect((await ctx.db.select().from(staffRecoveryCodes).where(eq(staffRecoveryCodes.userId, ownerId))).filter((r) => r.usedAt).length).toBe(2);
  }, 60_000);

  it('rejects bad tokens and malformed bodies', async () => {
    const owner = (await ctx.db.select().from(users).where(eq(users.id, ownerId)))[0]!;
    const expired = await signMfaToken(ctx.config, ownerId, Date.now() - 10 * 60 * 1000);
    const access = await signAccessToken(ctx.config, { sub: ownerId, role: 'owner' }, ctx.now());
    const code = totp(secret, ctx.now() + 300_000);
    for (const mfaToken of ['garbage', expired, access]) {
      const res = await post(ctx, '/v1/auth/mfa', { mfaToken, code });
      expect([mfaToken.slice(0, 10), res.status, (await json(res)).error.code]).toEqual([mfaToken.slice(0, 10), 401, 'invalid_mfa_token']);
    }
    const { mfaToken } = await json(await login(ctx, owner.email));
    expect((await post(ctx, '/v1/auth/mfa', { mfaToken })).status).toBe(422);
    expect((await post(ctx, '/v1/auth/mfa', { mfaToken, code, recoveryCode: 'aaaaa-bbbbb' })).status).toBe(422);
    expect((await post(ctx, '/v1/auth/mfa', { mfaToken, code: '12' })).status).toBe(422);
    expect((await post(ctx, '/v1/auth/mfa', { code })).status).toBe(422);
  });

  it('a colleague whose two-step login is reset must set it up again at their next login', async () => {
    const colleague = await makeUser(ctx, 'viewer', { email: 'viewer@example.com' });
    const { codes } = await enableTotp(ctx, colleague);
    expect(codes).toHaveLength(10);
    ctx.advance(15 * 60 * 1000);
    const first = await json(await login(ctx, 'viewer@example.com'));
    expect(first.mfaRequired).toBe(true);

    // The owner (two-step login is on for them) resets it.
    const ownerToken = await signAccessToken(ctx.config, { sub: ownerId, role: 'owner' }, ctx.now());
    const reset = await api(ctx, ownerToken, `/v1/admin/team/${colleague.id}/reset-mfa`, { body: {} });
    expect(reset.status).toBe(200);
    expect(await ctx.db.select().from(staffTotp).where(eq(staffTotp.userId, colleague.id))).toHaveLength(0);
    expect(await ctx.db.select().from(staffRecoveryCodes).where(eq(staffRecoveryCodes.userId, colleague.id))).toHaveLength(0);

    const again = await login(ctx, 'viewer@example.com');
    const body = await json(again);
    expect(body.mfaRequired).toBeUndefined();
    expect(body.mfaSetupRequired).toBe(true);
    expect((await api(ctx, body.accessToken, '/v1/admin/overview')).status).toBe(403);
  }, 30_000);

  it('a staff member suspended between the password and the code is refused', async () => {
    const staff = await makeUser(ctx, 'support', { email: 'sup@example.com' });
    const { secret: s } = await enableTotp(ctx, staff);
    const mfaToken = await signMfaToken(ctx.config, staff.id, ctx.now());
    await ctx.db.update(users).set({ status: 'suspended' }).where(eq(users.id, staff.id));
    ctx.advance(30_000);
    const res = await post(ctx, '/v1/auth/mfa', { mfaToken, code: totp(s, ctx.now()) });
    expect(res.status).toBe(401);
  });

  it('guessing codes is rate limited', async () => {
    const staff = await makeUser(ctx, 'viewer');
    await enableTotp(ctx, staff);
    const mfaToken = await signMfaToken(ctx.config, staff.id, ctx.now());
    const statuses: number[] = [];
    for (let i = 0; i < 12; i++) statuses.push((await post(ctx, '/v1/auth/mfa', { mfaToken, recoveryCode: `wrong-code-${i}` })).status);
    expect(statuses.slice(0, 10).every((s) => s === 401)).toBe(true);
    expect(statuses.slice(10)).toEqual([429, 429]);
  });
});

describe('DEV_SKIP_STAFF_MFA', () => {
  it('lets staff straight in (no challenge, no setup needed) even when two-step login is on', async () => {
    const ctx = await createTestContext(); // skip is on by default in tests
    const staff = await makeUser(ctx, 'manager', { email: 'mgr@example.com' });
    await enableTotp(ctx, staff);
    const res = await login(ctx, 'mgr@example.com');
    const body = await json(res);
    expect(body.mfaRequired).toBeUndefined();
    expect(body.mfaSetupRequired).toBeUndefined();
    expect(body.accessToken).toBeTruthy();
    expect((await api(ctx, body.accessToken, '/v1/admin/overview')).status).toBe(200);

    const noTotp = await makeUser(ctx, 'viewer', { email: 'v@example.com' });
    const token = await signAccessToken(ctx.config, { sub: noTotp.id, role: 'viewer' }, ctx.now());
    expect((await api(ctx, token, '/v1/admin/overview')).status).toBe(200);
    await ctx.close();
  }, 30_000);

  it('is ignored in production and parsed from the environment otherwise', () => {
    const base = { ACCESS_TOKEN_SECRET: 'admin-local-auth-secret-abcdefghijklmnopqrstuvwxyz' };
    try {
      resetConfigCache();
      expect(loadConfig({ ...base, NODE_ENV: 'production', DEV_SKIP_STAFF_MFA: 'true' }).DEV_SKIP_STAFF_MFA).toBe(false);
      resetConfigCache();
      expect(loadConfig({ ...base, NODE_ENV: 'development', DEV_SKIP_STAFF_MFA: 'true' }).DEV_SKIP_STAFF_MFA).toBe(true);
      resetConfigCache();
      expect(loadConfig({ ...base, NODE_ENV: 'development' }).DEV_SKIP_STAFF_MFA).toBe(false);
      resetConfigCache();
      expect(loadConfig({ ...base, NODE_ENV: 'development', DEV_SKIP_STAFF_MFA: 'false' }).DEV_SKIP_STAFF_MFA).toBe(false);
    } finally {
      resetConfigCache();
    }
  });
});

describe('sign-in history and token lifetimes', () => {
  it('records logins, failures (unknown identifiers only as a hash), logouts, refreshes and password resets', async () => {
    const ctx = await createTestContext();
    const d = await makeUser(ctx, 'user', { email: 'hist@example.com' });
    const ua = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36';

    const ok = await login(ctx, 'hist@example.com', PASSWORD, { 'User-Agent': ua, 'X-Forwarded-For': '203.0.113.7' });
    expect(ok.status).toBe(200);
    const cookie = extractRefreshCookie(ok)!;
    const body = await json(ok);
    const claims = decodeJwt(body.accessToken);
    expect(claims.exp! - claims.iat!).toBe(15 * 60); // dentists: 15 minutes
    expect(ok.headers.get('set-cookie')).toMatch(/Max-Age=2592000/); // dentists: 30 days
    const [s] = await ctx.db.select().from(sessions).where(eq(sessions.userId, d.id));
    expect(s!.expiresAt.getTime() - ctx.now()).toBe(30 * 24 * 60 * 60 * 1000);
    expect(s).toMatchObject({ deviceLabel: 'Chrome on Windows', ip: '203.0.113.7' });

    expect((await login(ctx, 'hist@example.com', 'Wrong-password-1', { 'X-Forwarded-For': '203.0.113.8' })).status).toBe(401);
    expect((await login(ctx, 'stranger@example.com', 'Wrong-password-1', { 'User-Agent': ua })).status).toBe(401);
    expect((await login(ctx, '01098765432', 'Wrong-password-1')).status).toBe(401);
    const refreshed = await ctx.app.request('/v1/auth/refresh', { method: 'POST', headers: { 'X-CC-Auth': '1', Cookie: `cc_refresh=${cookie}`, 'User-Agent': ua } });
    expect(refreshed.status).toBe(200);
    const out = await ctx.app.request('/v1/auth/logout', { method: 'POST', headers: { 'X-CC-Auth': '1', Cookie: `cc_refresh=${extractRefreshCookie(refreshed)}` } });
    expect(out.status).toBe(204);

    const events = await ctx.db.select().from(authEvents);
    const mine = events.filter((e) => e.userId === d.id).map((e) => e.type);
    expect(mine).toEqual(expect.arrayContaining(['login', 'login_failed', 'refresh', 'logout']));
    expect(events.find((e) => e.type === 'login')).toMatchObject({ userId: d.id, ip: '203.0.113.7', deviceLabel: 'Chrome on Windows', userAgent: ua });

    // Unknown identifiers: no user id, only a keyed hash; the raw text is nowhere.
    const strangers = events.filter((e) => e.type === 'login_failed' && e.userId === null);
    expect(strangers).toHaveLength(2);
    for (const e of strangers) expect(e.identifierHash).toMatch(/^[0-9a-f]{64}$/);
    expect(new Set(strangers.map((e) => e.identifierHash)).size).toBe(2);
    const dump = JSON.stringify(events);
    expect(dump).not.toContain('stranger@example.com');
    expect(dump).not.toContain('01098765432');
    expect(dump).not.toContain('Wrong-password-1');
    // A wrong password for a KNOWN account is tied to it (no hash needed).
    expect(events.find((e) => e.type === 'login_failed' && e.userId === d.id)!.identifierHash).toBeNull();
    await ctx.close();
  }, 60_000);

  it('logout and password reset are recorded', async () => {
    const ctx = await createTestContext();
    const d = await makeUser(ctx, 'user', { email: 'out@example.com' });
    const ok = await login(ctx, 'out@example.com');
    const out = await ctx.app.request('/v1/auth/logout', { method: 'POST', headers: { 'X-CC-Auth': '1', Cookie: `cc_refresh=${extractRefreshCookie(ok)}` } });
    expect(out.status).toBe(204);
    await post(ctx, '/v1/auth/forgot', { email: 'out@example.com' });
    const token = /token=([\w-]+)/.exec(ctx.mailer.lastTo('out@example.com')!.text)![1]!;
    expect((await post(ctx, '/v1/auth/reset', { token, password: 'Another-pass-77' })).status).toBe(200);
    const types = (await ctx.db.select().from(authEvents).where(eq(authEvents.userId, d.id))).map((e) => e.type);
    expect(types).toEqual(expect.arrayContaining(['login', 'logout', 'password_reset']));
    await ctx.close();
  }, 30_000);

  it('a dentist\'s login history shows in the console timeline (logins, failures) but never refreshes', async () => {
    const ctx = await createTestContext();
    const owner = await makeUser(ctx, 'owner');
    const d = await makeUser(ctx, 'user', { email: 'tl@example.com' });
    const ok = await login(ctx, 'tl@example.com');
    await login(ctx, 'tl@example.com', 'Wrong-password-1');
    await ctx.app.request('/v1/auth/refresh', { method: 'POST', headers: { 'X-CC-Auth': '1', Cookie: `cc_refresh=${extractRefreshCookie(ok)}` } });
    const detail = await json(await api(ctx, owner.token, `/v1/admin/users/${d.id}`));
    const kinds = detail.timeline.items.filter((t: any) => t.source === 'auth').map((t: any) => t.kind).sort();
    expect(kinds).toEqual(['login', 'login_failed']);
    expect(detail.sessions).toHaveLength(1);
    await ctx.close();
  }, 30_000);

  it('a two-step-login token is not an access token, and vice versa', async () => {
    const ctx = await createTestContext();
    const owner = await makeUser(ctx, 'owner');
    const mfa = await signMfaToken(ctx.config, owner.id, ctx.now());
    expect((await api(ctx, mfa, '/v1/me')).status).toBe(401);
    expect((await post(ctx, '/v1/auth/mfa', { mfaToken: owner.token, code: '123456' })).status).toBe(401);
    await ctx.close();
  });
});
