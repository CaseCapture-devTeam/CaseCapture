import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { createTestContext, type TestContext } from '../test/helpers.js';
import { PASSWORD, json, makeUser } from '../test/adminHelpers.js';
import { call } from '../test/teamHelpers.js';
import { emailChanges, emailVerifications, passwordResets, users } from '../db/schema.js';
import { hashToken } from '../lib/tokens.js';

/**
 * "Change my e-mail": `POST /v1/me/email-change` (password + new address, a link goes to the NEW address) and `POST /v1/auth/confirm-email` (the link).
 * The account changes only when the link is opened.
 */

let ctx: TestContext;
beforeEach(async () => {
  ctx = await createTestContext({ simpleCatalogue: true });
});
afterEach(async () => {
  vi.restoreAllMocks();
  await ctx.close();
});

const HOUR = 3_600_000;
const request = (token: string | null, newEmail: unknown, password: unknown = PASSWORD) => call(ctx, token, 'POST', '/v1/me/email-change', { newEmail, password });
const confirm = (token: unknown) => call(ctx, null, 'POST', '/v1/auth/confirm-email', { token });
const tokenFrom = (to: string) => new URL(ctx.mailer.lastTo(to)!.text.match(/https?:\/\/\S+/)![0]).searchParams.get('token')!;
const userRow = async (id: string) => (await ctx.db.select().from(users).where(eq(users.id, id)))[0]!;
const login = (identifier: string) => call(ctx, null, 'POST', '/v1/auth/login', { identifier, password: PASSWORD });

describe('POST /v1/me/email-change', () => {
  it('records the request and mails the link to the NEW address and a plain notice to the old one; the account does not change yet', async () => {
    const u = await makeUser(ctx, 'user', { email: 'old@example.com', emailVerifiedAt: null });
    const res = await request(u.token, 'New.Address@Example.com');
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(await json(res)).toEqual({ ok: true });

    // the link went to the new address (lower-cased), valid for 24 hours, and only its hash is kept
    const mail = ctx.mailer.lastTo('new.address@example.com')!;
    expect(mail.subject).toContain('Confirm your new CaseCapture email');
    expect(mail.text).toContain('/confirm-email?token=');
    const token = tokenFrom('new.address@example.com');
    const [row] = await ctx.db.select().from(emailChanges);
    expect(row).toMatchObject({ userId: u.id, newEmail: 'new.address@example.com', tokenHash: hashToken(token), usedAt: null });
    expect(row!.expiresAt.getTime() - ctx.now()).toBe(24 * HOUR);
    expect(JSON.stringify(row)).not.toContain(token);

    // the old address got a plain notice: no link, no token, the new address only masked
    const notice = ctx.mailer.lastTo('old@example.com')!;
    expect(notice.text).toContain('n***@example.com');
    expect(notice.text).not.toContain('new.address@example.com');
    expect(notice.text).not.toContain('confirm-email');
    expect(notice.text).not.toContain(token);
    expect(notice.text).toContain('change your password');
    expect(ctx.mailer.sent).toHaveLength(2);

    // nothing about the account changed: same address, still unverified, the old address still signs in
    expect(await userRow(u.id)).toMatchObject({ email: 'old@example.com', emailVerifiedAt: null });
    expect((await login('old@example.com')).status).toBe(200);
    expect((await login('new.address@example.com')).status).toBe(401);
  });

  it('403 invalid_credentials for a wrong password (not 401, so the app does not take it for an ended session and send it twice); nothing is written or sent and the answer repeats nothing', async () => {
    const u = await makeUser(ctx, 'user');
    const res = await request(u.token, 'new@example.com', 'Wrong-horse-MARKER-9');
    expect(res.status).toBe(403);
    const text = await res.text();
    expect(JSON.parse(text).error.code).toBe('invalid_credentials');
    expect(text).not.toContain('MARKER');
    expect(await ctx.db.select().from(emailChanges)).toEqual([]);
    expect(ctx.mailer.sent).toEqual([]);
  });

  it('an address that another account uses (in any letter case) gets the very same answer as a success, and writes and sends nothing', async () => {
    const u = await makeUser(ctx, 'user');
    await makeUser(ctx, 'user', { email: 'Taken.Colleague@Example.com' });
    const taken = await request(u.token, 'taken.colleague@example.com');
    const free = await request(u.token, 'free@example.com');
    expect([taken.status, await json(taken)]).toEqual([free.status, { ok: true }]);
    // only the free one left a request and sent mail
    expect((await ctx.db.select().from(emailChanges)).map((r) => r.newEmail)).toEqual(['free@example.com']);
    expect(ctx.mailer.sent.map((m) => m.to).sort()).toEqual([u.email, 'free@example.com'].sort());
    expect(ctx.mailer.lastTo('taken.colleague@example.com')).toBeUndefined();
  });

  it('422 email_unchanged for the address the account already has (any case), 422 for a bad address, an unknown key, no password or no body', async () => {
    const u = await makeUser(ctx, 'user', { email: 'mine@example.com' });
    const same = await request(u.token, 'MINE@example.com');
    expect(same.status).toBe(422);
    expect((await json(same)).error.code).toBe('email_unchanged');
    // The limit counts every request, refusals too, so each further try is made by a new account.
    const fresh = async () => (await makeUser(ctx, 'user')).token;
    const bad = await request(await fresh(), 'not-an-email');
    expect(bad.status).toBe(422);
    expect((await json(bad)).error.fields).toEqual([{ path: 'newEmail', code: 'email_invalid' }]);
    expect((await call(ctx, await fresh(), 'POST', '/v1/me/email-change', { newEmail: 'a@b.com', password: PASSWORD, extra: 1 })).status).toBe(422);
    expect((await call(ctx, await fresh(), 'POST', '/v1/me/email-change', { newEmail: 'a@b.com' })).status).toBe(422);
    expect((await call(ctx, await fresh(), 'POST', '/v1/me/email-change', { newEmail: 'a@b.com', password: '' })).status).toBe(422);
    expect((await call(ctx, await fresh(), 'POST', '/v1/me/email-change')).status).toBe(422);
    expect(ctx.mailer.sent).toEqual([]);
  });

  it('401 without a login or with a bad token', async () => {
    expect((await request(null, 'a@b.com')).status).toBe(401);
    expect((await request('not-a-token', 'a@b.com')).status).toBe(401);
  });

  it('a newer request replaces the older open one: the older link stops working', async () => {
    const u = await makeUser(ctx, 'user');
    await request(u.token, 'first@example.com');
    const firstToken = tokenFrom('first@example.com');
    await request(u.token, 'second@example.com');
    expect((await ctx.db.select().from(emailChanges)).map((r) => r.newEmail)).toEqual(['second@example.com']);
    expect((await confirm(firstToken)).status).toBe(400);
    expect((await confirm(tokenFrom('second@example.com'))).status).toBe(200);
    expect((await userRow(u.id)).email).toBe('second@example.com');
  });

  it('3 requests per hour per account, right or wrong; another account is not slowed down', async () => {
    const u = await makeUser(ctx, 'user');
    const other = await makeUser(ctx, 'user');
    expect((await request(u.token, 'a1@example.com')).status).toBe(200);
    expect((await request(u.token, 'a2@example.com', 'wrong-password-1')).status).toBe(403);
    expect((await request(u.token, 'a3@example.com')).status).toBe(200);
    const limited = await request(u.token, 'a4@example.com');
    expect(limited.status).toBe(429);
    expect((await json(limited)).error.code).toBe('rate_limited');
    expect((await request(other.token, 'b1@example.com')).status).toBe(200);
    ctx.advance(HOUR + 1000);
    expect((await request(u.token, 'a5@example.com')).status).toBe(200);
  });

  it('if the confirmation mail cannot be sent the request fails; if only the notice to the old address fails, it still succeeds', async () => {
    const u = await makeUser(ctx, 'user', { email: 'old@example.com' });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    ctx.mailer.failWhen = (m) => m.to === 'old@example.com';
    expect((await request(u.token, 'new1@example.com')).status).toBe(200);
    expect(ctx.mailer.lastTo('new1@example.com')).toBeDefined();
    ctx.mailer.failWhen = (m) => m.to === 'new2@example.com';
    expect((await request(u.token, 'new2@example.com')).status).toBeGreaterThanOrEqual(500);
  });
});

describe('POST /v1/auth/confirm-email', () => {
  async function pending(email = 'old@example.com', to = 'new@example.com', overrides: Partial<typeof users.$inferInsert> = {}) {
    const u = await makeUser(ctx, 'user', { email, ...overrides });
    expect((await request(u.token, to)).status).toBe(200);
    return { u, token: tokenFrom(to) };
  }

  it('opening the link moves the account: the new address is the e-mail and counts as verified, the old address no longer signs in', async () => {
    const { u, token } = await pending('old@example.com', 'new@example.com', { emailVerifiedAt: null });
    const res = await confirm(token);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(await json(res)).toEqual({ ok: true, email: 'new@example.com' });
    const row = await userRow(u.id);
    expect(row.email).toBe('new@example.com');
    expect(row.emailVerifiedAt?.getTime()).toBe(ctx.now());
    expect((await login('new@example.com')).status).toBe(200);
    expect((await login('old@example.com')).status).toBe(401);
    // the session of a signed-in device shows the new address
    const me = await json(await call(ctx, u.token, 'GET', '/v1/me'));
    expect(me.user).toMatchObject({ email: 'new@example.com', emailVerified: true });
  });

  it('a link works once; the same link again is a 400 invalid_token and changes nothing', async () => {
    const { u, token } = await pending();
    expect((await confirm(token)).status).toBe(200);
    // the address is changed back by hand; the used link must not move the account again
    await ctx.db.update(users).set({ email: 'back@example.com' }).where(eq(users.id, u.id));
    const again = await confirm(token);
    expect(again.status).toBe(400);
    expect((await json(again)).error.code).toBe('invalid_token');
    expect((await userRow(u.id)).email).toBe('back@example.com');
  });

  it('a link older than 24 hours is dead; one just inside works', async () => {
    const a = await pending('a-old@example.com', 'a-new@example.com');
    ctx.advance(24 * HOUR + 1);
    expect((await confirm(a.token)).status).toBe(400);
    expect((await userRow(a.u.id)).email).toBe('a-old@example.com');
    const b = await pending('b-old@example.com', 'b-new@example.com');
    ctx.advance(24 * HOUR);
    expect((await confirm(b.token)).status).toBe(200);
  });

  it('an unknown token is a 400; an empty, missing, oversized or extra-key body is a 422', async () => {
    expect((await confirm('x'.repeat(43))).status).toBe(400);
    expect((await confirm('')).status).toBe(422);
    expect((await confirm(undefined)).status).toBe(422);
    expect((await confirm('x'.repeat(201))).status).toBe(422);
    expect((await call(ctx, null, 'POST', '/v1/auth/confirm-email', { token: 'abc', extra: 1 })).status).toBe(422);
  });

  it('409 email_taken when someone took the address after the request: nothing changes and the link stays unused', async () => {
    const { u, token } = await pending();
    await makeUser(ctx, 'user', { email: 'New@Example.com' });
    const res = await confirm(token);
    expect(res.status).toBe(409);
    expect((await json(res)).error.code).toBe('email_taken');
    expect((await userRow(u.id)).email).toBe('old@example.com');
    expect((await ctx.db.select().from(emailChanges))[0]!.usedAt).toBeNull();
  });

  it('closes the other links that went to the old address: a pending reset link and verification link stop working', async () => {
    const { u, token } = await pending('old@example.com', 'new@example.com', { emailVerifiedAt: null });
    expect((await call(ctx, null, 'POST', '/v1/auth/forgot', { email: 'old@example.com' })).status).toBe(200);
    await ctx.db.insert(emailVerifications).values({ userId: u.id, tokenHash: 'verify-hash', expiresAt: new Date(ctx.now() + HOUR) });
    const resetToken = tokenFrom('old@example.com');
    expect((await confirm(token)).status).toBe(200);
    expect((await call(ctx, null, 'POST', '/v1/auth/reset', { token: resetToken, password: 'Brand-new-pass-9' })).status).toBe(400);
    expect((await ctx.db.select().from(passwordResets).where(eq(passwordResets.userId, u.id))).every((r) => r.usedAt !== null)).toBe(true);
    expect((await ctx.db.select().from(emailVerifications).where(eq(emailVerifications.userId, u.id))).every((r) => r.usedAt !== null)).toBe(true);
    expect((await ctx.db.select().from(emailChanges).where(eq(emailChanges.userId, u.id))).every((r) => r.usedAt !== null)).toBe(true);
  });

  it('claims the shared-case invitations sent to the new address', async () => {
    const { u, token } = await pending();
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect((await confirm(token)).status).toBe(200);
    // the claim ran without trouble (it logs only when it fails)
    expect(spy).not.toHaveBeenCalled();
    expect((await userRow(u.id)).email).toBe('new@example.com');
  });

  it('public (no login needed) and limited to 20 tries per hour per address of the caller', async () => {
    for (let i = 0; i < 20; i++) expect((await confirm(`unknown-${i}`)).status).toBe(400);
    const limited = await confirm('unknown-21');
    expect(limited.status).toBe(429);
    expect((await json(limited)).error.code).toBe('rate_limited');
    ctx.advance(HOUR + 1000);
    expect((await confirm('unknown-22')).status).toBe(400);
  });
});

describe('privacy of the e-mail change', () => {
  it('the token, the password and the new address never reach a log line, and the password is in no answer', async () => {
    const logs: string[] = [];
    for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
      vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
        logs.push(args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a, (_k, v) => (v instanceof Error ? v.message : v)))).join(' '));
      });
    }
    const u = await makeUser(ctx, 'user', { email: 'old@example.com' });
    const answers = [
      await (await request(u.token, 'secret.new@example.com', 'Guess-LOGGED-MARKER-1')).text(),
      await (await request(u.token, 'secret.new@example.com')).text(),
    ];
    const token = tokenFrom('secret.new@example.com');
    ctx.mailer.failWhen = (m) => m.to === 'old@example.com';
    await request(u.token, 'secret.new@example.com'); // the notice fails and is logged by name only
    ctx.mailer.failWhen = null;
    const token2 = tokenFrom('secret.new@example.com');
    answers.push(await (await confirm(token2)).text(), await (await confirm(token2)).text(), await (await confirm('unknown-LOGGED-MARKER-2')).text());
    for (const text of logs) {
      for (const secret of [token, token2, PASSWORD, 'LOGGED-MARKER', 'secret.new@example.com']) expect(text).not.toContain(secret);
    }
    for (const text of answers) expect(text).not.toContain('LOGGED-MARKER-1');
    expect(await ctx.db.select({ n: sql<number>`count(*)` }).from(emailChanges)).toEqual([{ n: 1 }]);
  });
});
