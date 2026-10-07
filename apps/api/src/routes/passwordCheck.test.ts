import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sql } from 'drizzle-orm';
import { createTestContext, type TestContext } from '../test/helpers.js';
import { PASSWORD, json, makeUser } from '../test/adminHelpers.js';
import { call } from '../test/teamHelpers.js';

/** `POST /v1/me/password-check`: "is this my current password?", the same check as the login, for a signed-in dentist. */

let ctx: TestContext;
beforeEach(async () => {
  ctx = await createTestContext({ simpleCatalogue: true });
});
afterEach(async () => {
  vi.restoreAllMocks();
  await ctx.close();
});

const check = (token: string | null, password: unknown) => call(ctx, token, 'POST', '/v1/me/password-check', { password });

describe('POST /v1/me/password-check', () => {
  it('204 with no body for the current password, never cached', async () => {
    const u = await makeUser(ctx, 'user');
    const res = await check(u.token, PASSWORD);
    expect(res.status).toBe(204);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(await res.text()).toBe('');
  });

  it('401 invalid_credentials for a wrong password (the answer repeats nothing), the same as a wrong login', async () => {
    const u = await makeUser(ctx, 'user');
    const res = await check(u.token, 'Wrong-horse-MARKER-9');
    expect(res.status).toBe(401);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    const text = await res.text();
    expect(JSON.parse(text).error.code).toBe('invalid_credentials');
    expect(text).not.toContain('MARKER');
    const login = await call(ctx, null, 'POST', '/v1/auth/login', { identifier: u.email, password: 'Wrong-horse-MARKER-9' });
    expect([login.status, (await json(login)).error.code]).toEqual([401, 'invalid_credentials']);
  });

  it('follows the password: after a reset the old one is refused and the new one is accepted', async () => {
    const u = await makeUser(ctx, 'user');
    expect((await call(ctx, null, 'POST', '/v1/auth/forgot', { email: u.email })).status).toBe(200);
    const token = new URL(ctx.mailer.lastTo(u.email)!.text.match(/https?:\/\/\S+/)![0]).searchParams.get('token')!;
    expect((await call(ctx, null, 'POST', '/v1/auth/reset', { token, password: 'newpassword1' })).status).toBe(200);
    // a reset signs every session out; the token minted for the test is still a valid access token for this check
    expect((await check(u.token, PASSWORD)).status).toBe(401);
    expect((await check(u.token, 'newpassword1')).status).toBe(204);
  });

  it('checks the caller\'s own password only, and a valid token of an account that no longer exists is a 401 too', async () => {
    const a = await makeUser(ctx, 'user');
    const b = await makeUser(ctx, 'user');
    expect((await check(a.token, PASSWORD)).status).toBe(204);
    const gone = await makeUser(ctx, 'user');
    await ctx.db.run(sql`delete from users where id = ${gone.id}`);
    expect((await check(gone.token, PASSWORD)).status).toBe(401);
    expect((await check(b.token, PASSWORD)).status).toBe(204);
  });

  it('401 without a login or with a bad token', async () => {
    expect((await check(null, PASSWORD)).status).toBe(401);
    expect((await check('not-a-token', PASSWORD)).status).toBe(401);
  });

  it('422 for no password, an empty one, one over 200 characters, a number, an unknown key, an empty body or not JSON', async () => {
    // The limit counts every request, refusals too, so each try is made by a new account.
    const send = async (body: unknown) => call(ctx, (await makeUser(ctx, 'user')).token, 'POST', '/v1/me/password-check', body);
    expect((await send({ password: '' })).status).toBe(422);
    expect((await send({ password: 12345678 })).status).toBe(422);
    expect((await send({})).status).toBe(422);
    expect((await send({ password: PASSWORD, extra: 1 })).status).toBe(422);
    expect((await send(undefined)).status).toBe(422);
    const long = await send({ password: 'x'.repeat(201) });
    expect(long.status).toBe(422);
    expect((await json(long)).error.fields).toEqual([{ path: 'password', code: 'password_too_long' }]);
    // exactly 200 characters is a normal (wrong) password
    expect((await send({ password: 'x'.repeat(200) })).status).toBe(401);
  });

  it('allows 5 tries in 10 minutes per account, right or wrong, then 429 (even for the right password); another account is not affected; the window passes', async () => {
    const u = await makeUser(ctx, 'user');
    const other = await makeUser(ctx, 'user');
    for (let i = 0; i < 4; i++) expect((await check(u.token, `wrong-${i}`)).status).toBe(401);
    expect((await check(u.token, PASSWORD)).status).toBe(204);
    const refused = await check(u.token, PASSWORD);
    expect(refused.status).toBe(429);
    expect((await json(refused)).error.code).toBe('rate_limited');
    expect((await check(other.token, PASSWORD)).status).toBe(204);
    ctx.advance(9 * 60_000);
    expect((await check(u.token, PASSWORD)).status).toBe(429);
    ctx.advance(61_000);
    expect((await check(u.token, PASSWORD)).status).toBe(204);
  });

  it('never logs the password it was given, right or wrong, nor puts it in an answer', async () => {
    const logs: string[] = [];
    for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
      vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
        logs.push(args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a, (_k, v) => (v instanceof Error ? v.message : v)))).join(' '));
      });
    }
    const u = await makeUser(ctx, 'user');
    const answers = [await (await check(u.token, 'Guess-LOGGED-MARKER-1')).text(), await (await check(u.token, 'x'.repeat(250))).text(), await (await check(u.token, PASSWORD)).text()];
    for (const text of [...answers, ...logs]) {
      expect(text).not.toContain('LOGGED-MARKER');
      expect(text).not.toContain(PASSWORD);
    }
  });
});
