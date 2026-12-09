import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestContext, type TestContext } from '../test/helpers.js';
import { api, json, makeUser } from '../test/adminHelpers.js';
import { users } from '../db/schema.js';
import { signLinkToken, signUnsubscribeToken, verifyLinkToken, verifyUnsubscribeToken } from '../lib/unsubscribe.js';

const SECRET = { ACCESS_TOKEN_SECRET: randomUUID().replace(/-/g, '') + randomUUID().replace(/-/g, '') };

describe('marketing email consent: who is opted in, and when they chose', () => {
  let ctx: TestContext;
  beforeAll(async () => {
    ctx = await createTestContext({ simpleCatalogue: true });
  });
  afterAll(() => ctx.close());

  const rowOf = async (id: string) => (await ctx.db.select().from(users).where(eq(users.id, id)))[0]!;

  it('a new account starts with "Send me tips and offers" UNTICKED and no recorded choice', async () => {
    const res = await ctx.app.request('/v1/auth/register', {
      method: 'POST',
      headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', 'Content-Type': 'application/json', 'X-CC-Auth': '1' },
      body: JSON.stringify({ name: 'Dr Mona Ali', phone: '01012345678', email: 'mona@example.com', password: 'goodpass1' }),
    });
    expect(res.status).toBe(201);
    const body = await json(res);
    expect(body.user.marketingOptIn).toBe(false);
    const row = await rowOf(body.user.id);
    expect(row.marketingOptIn).toBe(false);
    expect(row.marketingOptInAt).toBeNull();
    // the account email is an account email: no marketing headers
    const mail = ctx.mailer.lastTo('mona@example.com')!;
    expect(mail.headers).toBeUndefined();
    expect(mail.text).not.toMatch(/unsubscribe/i);
  });

  it('records the time when the dentist changes the box, and keeps it when they save the same answer again', async () => {
    const dentist = await makeUser(ctx, 'user', { marketingOptIn: false, marketingOptInAt: null });
    const patch = (marketingOptIn: boolean) => api(ctx, dentist.token, '/v1/me/profile', { method: 'PATCH', body: { marketingOptIn } });

    const t1 = ctx.now();
    expect((await patch(true)).status).toBe(200);
    expect(await rowOf(dentist.id)).toMatchObject({ marketingOptIn: true, marketingOptInAt: new Date(t1) });

    ctx.advance(60_000);
    expect((await patch(true)).status).toBe(200); // same answer: the time stays
    expect((await rowOf(dentist.id)).marketingOptInAt).toEqual(new Date(t1));

    ctx.advance(60_000);
    const t3 = ctx.now();
    expect((await patch(false)).status).toBe(200);
    expect(await rowOf(dentist.id)).toMatchObject({ marketingOptIn: false, marketingOptInAt: new Date(t3) });
  });

  it('the first time a dentist with no recorded choice saves the profile, the choice (even "no") gets a time; a profile save without the box leaves it alone', async () => {
    const dentist = await makeUser(ctx, 'user', { marketingOptIn: false, marketingOptInAt: null });
    expect((await api(ctx, dentist.token, '/v1/me/profile', { method: 'PATCH', body: { city: 'Cairo' } })).status).toBe(200);
    expect((await rowOf(dentist.id)).marketingOptInAt).toBeNull();
    expect((await api(ctx, dentist.token, '/v1/me/profile', { method: 'PATCH', body: { marketingOptIn: false } })).status).toBe(200);
    expect((await rowOf(dentist.id)).marketingOptInAt).toEqual(new Date(ctx.now()));
  });
});

describe('the unsubscribe token (stateless HMAC)', () => {
  const id = randomUUID();

  it('verifies a token it made, and returns the user id inside', async () => {
    const token = await signUnsubscribeToken(SECRET, id);
    expect(token.startsWith(`${id}.`)).toBe(true);
    expect(await verifyUnsubscribeToken(SECRET, token)).toBe(id);
  });

  it('does not expire (an old email still unsubscribes)', async () => {
    const token = await signUnsubscribeToken(SECRET, id);
    // nothing in the token depends on time: the same user always gets the same token
    expect(await signUnsubscribeToken(SECRET, id)).toBe(token);
  });

  it('refuses a tampered id, a tampered signature, a signature from another secret, and malformed text', async () => {
    const token = await signUnsubscribeToken(SECRET, id);
    const signature = token.slice(id.length + 1);
    expect(await verifyUnsubscribeToken(SECRET, `${randomUUID()}.${signature}`)).toBeNull();
    expect(await verifyUnsubscribeToken(SECRET, `${id}.${signature.slice(0, -2)}AA`)).toBeNull();
    expect(await verifyUnsubscribeToken({ ACCESS_TOKEN_SECRET: 'another-local-access-token-secret-abcdefghijklmnopqrstuvwxyz' }, token)).toBeNull();
    for (const bad of ['', 'abc', `${id}`, `${id}.`, `not-a-uuid.${signature}`, `${id}.${'A'.repeat(300)}`, `${id}.%%%`]) {
      expect(await verifyUnsubscribeToken(SECRET, bad)).toBeNull();
    }
  });

  it('a token made for another purpose can never unsubscribe anyone', async () => {
    const other = await signLinkToken(SECRET, 'verify', id);
    expect(await verifyLinkToken(SECRET, 'verify', other)).toBe(id);
    expect(await verifyUnsubscribeToken(SECRET, other)).toBeNull();
  });
});

describe('GET / POST /v1/public/unsubscribe', () => {
  let ctx: TestContext;
  beforeAll(async () => {
    ctx = await createTestContext({ simpleCatalogue: true });
  });
  afterAll(() => ctx.close());

  const optedIn = () => makeUser(ctx, 'user', { marketingOptIn: true, marketingOptInAt: new Date(ctx.now() - 86_400_000) });
  const rowOf = async (id: string) => (await ctx.db.select().from(users).where(eq(users.id, id)))[0]!;
  const post = (token: string, init: { body?: string; type?: string } = {}) =>
    ctx.app.request(`/v1/public/unsubscribe?token=${encodeURIComponent(token)}`, {
      method: 'POST',
      headers: init.type ? { 'Content-Type': init.type } : {},
      body: init.body,
    });

  it('the one-click POST (RFC 8058 form body) turns marketing email off and records the time', async () => {
    const dentist = await optedIn();
    const token = await signUnsubscribeToken(ctx.config, dentist.id);
    const res = await post(token, { body: 'List-Unsubscribe=One-Click', type: 'application/x-www-form-urlencoded' });
    expect(res.status).toBe(200);
    expect(await json(res)).toEqual({ ok: true });
    expect(await rowOf(dentist.id)).toMatchObject({ marketingOptIn: false, marketingOptInAt: new Date(ctx.now()) });
  });

  it('is idempotent: a second call answers the same and keeps the first time', async () => {
    const dentist = await optedIn();
    const token = await signUnsubscribeToken(ctx.config, dentist.id);
    const first = ctx.now();
    expect((await post(token)).status).toBe(200);
    ctx.advance(3_600_000);
    const again = await post(token);
    expect(again.status).toBe(200);
    expect(await json(again)).toEqual({ ok: true });
    expect((await rowOf(dentist.id)).marketingOptInAt).toEqual(new Date(first));
  });

  it('answers success for a well-signed id that has no account, so it never tells whether an account exists', async () => {
    const token = await signUnsubscribeToken(ctx.config, randomUUID());
    const res = await post(token);
    expect(res.status).toBe(200);
    expect(await json(res)).toEqual({ ok: true });
  });

  it('refuses a missing, tampered or foreign token with 400 invalid_token and changes nothing', async () => {
    const dentist = await optedIn();
    const good = await signUnsubscribeToken(ctx.config, dentist.id);
    for (const bad of ['', 'garbage', `${dentist.id}.AAAA`, `${randomUUID()}.${good.split('.')[1]}`, await signLinkToken(ctx.config, 'other', dentist.id)]) {
      const res = await post(bad);
      expect(res.status).toBe(400);
      expect((await json(res)).error.code).toBe('invalid_token');
    }
    expect((await rowOf(dentist.id)).marketingOptIn).toBe(true);
  });

  it('GET changes nothing: JSON for a good link, 400 for a bad one, and a person\'s browser is sent to the web page', async () => {
    const dentist = await optedIn();
    const token = await signUnsubscribeToken(ctx.config, dentist.id);
    const ok = await ctx.app.request(`/v1/public/unsubscribe?token=${encodeURIComponent(token)}`);
    expect(ok.status).toBe(200);
    expect(await json(ok)).toEqual({ valid: true, action: 'unsubscribe' });
    expect((await ctx.app.request('/v1/public/unsubscribe?token=nope')).status).toBe(400);

    const browser = await ctx.app.request(`/v1/public/unsubscribe?token=${encodeURIComponent(token)}`, { headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', Accept: 'text/html,application/xhtml+xml' }, redirect: 'manual' });
    expect(browser.status).toBe(302);
    expect(browser.headers.get('location')).toBe(`${ctx.config.APP_URL}/unsubscribe?token=${encodeURIComponent(token)}`);
    expect((await rowOf(dentist.id)).marketingOptIn).toBe(true);
  });

  it('is rate limited (a flood from one address gets 429)', async () => {
    const flood = await createTestContext({ simpleCatalogue: true });
    try {
      let last = 200;
      for (let i = 0; i < 125; i++) last = (await flood.app.request('/v1/public/unsubscribe?token=nope', { method: 'POST' })).status;
      expect(last).toBe(429);
    } finally {
      await flood.close();
    }
  });
});
