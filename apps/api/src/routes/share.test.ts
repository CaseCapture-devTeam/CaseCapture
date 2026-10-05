import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { SHARE_ID_RE, SHARE_MAX_BYTES, SHARE_TTL_SECONDS } from '@casecapture/shared';
import { createTestContext, type TestContext } from '../test/helpers.js';
import { json, makeUser, type TestUser } from '../test/adminHelpers.js';

const MIN = 60_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;

const bytesOf = (n: number, fill = 7): Uint8Array<ArrayBuffer> => new Uint8Array(new ArrayBuffer(n)).fill(fill);

function post(ctx: TestContext, token: string | null, body: Uint8Array | string, contentType: string | null = 'application/octet-stream') {
  return ctx.app.request('/v1/share', {
    method: 'POST',
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(contentType ? { 'Content-Type': contentType } : {}) },
    body: body as RequestInit['body'],
  });
}
const list = (ctx: TestContext, token: string | null) => ctx.app.request('/v1/share', { headers: token ? { Authorization: `Bearer ${token}` } : {} });
const revoke = (ctx: TestContext, token: string | null, id: string) => ctx.app.request(`/v1/share/${id}`, { method: 'DELETE', headers: token ? { Authorization: `Bearer ${token}` } : {} });
const open = (ctx: TestContext, id: string, ip = '203.0.113.1') => ctx.app.request(`/v1/public/share/${id}`, { headers: { 'cf-connecting-ip': ip } });

async function create(ctx: TestContext, user: TestUser, body: Uint8Array = bytesOf(64)): Promise<{ id: string; createdAt: number }> {
  const res = await post(ctx, user.token, body);
  if (res.status !== 201) throw new Error(`create failed: ${res.status} ${await res.text()}`);
  return (await json(res)).share;
}

const rows = (ctx: TestContext) => ctx.db.all<Record<string, unknown>>(sql`select * from share_links order by created_at, id`);
const row = async (ctx: TestContext, id: string) => (await rows(ctx)).find((r) => r.id === id);

describe('POST /v1/share', () => {
  it('stores the exact bytes under a random key with the 8-day store expiry and answers the new link', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await makeUser(ctx);
    const bytes = Uint8Array.from({ length: 300 }, (_, i) => (i * 7) % 256);
    const res = await post(ctx, u.token, bytes);
    expect(res.status).toBe(201);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    const { share } = await json(res);
    expect(share.id).toMatch(SHARE_ID_RE);
    expect(share).toEqual({ id: share.id, createdAt: ctx.now(), firstOpenedAt: null, diesAt: ctx.now() + 7 * DAY, size: 300, openCount: 0, lastOpenedAt: null });

    const stored = await row(ctx, share.id);
    expect(stored).toMatchObject({ user_id: u.id, size: 300, created_at: ctx.now(), first_opened_at: null, revoked_at: null, open_count: 0, last_opened_at: null });
    const key = String(stored!.storage_key);
    expect(key).toMatch(/^[a-f0-9]{48}$/);
    expect(ctx.storage.files.size).toBe(1);
    const file = ctx.storage.files.get(key)!;
    expect([...file.bytes]).toEqual([...bytes]);
    expect(file.ttlSeconds).toBe(8 * 86400);
    expect(file.ttlSeconds).toBe(SHARE_TTL_SECONDS);
    expect(file.mime).toBe('application/octet-stream');
  });

  it('draws different ids and storage keys every time', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await makeUser(ctx);
    const a = await create(ctx, u);
    const b = await create(ctx, u);
    expect(a.id).not.toBe(b.id);
    const keys = (await rows(ctx)).map((r) => r.storage_key);
    expect(new Set(keys).size).toBe(2);
  });

  it('needs the right content type (a charset after it is fine)', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await makeUser(ctx);
    expect((await post(ctx, u.token, bytesOf(10), 'application/json')).status).toBe(415);
    expect((await post(ctx, u.token, bytesOf(10), 'text/html')).status).toBe(415);
    expect((await post(ctx, u.token, bytesOf(10), null)).status).toBe(415);
    const bad = await post(ctx, u.token, bytesOf(10), 'image/png');
    expect((await json(bad)).error.code).toBe('unsupported_media_type');
    expect((await post(ctx, u.token, bytesOf(10), 'application/octet-stream; charset=binary')).status).toBe(201);
    expect(ctx.storage.files.size).toBe(1);
  });

  it('refuses an empty body (422) and anything over 10 MB (413), storing nothing', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await makeUser(ctx);
    const empty = await post(ctx, u.token, new Uint8Array(0));
    expect(empty.status).toBe(422);
    expect((await json(empty)).error.code).toBe('share_empty');

    const big = await post(ctx, u.token, bytesOf(SHARE_MAX_BYTES + 1));
    expect(big.status).toBe(413);
    expect((await json(big)).error.code).toBe('share_too_large');

    // Far beyond the route's body limit: stopped before it is read.
    expect((await post(ctx, u.token, bytesOf(SHARE_MAX_BYTES + 5000))).status).toBe(413);

    expect(ctx.storage.files.size).toBe(0);
    expect(await rows(ctx)).toEqual([]);
  });

  it('accepts exactly 10 MB', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await makeUser(ctx);
    const res = await post(ctx, u.token, bytesOf(SHARE_MAX_BYTES));
    expect(res.status).toBe(201);
    expect((await json(res)).share.size).toBe(SHARE_MAX_BYTES);
  });

  it('needs a login', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const res = await post(ctx, null, bytesOf(10));
    expect(res.status).toBe(401);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect((await list(ctx, null)).status).toBe(401);
    expect((await revoke(ctx, null, 'abcdefghijklmnop')).status).toBe(401);
    expect((await post(ctx, 'not-a-token', bytesOf(10))).status).toBe(401);
    expect(ctx.storage.files.size).toBe(0);
  });

  it('answers the 6th alive link with 429 share_limit_active and keeps no bytes for it', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await makeUser(ctx);
    const ids: string[] = [];
    for (let i = 0; i < 5; i++) ids.push((await create(ctx, u)).id);
    const sixth = await post(ctx, u.token, bytesOf(10));
    expect(sixth.status).toBe(429);
    expect((await json(sixth)).error.code).toBe('share_limit_active');
    expect(ctx.storage.files.size).toBe(5);
    expect((await rows(ctx)).length).toBe(5);

    // Another dentist is not affected; and revoking one makes room again.
    const other = await makeUser(ctx);
    expect((await post(ctx, other.token, bytesOf(10))).status).toBe(201);
    expect((await revoke(ctx, u.token, ids[0]!)).status).toBe(200);
    expect((await post(ctx, u.token, bytesOf(10))).status).toBe(201);
  });

  it('answers the 11th link within 24 hours with 429 share_limit_daily, even though earlier ones were revoked', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await makeUser(ctx);
    for (let round = 0; round < 2; round++) {
      const ids: string[] = [];
      for (let i = 0; i < 5; i++) ids.push((await create(ctx, u)).id);
      for (const id of ids) expect((await revoke(ctx, u.token, id)).status).toBe(200);
    }
    ctx.advance(11 * MIN); // the 10-per-10-minutes request limit is a different, shorter limit
    const eleventh = await post(ctx, u.token, bytesOf(10));
    expect(eleventh.status).toBe(429);
    expect((await json(eleventh)).error.code).toBe('share_limit_daily');
    expect(ctx.storage.files.size).toBe(0);
    // The revoked rows are kept for 24 hours precisely so the daily count is real.
    expect((await rows(ctx)).length).toBe(10);

    ctx.advance(DAY); // a day after the first ones
    expect((await post(ctx, u.token, bytesOf(10))).status).toBe(201);
    expect((await rows(ctx)).length).toBe(1); // the day-old dead rows were purged by that create
  });

  it('limits how fast one dentist can upload (10 per 10 minutes)', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await makeUser(ctx);
    let lastStatus = 0;
    for (let i = 0; i < 11; i++) lastStatus = (await post(ctx, u.token, bytesOf(10))).status;
    expect(lastStatus).toBe(429); // the 6th is already refused as "too many alive", the request limiter answers the 11th
    const rate = await post(ctx, u.token, bytesOf(10));
    expect((await json(rate)).error.code).toBe('rate_limited');
  });
});

describe('GET /v1/share and DELETE /v1/share/:id', () => {
  it('lists only the signed-in dentist alive links, newest first, with the limits', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await makeUser(ctx);
    const other = await makeUser(ctx);
    const first = await create(ctx, u);
    ctx.advance(MIN);
    const second = await create(ctx, u);
    await create(ctx, other);
    const res = await list(ctx, u.token);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    const body = await json(res);
    expect(body.shares.map((s: { id: string }) => s.id)).toEqual([second.id, first.id]);
    expect(body.active).toBe(2);
    expect(body.max).toBe(5);
    expect(body.shares[0]).toMatchObject({ openCount: 0, firstOpenedAt: null, size: 64 });
  });

  it('shows the open count, first and last open and the shortened life after the first open', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await makeUser(ctx);
    const { id } = await create(ctx, u);
    const created = ctx.now();
    ctx.advance(2 * HOUR);
    await open(ctx, id, '198.51.100.1');
    ctx.advance(HOUR);
    await open(ctx, id, '198.51.100.2');
    const { shares } = await json(await list(ctx, u.token));
    expect(shares[0]).toMatchObject({ id, createdAt: created, firstOpenedAt: created + 2 * HOUR, lastOpenedAt: created + 3 * HOUR, openCount: 2, diesAt: created + 2 * HOUR + 24 * HOUR });
  });

  it('revoking stops the link at once and removes its bytes; the second revoke and a stranger get 404', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await makeUser(ctx);
    const stranger = await makeUser(ctx);
    const { id } = await create(ctx, u);

    const notMine = await revoke(ctx, stranger.token, id);
    expect(notMine.status).toBe(404);
    expect((await open(ctx, id)).status).toBe(200); // still alive
    expect(ctx.storage.files.size).toBe(1);

    const mine = await revoke(ctx, u.token, id);
    expect(mine.status).toBe(200);
    expect(mine.headers.get('cache-control')).toBe('private, no-store');
    expect(ctx.storage.files.size).toBe(0);
    const gone = await open(ctx, id, '198.51.100.9');
    expect(gone.status).toBe(404);
    expect((await json(gone)).error.code).toBe('share_gone');
    expect((await revoke(ctx, u.token, id)).status).toBe(404);
    expect((await json(await list(ctx, u.token))).shares).toEqual([]);
  });

  it('answers 404 for an id that is not a share id at all', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await makeUser(ctx);
    for (const id of ['abc', '..%2F..%2Fetc', 'abcdefghijklmnopq', 'abcdefghijklmno!']) expect((await revoke(ctx, u.token, id)).status, id).toBe(404);
  });

  it('purges a dentist dead links (rows and bytes) the next time they list', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await makeUser(ctx);
    const keep = await create(ctx, u);
    ctx.advance(6 * DAY);
    const young = await create(ctx, u);
    expect(ctx.storage.files.size).toBe(2);
    ctx.advance(2 * DAY); // the first is 8 days old now (dead since day 7), the second 2 days old
    const body = await json(await list(ctx, u.token));
    expect(body.shares.map((s: { id: string }) => s.id)).toEqual([young.id]);
    expect(await row(ctx, keep.id)).toBeUndefined();
    expect(await row(ctx, young.id)).toBeDefined();
    expect(ctx.storage.files.size).toBe(1);
  });

  it('purges a dentist dead links the next time they create one, and only their own', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await makeUser(ctx);
    const other = await makeUser(ctx);
    const old = await create(ctx, u);
    const othersOld = await create(ctx, other);
    await open(ctx, old.id); // opened: dies 24 hours later
    ctx.advance(2 * DAY);
    const fresh = await create(ctx, u);
    expect(await row(ctx, old.id)).toBeUndefined();
    expect(await row(ctx, othersOld.id)).toBeDefined(); // somebody else's dead link waits for their own next visit
    expect(await row(ctx, fresh.id)).toBeDefined();
    expect(ctx.storage.files.size).toBe(2); // other's old bytes + the new one
  });
});

describe('GET /v1/public/share/:id', () => {
  it('serves the exact bytes with strict headers, without a login', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await makeUser(ctx);
    const bytes = Uint8Array.from({ length: 1000 }, (_, i) => (i * 13) % 256);
    const { id } = await create(ctx, u, bytes);
    const res = await open(ctx, id);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/octet-stream');
    expect(res.headers.get('content-length')).toBe('1000');
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('cross-origin-resource-policy')).toBe('same-origin');
    expect([...new Uint8Array(await res.arrayBuffer())]).toEqual([...bytes]);
  });

  it('counts the first open from an address once, serves repeats without counting, and counts another address', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await makeUser(ctx);
    const { id } = await create(ctx, u);
    const count = async () => (await row(ctx, id))!.open_count;
    expect((await open(ctx, id, '198.51.100.1')).status).toBe(200);
    expect(await count()).toBe(1);
    ctx.advance(10 * MIN);
    const again = await open(ctx, id, '198.51.100.1');
    expect(again.status).toBe(200);
    expect((await again.arrayBuffer()).byteLength).toBe(64);
    expect(await count()).toBe(1);
    expect((await open(ctx, id, '198.51.100.2')).status).toBe(200);
    expect(await count()).toBe(2);
    ctx.advance(HOUR); // the same address an hour later counts again
    expect((await open(ctx, id, '198.51.100.1')).status).toBe(200);
    expect(await count()).toBe(3);
  });

  it('is alive 23 hours after the first open and dead at 25 hours; the bytes are gone then', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await makeUser(ctx);
    const { id } = await create(ctx, u);
    ctx.advance(3 * HOUR);
    expect((await open(ctx, id, '198.51.100.1')).status).toBe(200); // first open
    ctx.advance(23 * HOUR);
    expect((await open(ctx, id, '198.51.100.2')).status).toBe(200);
    expect(ctx.storage.files.size).toBe(1);
    ctx.advance(2 * HOUR); // 25 hours after the first open
    const dead = await open(ctx, id, '198.51.100.3');
    expect(dead.status).toBe(404);
    expect((await json(dead)).error.code).toBe('share_gone');
    expect(ctx.storage.files.size).toBe(0);
    expect((await row(ctx, id))!.revoked_at).not.toBeNull();
  });

  it('dies exactly 24 hours after the first open', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await makeUser(ctx);
    const { id } = await create(ctx, u);
    await open(ctx, id, '198.51.100.1');
    ctx.advance(24 * HOUR - 1);
    expect((await open(ctx, id, '198.51.100.2')).status).toBe(200);
    ctx.advance(1);
    expect((await open(ctx, id, '198.51.100.3')).status).toBe(404);
  });

  it('a link nobody opened is alive on day 6 and dead on day 7; the bytes are gone then', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await makeUser(ctx);
    const { id } = await create(ctx, u);
    ctx.advance(6 * DAY);
    const day6 = await json(await list(ctx, u.token)); // the owner looking does not open it
    expect(day6.shares.map((s: { id: string }) => s.id)).toEqual([id]);
    expect(day6.shares[0].openCount).toBe(0);
    ctx.advance(DAY);
    expect(ctx.storage.files.size).toBe(1);
    const day7 = await open(ctx, id);
    expect(day7.status).toBe(404);
    expect(ctx.storage.files.size).toBe(0);
  });

  it('a link opened on day 6 lives only 24 hours more (not until day 7 + 24 hours)', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await makeUser(ctx);
    const { id } = await create(ctx, u);
    ctx.advance(6 * DAY);
    expect((await open(ctx, id, '198.51.100.1')).status).toBe(200);
    ctx.advance(23 * HOUR);
    expect((await open(ctx, id, '198.51.100.2')).status).toBe(200);
    ctx.advance(2 * HOUR);
    expect((await open(ctx, id, '198.51.100.3')).status).toBe(404);
  });

  it("a second person's open at hour 20 does not extend the life past hour 24", async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await makeUser(ctx);
    const { id } = await create(ctx, u);
    await open(ctx, id, '198.51.100.1');
    const first = (await row(ctx, id))!.first_opened_at;
    ctx.advance(20 * HOUR);
    expect((await open(ctx, id, '198.51.100.2')).status).toBe(200);
    expect((await row(ctx, id))!.first_opened_at).toBe(first);
    expect((await row(ctx, id))!.open_count).toBe(2);
    ctx.advance(5 * HOUR); // hour 25 after the first open
    expect((await open(ctx, id, '198.51.100.3')).status).toBe(404);
    expect((await open(ctx, id, '198.51.100.2')).status).toBe(404);
  });

  it('answers a missing, a malformed, an expired and a revoked link in exactly the same way', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await makeUser(ctx);
    const expired = await create(ctx, u);
    const revoked = await create(ctx, u);
    await revoke(ctx, u.token, revoked.id);
    ctx.advance(8 * DAY);
    const answers: { status: number; text: string }[] = [];
    for (const id of ['AAAAAAAAAAAAAAAA', 'short', 'x'.repeat(40), expired.id, revoked.id]) {
      const res = await open(ctx, id, '198.51.100.7');
      answers.push({ status: res.status, text: await res.text() });
    }
    expect(new Set(answers.map((a) => a.text)).size).toBe(1);
    expect(answers.every((a) => a.status === 404)).toBe(true);
    expect(JSON.parse(answers[0]!.text).error.code).toBe('share_gone');
  });

  it('is limited per address (120 per 10 minutes)', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    let last = 0;
    for (let i = 0; i < 121; i++) last = (await open(ctx, 'AAAAAAAAAAAAAAAA', '198.51.100.50')).status;
    expect(last).toBe(429);
    expect((await open(ctx, 'AAAAAAAAAAAAAAAA', '198.51.100.51')).status).toBe(404); // another address is not affected
  });

  it('serves nothing when the bytes have already expired in the store', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await makeUser(ctx);
    const { id } = await create(ctx, u);
    ctx.storage.files.clear(); // the store expired them before the row was cleaned
    expect((await open(ctx, id)).status).toBe(404);
  });
});

describe('what the server can learn from a share link', () => {
  const MARKER = 'PATIENT-AHMED-SPECIALTY-ORTHO <html><body>case text</body></html>';

  it('keeps nothing about the case: no response and no stored row carries case text, names or a specialty', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await makeUser(ctx);
    const upload = new TextEncoder().encode(MARKER); // what the device would send is ciphertext; here it is plaintext on purpose, to prove the server never reads or repeats it
    const created = await post(ctx, u.token, upload);
    const { share } = await json(created.clone());
    const texts: string[] = [await created.text()];
    texts.push(await (await list(ctx, u.token)).text());
    const publicRes = await open(ctx, share.id);
    texts.push([...publicRes.headers.entries()].map(([k, v]) => `${k}: ${v}`).join('\n'));
    expect(new Uint8Array(await publicRes.arrayBuffer())).toEqual(upload); // stored exactly, never parsed
    texts.push(await (await open(ctx, 'AAAAAAAAAAAAAAAA')).text());
    texts.push(await (await post(ctx, u.token, 'x', 'application/json')).text());
    texts.push(await (await post(ctx, u.token, new Uint8Array(0))).text());
    texts.push(await (await revoke(ctx, u.token, 'nope')).text());
    texts.push(await (await revoke(ctx, u.token, share.id)).text());
    texts.push(await (await open(ctx, share.id, '198.51.100.9')).text());

    const stored = JSON.stringify(await rows(ctx));
    for (const text of [...texts, stored]) {
      expect(text).not.toMatch(/patient|specialty|<html|name|ortho|ahmed/i);
    }
    // Only these columns exist, so there is nowhere to hold anything else.
    const columns = (await ctx.db.all<{ name: string }>(sql`select name from pragma_table_info('share_links')`)).map((c) => c.name);
    expect(columns.sort()).toEqual(['created_at', 'first_opened_at', 'id', 'last_opened_at', 'open_count', 'revoked_at', 'size', 'storage_key', 'user_id']);
  });

  it('the stored row is only ids, a size, times and a count', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await makeUser(ctx);
    const { id } = await create(ctx, u, new TextEncoder().encode(MARKER));
    await open(ctx, id);
    const stored = (await row(ctx, id))!;
    expect(Object.keys(stored).sort()).toEqual(['created_at', 'first_opened_at', 'id', 'last_opened_at', 'open_count', 'revoked_at', 'size', 'storage_key', 'user_id']);
    expect(String(stored.id)).toMatch(SHARE_ID_RE);
    expect(String(stored.storage_key)).toMatch(/^[a-f0-9]{48}$/);
    expect(stored.size).toBe(MARKER.length);
    expect(stored.user_id).toBe(u.id);
    expect(Object.values(stored).filter((v) => typeof v === 'string').sort()).toEqual([u.id, String(stored.id), String(stored.storage_key)].sort());
  });
});
