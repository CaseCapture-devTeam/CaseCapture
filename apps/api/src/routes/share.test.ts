import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { SHARE_ID_RE, shareDiesAt, SHARE_MAX_BYTES, SHARE_TTL_SECONDS } from '@casecapture/shared';
import { createTestContext, type TestContext } from '../test/helpers.js';
import { json, makeUser, type TestUser } from '../test/adminHelpers.js';

const MIN = 60_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;

const bytesOf = (n: number, fill = 7): Uint8Array<ArrayBuffer> => new Uint8Array(new ArrayBuffer(n)).fill(fill);

function post(ctx: TestContext, token: string | null, body: Uint8Array | string, contentType: string | null = 'application/octet-stream') {
  return ctx.app.request('/v1/share', {
    method: 'POST',
    headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(contentType ? { 'Content-Type': contentType } : {}) },
    body: body as RequestInit['body'],
  });
}
const list = (ctx: TestContext, token: string | null) => ctx.app.request('/v1/share', { headers: token ? { Authorization: `Bearer ${token}` } : {} });
const revoke = (ctx: TestContext, token: string | null, id: string) => ctx.app.request(`/v1/share/${id}`, { method: 'DELETE', headers: token ? { Authorization: `Bearer ${token}` } : {} });
const open = (ctx: TestContext, id: string, ip = '203.0.113.1') => ctx.app.request(`/v1/public/share/${id}`, { headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', 'cf-connecting-ip': ip } });

async function create(ctx: TestContext, user: TestUser, body: Uint8Array = bytesOf(64)): Promise<{ id: string; createdAt: number }> {
  const res = await post(ctx, user.token, body);
  if (res.status !== 201) throw new Error(`create failed: ${res.status} ${await res.text()}`);
  return (await json(res)).share;
}

const rows = (ctx: TestContext) => ctx.db.all<Record<string, unknown>>(sql`select * from share_links order by created_at, id`);
const row = async (ctx: TestContext, id: string) => (await rows(ctx)).find((r) => r.id === id);

describe('POST /v1/share', () => {
  it('stores the exact bytes under a random key with the 9-day store expiry and answers the new link', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await makeUser(ctx);
    const bytes = Uint8Array.from({ length: 300 }, (_, i) => (i * 7) % 256);
    const res = await post(ctx, u.token, bytes);
    expect(res.status).toBe(201);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    const { share } = await json(res);
    expect(share.id).toMatch(SHARE_ID_RE);
    expect(share).toEqual({ id: share.id, createdAt: ctx.now(), firstOpenedAt: null, diesAt: shareDiesAt({ createdAt: ctx.now(), lastOpenedAt: null }), size: 300, openCount: 0, lastOpenedAt: null, caseRef: null, keyBox: null, scope: null, hidePatient: null, updatedAt: null, rev: 0, followers: 0, slug: null, handle: null, noExpiry: false, hasPassword: false, extraEndsAt: null, download: false });

    const stored = await row(ctx, share.id);
    expect(stored).toMatchObject({ user_id: u.id, size: 300, created_at: ctx.now(), first_opened_at: null, revoked_at: null, open_count: 0, last_opened_at: null });
    const key = String(stored!.storage_key);
    expect(key).toMatch(/^[a-f0-9]{48}$/);
    expect(ctx.storage.files.size).toBe(1);
    const file = ctx.storage.files.get(key)!;
    expect([...file.bytes]).toEqual([...bytes]);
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

  it('shows the open count, first and last open and a life of 7 days from the last open', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await makeUser(ctx);
    const { id } = await create(ctx, u);
    const created = ctx.now();
    ctx.advance(2 * HOUR);
    await open(ctx, id, '198.51.100.1');
    ctx.advance(HOUR);
    await open(ctx, id, '198.51.100.2');
    const { shares } = await json(await list(ctx, u.token));
    expect(shares[0]).toMatchObject({ id, createdAt: created, firstOpenedAt: created + 2 * HOUR, lastOpenedAt: created + 3 * HOUR, openCount: 2, diesAt: shareDiesAt({ createdAt: created, lastOpenedAt: created + 3 * HOUR }) });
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
    await open(ctx, old.id); // opened: dies 7 days later
    ctx.advance(8 * DAY);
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

  it('is alive 6 days after the last open and dead at 8 days; the bytes are gone then', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await makeUser(ctx);
    const { id } = await create(ctx, u);
    ctx.advance(3 * HOUR);
    expect((await open(ctx, id, '198.51.100.1')).status).toBe(200); // first open
    ctx.advance(6 * DAY);
    expect((await open(ctx, id, '198.51.100.2')).status).toBe(200); // renews it
    expect(ctx.storage.files.size).toBe(1);
    ctx.advance(8 * DAY); // 8 days after the last open
    const dead = await open(ctx, id, '198.51.100.3');
    expect(dead.status).toBe(404);
    expect((await json(dead)).error.code).toBe('share_gone');
    expect(ctx.storage.files.size).toBe(0);
    expect((await row(ctx, id))!.revoked_at).not.toBeNull();
  });

  it('dies 8 days after the last open: the 7 it promises plus a day of room, so it never stops before the date the dentist read', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await makeUser(ctx);
    const { id } = await create(ctx, u);
    await open(ctx, id, '198.51.100.1');
    ctx.advance(7 * DAY + HOUR); // past 7 x 24 h: a dentist whose clocks went back in between reads an end up to an hour later
    expect((await json(await list(ctx, u.token))).shares).toHaveLength(1);
    ctx.advance(DAY - HOUR - 1);
    expect((await json(await list(ctx, u.token))).shares).toHaveLength(1);
    ctx.advance(1);
    expect((await open(ctx, id, '198.51.100.3')).status).toBe(404);
  });

  it('a link nobody opened is alive on day 7 and dead on day 8; the bytes are gone then', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await makeUser(ctx);
    const { id } = await create(ctx, u);
    ctx.advance(7 * DAY);
    const day7 = await json(await list(ctx, u.token)); // the owner looking does not open it
    expect(day7.shares.map((s: { id: string }) => s.id)).toEqual([id]);
    expect(day7.shares[0].openCount).toBe(0);
    ctx.advance(DAY);
    expect(ctx.storage.files.size).toBe(1);
    const day8 = await open(ctx, id);
    expect(day8.status).toBe(404);
    expect(ctx.storage.files.size).toBe(0);
  });

  it('a link opened on day 6 lives 7 more days from that open (every open renews it)', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await makeUser(ctx);
    const { id } = await create(ctx, u);
    ctx.advance(6 * DAY);
    expect((await open(ctx, id, '198.51.100.1')).status).toBe(200);
    ctx.advance(6 * DAY + 23 * HOUR); // day 12 + 23 h: still within 7 days of the day-6 open
    expect((await open(ctx, id, '198.51.100.2')).status).toBe(200); // and that open renews it again
    ctx.advance(8 * DAY);
    expect((await open(ctx, id, '198.51.100.3')).status).toBe(404);
  });

  it("a second person's open renews the link too (a case forwarded in a group keeps working), and the first open is kept", async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await makeUser(ctx);
    const { id } = await create(ctx, u);
    await open(ctx, id, '198.51.100.1');
    const first = (await row(ctx, id))!.first_opened_at;
    ctx.advance(5 * DAY);
    expect((await open(ctx, id, '198.51.100.2')).status).toBe(200);
    expect((await row(ctx, id))!.first_opened_at).toBe(first);
    expect((await row(ctx, id))!.open_count).toBe(2);
    ctx.advance(5 * DAY); // day 10: 5 days after the second person's open, 10 after the first
    expect((await open(ctx, id, '198.51.100.3')).status).toBe(200);
    ctx.advance(8 * DAY);
    expect((await open(ctx, id, '198.51.100.4')).status).toBe(404);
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

    const stored = JSON.stringify(await rows(ctx)).replace(/"preview_\w+":null,?/g, ''); // (the chat-preview columns are null here: they hold nothing until a device sends a record, see chatPreview.test.ts)
    for (const text of [...texts, stored]) {
      // `hidePatient` / `hide_patient` are the names of a yes/no choice, not text about a patient.
      expect(text.replace(/"hidePatient"|"hide_patient"/g, '"hide"')).not.toMatch(/patient|specialty|<html|name|ortho|ahmed/i);
    }
    // Only these columns exist, so there is nowhere to hold anything else.
    const columns = (await ctx.db.all<{ name: string }>(sql`select name from pragma_table_info('share_links')`)).map((c) => c.name);
    expect(columns.sort()).toEqual([...['case_ref', 'created_at', 'first_opened_at', 'hide_patient', 'id', 'key_box', 'last_opened_at', 'no_expiry', 'open_count', 'pdf_key', 'pdf_size', 'pw_box', 'renewed_at', 'rev', 'revoked_at', 'scope', 'size', 'slug', 'storage_key', 'updated_at', 'user_id'], 'preview_at', 'preview_by', 'preview_card', 'preview_desc', 'preview_image_key', 'preview_lang', 'preview_ribbon', 'preview_title'].sort());
  });

  it('the stored row is only ids, a size, times and a count', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await makeUser(ctx);
    const { id } = await create(ctx, u, new TextEncoder().encode(MARKER));
    await open(ctx, id);
    const stored = (await row(ctx, id))!;
    expect(Object.keys(stored).sort()).toEqual([...['case_ref', 'created_at', 'first_opened_at', 'hide_patient', 'id', 'key_box', 'last_opened_at', 'no_expiry', 'open_count', 'pdf_key', 'pdf_size', 'pw_box', 'renewed_at', 'rev', 'revoked_at', 'scope', 'size', 'slug', 'storage_key', 'updated_at', 'user_id'], 'preview_at', 'preview_by', 'preview_card', 'preview_desc', 'preview_image_key', 'preview_lang', 'preview_ribbon', 'preview_title'].sort());
    expect(String(stored.id)).toMatch(SHARE_ID_RE);
    expect(String(stored.storage_key)).toMatch(/^[a-f0-9]{48}$/);
    expect(stored.size).toBe(MARKER.length);
    expect(stored.user_id).toBe(u.id);
    expect(Object.values(stored).filter((v) => typeof v === 'string').sort()).toEqual([u.id, String(stored.id), String(stored.storage_key)].sort());
  });
});

// ---------------------------------------------------------------- one case = one link on every device

const REF = '7d0f0c1e-5b7a-4b3e-9a55-0a1b2c3d4e5f';
const OTHER_REF = '1b2c3d4e-5f60-4a71-8b92-a3b4c5d6e7f8';
/** A locked key as a device sends it: 342 base64url characters the server cannot open. */
const BOX = 'Qm94'.repeat(85) + 'AB';
const BOX2 = 'Zm9v'.repeat(85) + 'CD';

function postFor(ctx: TestContext, token: string, headers: Record<string, string>, body: Uint8Array = bytesOf(64)) {
  return ctx.app.request('/v1/share', { method: 'POST', headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', Authorization: `Bearer ${token}`, 'Content-Type': 'application/octet-stream', ...headers }, body: body as RequestInit['body'] });
}
const forCase = (ctx: TestContext, token: string | null, ref: string) => ctx.app.request(`/v1/share/case/${ref}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
async function made(ctx: TestContext, user: TestUser, headers: Record<string, string>): Promise<{ id: string }> {
  const res = await postFor(ctx, user.token, headers);
  if (res.status !== 201) throw new Error(`create failed: ${res.status} ${await res.text()}`);
  return (await json(res)).share;
}
const mine = { 'x-share-case': REF, 'x-share-key-box': BOX, 'x-share-scope': 'full', 'x-share-hide-patient': '1' };

describe('POST /v1/share remembers the case', () => {
  it('stores the case (lower-cased), the locked key as it came, the scope and the choice, and answers them', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await makeUser(ctx);
    const res = await postFor(ctx, u.token, { ...mine, 'x-share-case': REF.toUpperCase() });
    expect(res.status).toBe(201);
    const { share } = await json(res);
    expect(share).toMatchObject({ caseRef: REF, keyBox: BOX, scope: 'full', hidePatient: true });
    expect(await row(ctx, share.id)).toMatchObject({ case_ref: REF, key_box: BOX, scope: 'full', hide_patient: 1 });
    const shown = await made(ctx, u, { 'x-share-case': REF, 'x-share-hide-patient': '0', 'x-share-scope': 'highlights' });
    expect(await row(ctx, shown.id)).toMatchObject({ case_ref: REF, key_box: null, scope: 'highlights', hide_patient: 0 });
  });

  it('ignores what does not look right instead of storing it', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await makeUser(ctx);
    const { id } = await made(ctx, u, { 'x-share-case': 'not-a-uuid', 'x-share-key-box': 'short', 'x-share-scope': 'everything', 'x-share-hide-patient': 'maybe', 'x-share-replace': '1' });
    expect(await row(ctx, id)).toMatchObject({ case_ref: null, key_box: null, scope: null, hide_patient: null });
  });

  it('works as before without any of the headers', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await makeUser(ctx);
    const { id } = await create(ctx, u);
    expect(await row(ctx, id)).toMatchObject({ case_ref: null, key_box: null, scope: null, hide_patient: null });
  });

  it('lists the case, the locked key, the scope and the choice with every link', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await makeUser(ctx);
    const a = await made(ctx, u, mine);
    ctx.advance(MIN);
    const b = await create(ctx, u);
    const { shares } = await json(await list(ctx, u.token));
    expect(shares.map((x: { id: string }) => x.id)).toEqual([b.id, a.id]);
    expect(shares[0]).toMatchObject({ caseRef: null, keyBox: null, scope: null, hidePatient: null });
    expect(shares[1]).toMatchObject({ caseRef: REF, keyBox: BOX, scope: 'full', hidePatient: true });
  });
});

describe('GET /v1/share/case/:ref', () => {
  it('answers the alive links of the case, newest first, with their locked keys', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await makeUser(ctx);
    const a = await made(ctx, u, mine);
    ctx.advance(MIN);
    const b = await made(ctx, u, { ...mine, 'x-share-key-box': BOX2, 'x-share-scope': 'highlights' });
    await made(ctx, u, { ...mine, 'x-share-case': OTHER_REF });
    await create(ctx, u);
    const res = await forCase(ctx, u.token, REF.toUpperCase());
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    const body = await json(res);
    expect(body.shares.map((x: { id: string }) => x.id)).toEqual([b.id, a.id]);
    expect(body.shares[0]).toMatchObject({ caseRef: REF, keyBox: BOX2, scope: 'highlights', openCount: 0, firstOpenedAt: null });
    expect(body.shares[1]).toMatchObject({ caseRef: REF, keyBox: BOX, scope: 'full', hidePatient: true });
  });

  it('answers 200 with an empty list when the case has no link, the reference is not a UUID, or it is another dentist case', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await makeUser(ctx);
    const other = await makeUser(ctx);
    expect(await json(await forCase(ctx, u.token, REF))).toEqual({ shares: [] });
    await made(ctx, u, mine);
    expect(await json(await forCase(ctx, u.token, OTHER_REF))).toEqual({ shares: [] });
    const nope = await forCase(ctx, u.token, 'not-a-uuid');
    expect(nope.status).toBe(200);
    expect(await json(nope)).toEqual({ shares: [] });
    // The other dentist asks for the same reference and learns nothing (and their own links of it are theirs only).
    expect(await json(await forCase(ctx, other.token, REF))).toEqual({ shares: [] });
    const theirs = await made(ctx, other, { ...mine, 'x-share-key-box': BOX2 });
    expect((await json(await forCase(ctx, other.token, REF))).shares.map((x: { id: string }) => x.id)).toEqual([theirs.id]);
    expect((await json(await forCase(ctx, u.token, REF))).shares).toHaveLength(1);
  });

  it('does not list a revoked or an expired link', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await makeUser(ctx);
    const a = await made(ctx, u, mine);
    const b = await made(ctx, u, mine);
    expect((await revoke(ctx, u.token, a.id)).status).toBe(200);
    expect((await json(await forCase(ctx, u.token, REF))).shares.map((x: { id: string }) => x.id)).toEqual([b.id]);
    ctx.advance(8 * DAY);
    expect((await json(await forCase(ctx, u.token, REF))).shares).toEqual([]);
  });

  it('needs a login', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    expect((await forCase(ctx, null, REF)).status).toBe(401);
  });
});

describe('POST /v1/share with X-Share-Replace', () => {
  it('stops the other alive links of that case (whichever device made them) and nothing else', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await makeUser(ctx);
    const other = await makeUser(ctx);
    const a1 = await made(ctx, u, mine);
    const a2 = await made(ctx, u, { ...mine, 'x-share-key-box': BOX2 });
    const elsewhere = await made(ctx, u, { ...mine, 'x-share-case': OTHER_REF });
    const noCase = await create(ctx, u);
    const strangers = await made(ctx, other, mine);
    expect(ctx.storage.files.size).toBe(5);

    ctx.advance(MIN);
    const fresh = await made(ctx, u, { ...mine, 'x-share-replace': '1', 'x-share-key-box': BOX });
    expect((await row(ctx, a1.id))!.revoked_at).toBe(ctx.now());
    expect((await row(ctx, a2.id))!.revoked_at).toBe(ctx.now());
    for (const id of [elsewhere.id, noCase.id, strangers.id, fresh.id]) expect((await row(ctx, id))!.revoked_at).toBeNull();
    // Their bytes are gone; the other links keep theirs.
    expect(ctx.storage.files.size).toBe(5 - 2 + 1);
    expect((await open(ctx, a1.id)).status).toBe(404);
    expect((await open(ctx, a2.id)).status).toBe(404);
    expect((await open(ctx, fresh.id)).status).toBe(200);
    expect((await json(await forCase(ctx, u.token, REF))).shares.map((x: { id: string }) => x.id)).toEqual([fresh.id]);
    expect((await json(await forCase(ctx, other.token, REF))).shares.map((x: { id: string }) => x.id)).toEqual([strangers.id]);
  });

  it('does not stop anything without the header, so "keep the old link too" keeps both', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await makeUser(ctx);
    const a = await made(ctx, u, mine);
    const b = await made(ctx, u, mine);
    expect((await json(await forCase(ctx, u.token, REF))).shares.map((x: { id: string }) => x.id).sort()).toEqual([a.id, b.id].sort());
    expect(ctx.storage.files.size).toBe(2);
  });

  it('does nothing extra when the case is not known (the header needs a case)', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await makeUser(ctx);
    const a = await create(ctx, u);
    const b = await made(ctx, u, { 'x-share-replace': '1' });
    expect((await row(ctx, a.id))!.revoked_at).toBeNull();
    expect((await row(ctx, b.id))!.revoked_at).toBeNull();
  });

  it('works when the stopped links are what made room: 5 alive links, 2 of this case, a new one is allowed (without the header it is refused)', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await makeUser(ctx);
    await made(ctx, u, mine);
    await made(ctx, u, mine);
    for (let i = 0; i < 3; i++) await made(ctx, u, { ...mine, 'x-share-case': OTHER_REF });
    expect((await postFor(ctx, u.token, mine)).status).toBe(429);
    const res = await postFor(ctx, u.token, { ...mine, 'x-share-replace': '1' });
    expect(res.status).toBe(201);
    expect((await json(await list(ctx, u.token))).active).toBe(4);
  });

  it('is all or nothing: a refused create (daily limit) leaves the case links alive and their bytes in place', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await makeUser(ctx);
    for (let round = 0; round < 2; round++) {
      const ids: string[] = [];
      for (let i = 0; i < 5; i++) ids.push((await made(ctx, u, i === 0 && round === 1 ? mine : { ...mine, 'x-share-case': OTHER_REF })).id);
      if (round === 0) for (const id of ids) await revoke(ctx, u.token, id);
    }
    ctx.advance(11 * MIN);
    const bytesBefore = ctx.storage.files.size;
    const refused = await postFor(ctx, u.token, { ...mine, 'x-share-replace': '1' });
    expect(refused.status).toBe(429);
    expect((await json(refused)).error.code).toBe('share_limit_daily');
    expect((await json(await forCase(ctx, u.token, REF))).shares).toHaveLength(1);
    expect(ctx.storage.files.size).toBe(bytesBefore);
  });

  it('a second device, offline the first time, replaces the first device link: the first device link is dead for everyone', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await makeUser(ctx);
    const phone = await made(ctx, u, { ...mine, 'x-share-key-box': BOX });
    ctx.advance(HOUR);
    const tablet = await made(ctx, u, { ...mine, 'x-share-key-box': BOX2, 'x-share-replace': '1' });
    expect((await open(ctx, phone.id)).status).toBe(404);
    const { shares } = await json(await forCase(ctx, u.token, REF));
    expect(shares).toHaveLength(1);
    expect(shares[0]).toMatchObject({ id: tablet.id, keyBox: BOX2 });
  });
});

describe('what the server can learn from the case and the locked key', () => {
  it('stores the box exactly as sent and nothing else about the case: the row holds ids, opaque text and choices only', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await makeUser(ctx);
    const secretKey = 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8';
    const { id } = await made(ctx, u, mine);
    const stored = (await row(ctx, id))!;
    expect(stored.key_box).toBe(BOX);
    expect(JSON.stringify(stored)).not.toContain(secretKey);
    expect(Object.values(stored).filter((v) => typeof v === 'string').sort()).toEqual([u.id, id, String(stored.storage_key), REF, BOX, 'full'].sort());
    const texts = [await (await list(ctx, u.token)).text(), await (await forCase(ctx, u.token, REF)).text()];
    for (const text of texts) expect(text.replace(/"hidePatient"/g, '"hide"')).not.toMatch(/patient|specialty|<html|ortho|ahmed|name/i);
  });
});
