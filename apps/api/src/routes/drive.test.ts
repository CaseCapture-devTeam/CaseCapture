import { sql } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { createTestContext, type TestContext } from '../test/helpers.js';
import { api, json, makeUser } from '../test/adminHelpers.js';
import { DRIVE_TOKEN_RATE_LIMIT_PER_MINUTE, GOOGLE_TOKEN_URL, allowedDriveRedirects } from './drive.js';

const SECRET = 'GOCSPX-super-secret-value';
const CLIENT = '123-abc.apps.googleusercontent.com';
const VERIFIER = 'v'.repeat(64);
const REDIRECT = 'http://localhost:5173/oauth/drive';

interface Call {
  url: string;
  method?: string;
  form: Record<string, string>;
  headers: Record<string, string>;
}

/** A fake Google: records what was sent and answers with what the test says (or fails like a dead network). */
function fakeGoogle(answer: { status?: number; body?: unknown } | (() => never)) {
  const calls: Call[] = [];
  const impl = (async (url: string | URL | Request, init?: RequestInit) => {
    if (typeof answer === 'function') answer();
    calls.push({
      url: String(url),
      method: init?.method,
      form: Object.fromEntries(new URLSearchParams(String(init?.body ?? ''))),
      headers: Object.fromEntries(new Headers(init?.headers).entries()),
    });
    const a = answer as { status?: number; body?: unknown };
    return new Response(JSON.stringify(a.body ?? {}), { status: a.status ?? 200, headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', 'Content-Type': 'application/json', 'X-CC-Auth': '1' } });
  }) as typeof fetch;
  return { calls, impl };
}

const OK = { access_token: 'ya29.access', expires_in: 3599, refresh_token: '1//refresh-key', scope: 'https://www.googleapis.com/auth/drive.file', token_type: 'Bearer' };
const codeBody = (over: Record<string, unknown> = {}) => ({ grant: 'code', code: '4/0AX-code', codeVerifier: VERIFIER, redirectUri: REDIRECT, ...over });

let ctx: TestContext | undefined;
afterEach(async () => {
  await ctx?.close();
  ctx = undefined;
});

async function setup(google: ReturnType<typeof fakeGoogle>, config: Record<string, unknown> = { GOOGLE_CLIENT_ID: CLIENT, GOOGLE_CLIENT_SECRET: SECRET }) {
  ctx = await createTestContext({ fetch: google.impl, config });
  return { ctx, dentist: await makeUser(ctx, 'user') };
}

/** Number of rows in every table, to prove the route writes nothing. */
async function rowCounts(c: TestContext) {
  const tables = (await c.db.all<{ name: string }>(sql`select name from sqlite_master where type = 'table' and name not like 'sqlite_%'`)).map((r) => r.name);
  const out: Record<string, number> = {};
  for (const t of tables) out[t] = (await c.db.all<{ n: number }>(sql.raw(`select count(*) as n from "${t}"`)))[0]!.n;
  return out;
}

describe('POST /v1/drive/token', () => {
  it('needs a signed-in account (401)', async () => {
    const google = fakeGoogle({ body: OK });
    const { ctx } = await setup(google);
    const res = await api(ctx, null, '/v1/drive/token', { body: codeBody() });
    expect(res.status).toBe(401);
    expect(res.headers.get('cache-control')).toContain('no-store');
    expect(google.calls).toHaveLength(0);
  });

  it('exchanges a code: sends exactly the right form to Google and returns only the four fields', async () => {
    const google = fakeGoogle({ body: OK });
    const { ctx, dentist } = await setup(google);
    const before = await rowCounts(ctx);

    const res = await api(ctx, dentist.token, '/v1/drive/token', { body: codeBody() });
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toContain('no-store');
    const text = await res.text();
    expect(JSON.parse(text)).toEqual({ accessToken: 'ya29.access', expiresIn: 3599, refreshToken: '1//refresh-key', scope: 'https://www.googleapis.com/auth/drive.file' });
    // The secret never appears in what goes back to the browser.
    expect(text).not.toContain(SECRET);

    expect(google.calls).toHaveLength(1);
    expect(google.calls[0]!.url).toBe(GOOGLE_TOKEN_URL);
    expect(google.calls[0]!.method).toBe('POST');
    expect(google.calls[0]!.headers['content-type']).toBe('application/x-www-form-urlencoded');
    expect(google.calls[0]!.form).toEqual({
      grant_type: 'authorization_code',
      code: '4/0AX-code',
      code_verifier: VERIFIER,
      redirect_uri: REDIRECT,
      client_id: CLIENT,
      client_secret: SECRET,
    });
    // Nothing is stored.
    expect(await rowCounts(ctx)).toEqual(before);
  });

  it('refreshes: sends the refresh form; an answer without a new key returns no refreshToken', async () => {
    const google = fakeGoogle({ body: { access_token: 'ya29.new', expires_in: 3600, scope: 'https://www.googleapis.com/auth/drive.file', token_type: 'Bearer' } });
    const { ctx, dentist } = await setup(google);
    const before = await rowCounts(ctx);
    const res = await api(ctx, dentist.token, '/v1/drive/token', { body: { grant: 'refresh', refreshToken: '1//refresh-key' } });
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body).toEqual({ accessToken: 'ya29.new', expiresIn: 3600, scope: 'https://www.googleapis.com/auth/drive.file' });
    expect('refreshToken' in body).toBe(false);
    expect(google.calls[0]!.form).toEqual({ grant_type: 'refresh_token', refresh_token: '1//refresh-key', client_id: CLIENT, client_secret: SECRET });
    expect(await rowCounts(ctx)).toEqual(before);
  });

  it('only accepts our own redirect addresses (the public app address and the web origin), nothing else', async () => {
    const google = fakeGoogle({ body: OK });
    const { ctx, dentist } = await setup(google, {
      GOOGLE_CLIENT_ID: CLIENT,
      GOOGLE_CLIENT_SECRET: SECRET,
      APP_URL: 'https://casecapture.pages.dev',
      WEB_ORIGIN: 'https://casecapture-preview.fayoum.workers.dev',
    });
    expect(allowedDriveRedirects(ctx.config)).toEqual(['https://casecapture.pages.dev/oauth/drive', 'https://casecapture-preview.fayoum.workers.dev/oauth/drive']);
    for (const bad of ['https://evil.example/oauth/drive', 'https://casecapture.pages.dev/oauth/drive/x', 'https://casecapture.pages.dev/', 'https://casecapture.pages.dev.evil.example/oauth/drive', 'http://localhost:5173/oauth/drive']) {
      const res = await api(ctx, dentist.token, '/v1/drive/token', { body: codeBody({ redirectUri: bad }) });
      expect(res.status, bad).toBe(422);
      expect((await json(res)).error.fields).toEqual([{ path: 'redirectUri', code: 'redirect_not_allowed' }]);
    }
    expect(google.calls).toHaveLength(0);
    for (const good of ['https://casecapture.pages.dev/oauth/drive', 'https://casecapture-preview.fayoum.workers.dev/oauth/drive']) {
      expect((await api(ctx, dentist.token, '/v1/drive/token', { body: codeBody({ redirectUri: good }) })).status, good).toBe(200);
    }
  });

  it('validates the body (unknown grants, missing fields, extra keys)', async () => {
    const google = fakeGoogle({ body: OK });
    const { ctx, dentist } = await setup(google);
    for (const body of [{ grant: 'password' }, { grant: 'code', code: 'x' }, { grant: 'refresh' }, { grant: 'refresh', refreshToken: 'r', client_secret: 'mine' }, codeBody({ codeVerifier: 'short' })]) {
      expect((await api(ctx, dentist.token, '/v1/drive/token', { body })).status).toBe(422);
    }
    expect(google.calls).toHaveLength(0);
  });

  it('answers 503 drive_not_configured when the id or the secret is missing', async () => {
    for (const config of [{}, { GOOGLE_CLIENT_ID: CLIENT }, { GOOGLE_CLIENT_SECRET: SECRET }, { GOOGLE_CLIENT_ID: '  ', GOOGLE_CLIENT_SECRET: SECRET }]) {
      const google = fakeGoogle({ body: OK });
      const { ctx, dentist } = await setup(google, config);
      const res = await api(ctx, dentist.token, '/v1/drive/token', { body: codeBody() });
      expect(res.status).toBe(503);
      expect(res.headers.get('cache-control')).toContain('no-store');
      expect((await json(res)).error.code).toBe('drive_not_configured');
      expect(google.calls).toHaveLength(0);
      await ctx.close();
    }
  });

  it("maps a Google 400 to invalid_grant without echoing Google's body", async () => {
    const google = fakeGoogle({ status: 400, body: { error: 'invalid_grant', error_description: 'Token has been expired or revoked. secret-detail-xyz' } });
    const { ctx, dentist } = await setup(google);
    const res = await api(ctx, dentist.token, '/v1/drive/token', { body: { grant: 'refresh', refreshToken: 'dead' } });
    expect(res.status).toBe(400);
    const text = await res.text();
    expect(JSON.parse(text).error.code).toBe('invalid_grant');
    expect(text).not.toContain('secret-detail-xyz');
    expect(text).not.toContain(SECRET);
  });

  it('maps Google being down, unreadable or refusing our own client to google_unavailable', async () => {
    for (const answer of [{ status: 500, body: { error: 'backend_error' } }, { status: 503 }, { status: 401, body: { error: 'invalid_client', error_description: 'leaky-detail' } }, { status: 200, body: { nothing: true } }]) {
      const google = fakeGoogle(answer);
      const { ctx, dentist } = await setup(google);
      const res = await api(ctx, dentist.token, '/v1/drive/token', { body: codeBody() });
      expect(res.status).toBe(502);
      const text = await res.text();
      expect(JSON.parse(text).error.code).toBe('google_unavailable');
      expect(text).not.toContain('leaky-detail');
      await ctx.close();
    }
    const down = fakeGoogle(() => {
      throw new TypeError(`fetch failed: client_secret=${SECRET}`);
    });
    const { ctx: c2, dentist } = await setup(down);
    const res = await api(c2, dentist.token, '/v1/drive/token', { body: codeBody() });
    expect(res.status).toBe(502);
    const text = await res.text();
    expect(JSON.parse(text).error.code).toBe('google_unavailable');
    expect(text).not.toContain(SECRET);
  });

  it('never writes tokens or request bodies to the server log', async () => {
    const lines: string[] = [];
    const orig = { log: console.log, error: console.error, warn: console.warn };
    console.log = (...a: unknown[]) => void lines.push(a.join(' '));
    console.error = (...a: unknown[]) => void lines.push(a.join(' '));
    console.warn = (...a: unknown[]) => void lines.push(a.join(' '));
    try {
      const google = fakeGoogle({ body: OK });
      const { ctx, dentist } = await setup(google);
      await api(ctx, dentist.token, '/v1/drive/token', { body: codeBody() });
      await api(ctx, dentist.token, '/v1/drive/token', { body: { grant: 'refresh', refreshToken: '1//refresh-key' } });
      const bad = fakeGoogle({ status: 401, body: { error: 'invalid_client', error_description: 'x' } });
      const second = await createTestContext({ fetch: bad.impl, config: { GOOGLE_CLIENT_ID: CLIENT, GOOGLE_CLIENT_SECRET: SECRET } });
      const d2 = await makeUser(second, 'user');
      await api(second, d2.token, '/v1/drive/token', { body: codeBody() });
      await second.close();
    } finally {
      Object.assign(console, orig);
    }
    const all = lines.join('\n');
    for (const secret of [SECRET, 'ya29.access', '1//refresh-key', '4/0AX-code', VERIFIER]) expect(all).not.toContain(secret);
  });

  it('rate limits each account', async () => {
    const google = fakeGoogle({ body: OK });
    const { ctx, dentist } = await setup(google);
    for (let i = 0; i < DRIVE_TOKEN_RATE_LIMIT_PER_MINUTE; i++) {
      expect((await api(ctx, dentist.token, '/v1/drive/token', { body: { grant: 'refresh', refreshToken: 'r' } })).status).toBe(200);
    }
    const res = await api(ctx, dentist.token, '/v1/drive/token', { body: { grant: 'refresh', refreshToken: 'r' } });
    expect(res.status).toBe(429);
    expect((await json(res)).error.code).toBe('rate_limited');
    // Another dentist is not affected.
    const other = await makeUser(ctx, 'user');
    expect((await api(ctx, other.token, '/v1/drive/token', { body: { grant: 'refresh', refreshToken: 'r' } })).status).toBe(200);
  });
});

describe('GET /v1/app-config driveClientId', () => {
  it('is null when unset or blank and the public client id when set (never the secret)', async () => {
    for (const [config, expected] of [[{}, null], [{ GOOGLE_CLIENT_ID: '   ' }, null], [{ GOOGLE_CLIENT_ID: CLIENT, GOOGLE_CLIENT_SECRET: SECRET }, CLIENT]] as const) {
      const c = await createTestContext({ config });
      const res = await c.app.request('/v1/app-config');
      const text = await res.text();
      expect(JSON.parse(text).driveClientId).toBe(expected);
      expect(text).not.toContain(SECRET);
      await c.close();
    }
  });
});
