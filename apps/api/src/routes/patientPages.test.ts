import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { PATIENT_PAGE_ID_RE, PATIENT_PAGE_MAX_BYTES, PATIENT_PAGE_TTL_SECONDS, patientPageEndsAt, patientPageStopsAt } from '@casecapture/shared';
import { createTestContext, type TestContext } from '../test/helpers.js';
import { api, json, makeUser, type TestUser } from '../test/adminHelpers.js';

const MIN = 60_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;

/** The case whose page charge pays for the pages these tests create (a proof handle only: see `X-Charge-For`). */
const PAID_CASE = '7d0f0c1e-5b7a-4b3e-9a55-0a1b2c3d4e5f';
/** A dentist whose patient page for `PAID_CASE` is already charged (a free first page), so creating a page is allowed. */
async function dentist(ctx: TestContext, role: 'user' | 'owner' = 'user') {
  const u = await makeUser(ctx, role);
  await ctx.db.run(sql`insert into quota_ledger (id, user_id, case_uuid, event_id, source, counted_at, kind) values (${'pp-' + u.id}, ${u.id}, ${PAID_CASE}, ${'ev-' + u.id}, 'free_page', 1, 'patient_page')`);
  ownerOfToken.set(u.token, u.id);
  return u;
}

/** Who a test token belongs to (set by `dentist`): every page these tests create is for its OWN, freshly charged case, because one case can have only ONE page (see the "one patient, one link" tests). */
const ownerOfToken = new Map<string, string>();
let caseCounter = 0;
const freshCase = (): string => `00000000-0000-4000-8000-${String(++caseCounter).padStart(12, '0')}`;
/** A case this dentist has paid the page charge of. */
async function chargedCase(ctx: TestContext, userId: string): Promise<string> {
  const uuid = freshCase();
  await ctx.db.run(sql`insert into quota_ledger (id, user_id, case_uuid, event_id, source, counted_at, kind) values (${'pp-' + uuid}, ${userId}, ${uuid}, ${'ev-' + uuid}, 'free_page', 1, 'patient_page')`);
  return uuid;
}

const bytesOf = (n: number, fill = 7): Uint8Array<ArrayBuffer> => new Uint8Array(new ArrayBuffer(n)).fill(fill);

/** Extra things a test may say: the case to charge the page to (default: a fresh charged case), and more headers. */
interface SendOpts {
  caseRef?: string;
  headers?: Record<string, string>;
}
async function send(ctx: TestContext, method: 'POST' | 'PUT', path: string, token: string | null, body: Uint8Array | string, contentType: string | null = 'application/octet-stream', opts: SendOpts = {}) {
  const owner = token ? ownerOfToken.get(token) : undefined;
  const caseRef = opts.caseRef ?? (method === 'POST' ? (owner ? await chargedCase(ctx, owner) : PAID_CASE) : undefined);
  return ctx.app.request(path, {
    method,
    headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(contentType ? { 'Content-Type': contentType } : {}), ...(method === 'POST' && caseRef ? { 'X-Charge-For': caseRef } : {}), ...(opts.headers ?? {}) },
    body: body as RequestInit['body'],
  });
}
const post = (ctx: TestContext, token: string | null, body: Uint8Array | string, contentType: string | null = 'application/octet-stream', opts: SendOpts = {}) => send(ctx, 'POST', '/v1/patient-pages', token, body, contentType, opts);
const put = (ctx: TestContext, token: string | null, id: string, body: Uint8Array | string, contentType: string | null = 'application/octet-stream', opts: SendOpts = {}) => send(ctx, 'PUT', `/v1/patient-pages/${id}`, token, body, contentType, opts);
const list = (ctx: TestContext, token: string | null) => ctx.app.request('/v1/patient-pages', { headers: token ? { Authorization: `Bearer ${token}` } : {} });
const stop = (ctx: TestContext, token: string | null, id: string) => ctx.app.request(`/v1/patient-pages/${id}`, { method: 'DELETE', headers: token ? { Authorization: `Bearer ${token}` } : {} });
const open = (ctx: TestContext, id: string, ip = '203.0.113.1') => ctx.app.request(`/v1/public/patient-page/${id}`, { headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', 'cf-connecting-ip': ip } });

async function create(ctx: TestContext, user: TestUser, body: Uint8Array = bytesOf(64)): Promise<{ id: string; createdAt: number; updatedAt: number; endsAt: number }> {
  const res = await post(ctx, user.token, body);
  if (res.status !== 201) throw new Error(`create failed: ${res.status} ${await res.text()}`);
  return (await json(res)).page;
}

const rows = (ctx: TestContext) => ctx.db.all<Record<string, unknown>>(sql`select * from patient_pages order by created_at, id`);
const row = async (ctx: TestContext, id: string) => (await rows(ctx)).find((r) => r.id === id);
/** Set the owner's cap straight in its own settings row (the owner API path is tested separately). */
const setCap = (ctx: TestContext, value: string) => ctx.db.run(sql`insert into app_settings (key, value) values ('patient_pages_max', ${value}) on conflict (key) do update set value = excluded.value`);

describe('POST /v1/patient-pages', () => {
  it('stores the exact bytes under a random key with the 92-day store expiry and answers the new page', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await dentist(ctx);
    const bytes = Uint8Array.from({ length: 300 }, (_, i) => (i * 7) % 256);
    const res = await post(ctx, u.token, bytes);
    expect(res.status).toBe(201);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    const { page } = await json(res);
    expect(page.id).toMatch(PATIENT_PAGE_ID_RE);
    expect(page).toEqual({ id: page.id, createdAt: ctx.now(), updatedAt: ctx.now(), endsAt: patientPageEndsAt(ctx.now()), size: 300, openCount: 0, lastOpenedAt: null, alive: true });

    const stored = await row(ctx, page.id);
    expect(stored).toMatchObject({ user_id: u.id, size: 300, created_at: ctx.now(), updated_at: ctx.now(), revoked_at: null, open_count: 0, last_opened_at: null });
    const key = String(stored!.storage_key);
    expect(key).toMatch(/^[a-f0-9]{48}$/);
    expect(ctx.storage.files.size).toBe(1);
    const file = ctx.storage.files.get(key)!;
    expect([...file.bytes]).toEqual([...bytes]);
    expect(file.ttlSeconds).toBe(92 * 86400);
    expect(file.ttlSeconds).toBe(PATIENT_PAGE_TTL_SECONDS);
    expect(file.mime).toBe('application/octet-stream');
  });

  it('draws different ids and storage keys every time', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await dentist(ctx);
    const a = await create(ctx, u);
    const b = await create(ctx, u);
    expect(a.id).not.toBe(b.id);
    expect(new Set((await rows(ctx)).map((r) => r.storage_key)).size).toBe(2);
  });

  it('needs the right content type (a charset after it is fine)', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await dentist(ctx);
    expect((await post(ctx, u.token, bytesOf(10), 'application/json')).status).toBe(415);
    expect((await post(ctx, u.token, bytesOf(10), 'text/html')).status).toBe(415);
    expect((await post(ctx, u.token, bytesOf(10), null)).status).toBe(415);
    const bad = await post(ctx, u.token, bytesOf(10), 'image/png');
    expect((await json(bad)).error.code).toBe('unsupported_media_type');
    expect((await post(ctx, u.token, bytesOf(10), 'application/octet-stream; charset=binary')).status).toBe(201);
    expect(ctx.storage.files.size).toBe(1);
  });

  it('refuses an empty body (422) and anything over 2 MB (413), storing nothing', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await dentist(ctx);
    const empty = await post(ctx, u.token, new Uint8Array(0));
    expect(empty.status).toBe(422);
    expect((await json(empty)).error.code).toBe('page_empty');

    const big = await post(ctx, u.token, bytesOf(PATIENT_PAGE_MAX_BYTES + 1));
    expect(big.status).toBe(413);
    expect((await json(big)).error.code).toBe('page_too_large');

    // Far beyond the route's body limit: stopped before it is read.
    expect((await post(ctx, u.token, bytesOf(PATIENT_PAGE_MAX_BYTES + 5000))).status).toBe(413);

    expect(ctx.storage.files.size).toBe(0);
    expect(await rows(ctx)).toEqual([]);
  });

  it('accepts exactly 2 MB', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await dentist(ctx);
    const res = await post(ctx, u.token, bytesOf(PATIENT_PAGE_MAX_BYTES));
    expect(res.status).toBe(201);
    expect((await json(res)).page.size).toBe(PATIENT_PAGE_MAX_BYTES);
  });

  it('needs a login on every route', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const res = await post(ctx, null, bytesOf(10));
    expect(res.status).toBe(401);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect((await put(ctx, null, 'abcdefghijklmnop', bytesOf(10))).status).toBe(401);
    expect((await list(ctx, null)).status).toBe(401);
    expect((await stop(ctx, null, 'abcdefghijklmnop')).status).toBe(401);
    expect((await post(ctx, 'not-a-token', bytesOf(10))).status).toBe(401);
    expect(ctx.storage.files.size).toBe(0);
  });

  it('limits how fast one dentist can upload (20 per 10 minutes)', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await dentist(ctx);
    await setCap(ctx, '500');
    for (let i = 0; i < 20; i++) expect((await post(ctx, u.token, bytesOf(10))).status).toBe(201);
    const rate = await post(ctx, u.token, bytesOf(10));
    expect(rate.status).toBe(429);
    expect((await json(rate)).error.code).toBe('rate_limited');
  });
});

describe('the cap on live pages (the owner setting rules.patientPagesMax)', () => {
  it('is 50 when the owner never set it: the 51st live page is refused with 429 patient_page_limit and keeps no bytes', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await dentist(ctx);
    for (let i = 0; i < 50; i++) {
      await ctx.db.run(sql`insert into patient_pages (id, user_id, storage_key, size, created_at, updated_at) values (${'id' + String(i).padStart(14, '0')}, ${u.id}, ${'k' + i}, 10, ${ctx.now()}, ${ctx.now()})`);
    }
    const refused = await post(ctx, u.token, bytesOf(10));
    expect(refused.status).toBe(429);
    expect((await json(refused)).error.code).toBe('patient_page_limit');
    expect(ctx.storage.files.size).toBe(0);
    expect((await rows(ctx)).length).toBe(50);
    expect((await json(await list(ctx, u.token))).max).toBe(50);
  });

  it('follows the owner setting, per dentist, and making room (stopping a page) lets the next one in', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const owner = await dentist(ctx, 'owner');
    const u = await dentist(ctx);
    const other = await dentist(ctx);
    const saved = await api(ctx, owner.token, '/v1/admin/settings/rules', { method: 'PUT', body: { countRule: 'export', offlineGraceDays: 14, patientPagesMax: 2 } });
    expect(saved.status).toBe(200);
    const a = await create(ctx, u);
    await create(ctx, u);
    const third = await post(ctx, u.token, bytesOf(10));
    expect(third.status).toBe(429);
    expect((await json(third)).error.code).toBe('patient_page_limit');
    expect(ctx.storage.files.size).toBe(2);
    expect((await post(ctx, other.token, bytesOf(10))).status).toBe(201); // another dentist is not affected
    expect((await stop(ctx, u.token, a.id)).status).toBe(200);
    expect((await post(ctx, u.token, bytesOf(10))).status).toBe(201);
  });

  it('after the owner lowers it, existing pages stay (and can still be updated and opened) but no new one is made until there is room', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await dentist(ctx);
    await setCap(ctx, '5');
    const pages = [await create(ctx, u), await create(ctx, u), await create(ctx, u)];
    await setCap(ctx, '2');
    const listed = await json(await list(ctx, u.token));
    expect(listed.items).toHaveLength(3);
    expect(listed.max).toBe(2);
    expect((await put(ctx, u.token, pages[0]!.id, bytesOf(20))).status).toBe(200);
    expect((await open(ctx, pages[1]!.id)).status).toBe(200);
    expect((await post(ctx, u.token, bytesOf(10))).status).toBe(429);
    await stop(ctx, u.token, pages[0]!.id); // 2 live = the cap: still full
    expect((await post(ctx, u.token, bytesOf(10))).status).toBe(429);
    await stop(ctx, u.token, pages[1]!.id); // 1 live: room for one
    expect((await post(ctx, u.token, bytesOf(10))).status).toBe(201);
  });

  it('a stored value that is not a whole number from 1 to 500 means the default 50', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await dentist(ctx);
    for (const bad of ['0', '501', '-3', '2.5', '"7"', 'null', 'abc', '']) {
      await setCap(ctx, bad);
      expect([bad, (await json(await list(ctx, u.token))).max]).toEqual([bad, 50]);
    }
    await setCap(ctx, '500');
    expect((await json(await list(ctx, u.token))).max).toBe(500);
    await setCap(ctx, '1');
    expect((await json(await list(ctx, u.token))).max).toBe(1);
    await create(ctx, u);
    expect((await post(ctx, u.token, bytesOf(10))).status).toBe(429);
    // A hand-edited bad value must not lock anybody out: the create path reads it the same way (default 50), so one page still fits.
    await setCap(ctx, '0');
    expect((await post(ctx, u.token, bytesOf(10))).status).toBe(201);
  });
});

describe('PUT /v1/patient-pages/:id', () => {
  it('replaces the bytes under the same id, deletes the old bytes, keeps the open count and starts the 90 days again', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await dentist(ctx);
    const first = bytesOf(100, 1);
    const page = await create(ctx, u, first);
    await open(ctx, page.id, '198.51.100.1');
    await open(ctx, page.id, '198.51.100.2');
    const oldKey = String((await row(ctx, page.id))!.storage_key);
    ctx.advance(10 * DAY);

    const next = Uint8Array.from({ length: 250 }, (_, i) => (i * 3) % 256);
    const res = await put(ctx, u.token, page.id, next);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    const body = await json(res);
    expect(body.page).toEqual({ id: page.id, createdAt: page.createdAt, updatedAt: ctx.now(), endsAt: patientPageEndsAt(ctx.now()), size: 250, openCount: 2, lastOpenedAt: page.createdAt, alive: true });

    const stored = (await row(ctx, page.id))!;
    expect(stored).toMatchObject({ size: 250, created_at: page.createdAt, updated_at: ctx.now(), open_count: 2, revoked_at: null });
    const newKey = String(stored.storage_key);
    expect(newKey).not.toBe(oldKey);
    expect(ctx.storage.files.size).toBe(1);
    expect(ctx.storage.files.has(oldKey)).toBe(false);
    const file = ctx.storage.files.get(newKey)!;
    expect([...file.bytes]).toEqual([...next]);
    expect(file.ttlSeconds).toBe(92 * 86400);
    expect((await rows(ctx)).length).toBe(1);

    const served = await open(ctx, page.id, '198.51.100.3');
    expect([...new Uint8Array(await served.arrayBuffer())]).toEqual([...next]);
  });

  it("answers 404 page_gone for somebody else's page and changes nothing", async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await dentist(ctx);
    const stranger = await dentist(ctx);
    const page = await create(ctx, u, bytesOf(64, 5));
    const before = await row(ctx, page.id);
    const res = await put(ctx, stranger.token, page.id, bytesOf(30, 9));
    expect(res.status).toBe(404);
    expect((await json(res)).error.code).toBe('page_gone');
    expect(await row(ctx, page.id)).toEqual(before);
    expect(ctx.storage.files.size).toBe(1); // the stranger's bytes were not kept
    const served = await open(ctx, page.id);
    expect([...new Uint8Array(await served.arrayBuffer())]).toEqual([...bytesOf(64, 5)]);
  });

  it('answers 404 page_gone for an unknown id and a malformed id, keeping no bytes (a stopped or expired page of theirs is not gone: see "comes back")', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await dentist(ctx);
    const live = await create(ctx, u);
    const filesBefore = ctx.storage.files.size;
    for (const id of ['AAAAAAAAAAAAAAAA', 'short', '..%2F..%2Fetc']) {
      const res = await put(ctx, u.token, id, bytesOf(20));
      expect([id, res.status]).toEqual([id, 404]);
      expect((await json(res)).error.code).toBe('page_gone');
    }
    expect(ctx.storage.files.size).toBe(filesBefore);
    expect((await row(ctx, live.id))!.size).toBe(64); // untouched (a refused update changes nothing)
  });

  it('refuses a wrong content type (415), an empty body (422) and anything over 2 MB (413) without touching the page', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await dentist(ctx);
    const page = await create(ctx, u);
    const before = await row(ctx, page.id);
    expect((await put(ctx, u.token, page.id, bytesOf(10), 'application/json')).status).toBe(415);
    expect((await put(ctx, u.token, page.id, new Uint8Array(0))).status).toBe(422);
    expect((await put(ctx, u.token, page.id, bytesOf(PATIENT_PAGE_MAX_BYTES + 1))).status).toBe(413);
    expect((await put(ctx, u.token, page.id, bytesOf(PATIENT_PAGE_MAX_BYTES + 5000))).status).toBe(413);
    expect(await row(ctx, page.id)).toEqual(before);
    expect(ctx.storage.files.size).toBe(1);
  });

  it('is alive 89 days after the last update, gone at 91; an update on day 80 keeps it alive on day 169 and ends it by day 171', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await dentist(ctx);
    const page = await create(ctx, u);
    ctx.advance(80 * DAY);
    const updated = await put(ctx, u.token, page.id, bytesOf(32));
    expect(updated.status).toBe(200);
    expect((await json(updated)).page.endsAt).toBe(patientPageEndsAt(ctx.now()));
    ctx.advance(89 * DAY); // day 169 of the page, 89 days after the update
    expect((await open(ctx, page.id, '198.51.100.1')).status).toBe(200);
    expect((await json(await list(ctx, u.token))).items.map((p: { id: string }) => p.id)).toEqual([page.id]);
    ctx.advance(2 * DAY); // day 171: 91 days after the update
    expect((await open(ctx, page.id, '198.51.100.2')).status).toBe(404);
    expect((await put(ctx, u.token, page.id, bytesOf(32))).status).toBe(200); // the page is theirs: it comes back under the same id
    expect((await open(ctx, page.id, '198.51.100.3')).status).toBe(200);
  });

  it('two updates at the same moment both succeed, the later swap wins, and no bytes are left behind', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await dentist(ctx);
    const page = await create(ctx, u, bytesOf(10, 1));
    const [a, b] = await Promise.all([put(ctx, u.token, page.id, bytesOf(20, 2)), put(ctx, u.token, page.id, bytesOf(30, 3))]);
    expect([a.status, b.status]).toEqual([200, 200]);
    const stored = (await row(ctx, page.id))!;
    expect(ctx.storage.files.size).toBe(1);
    expect(ctx.storage.files.has(String(stored.storage_key))).toBe(true);
    expect([20, 30]).toContain(stored.size);
  });

  it('limits how fast one dentist can update (60 per 10 minutes)', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await dentist(ctx);
    const page = await create(ctx, u);
    for (let i = 0; i < 60; i++) expect((await put(ctx, u.token, page.id, bytesOf(10))).status).toBe(200);
    const rate = await put(ctx, u.token, page.id, bytesOf(10));
    expect(rate.status).toBe(429);
    expect((await json(rate)).error.code).toBe('rate_limited');
  });
});

describe('GET /v1/patient-pages and DELETE /v1/patient-pages/:id', () => {
  it('lists only the signed-in dentist live pages, most recently updated first, with the cap', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await dentist(ctx);
    const other = await dentist(ctx);
    const first = await create(ctx, u);
    ctx.advance(MIN);
    const second = await create(ctx, u);
    await create(ctx, other);
    ctx.advance(MIN);
    await put(ctx, u.token, first.id, bytesOf(40)); // the first is now the most recently updated
    const res = await list(ctx, u.token);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    const body = await json(res);
    expect(body.items.map((p: { id: string }) => p.id)).toEqual([first.id, second.id]);
    expect(body.max).toBe(50);
    expect(Object.keys(body).sort()).toEqual(['items', 'max']);
    expect(body.items[0]).toMatchObject({ openCount: 0, lastOpenedAt: null, size: 40, createdAt: first.createdAt, updatedAt: ctx.now() });
  });

  it('shows the open count and last open (opening changes nothing about the end date)', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await dentist(ctx);
    const page = await create(ctx, u);
    ctx.advance(2 * HOUR);
    await open(ctx, page.id, '198.51.100.1');
    ctx.advance(HOUR);
    await open(ctx, page.id, '198.51.100.2');
    const { items } = await json(await list(ctx, u.token));
    expect(items[0]).toMatchObject({ id: page.id, openCount: 2, lastOpenedAt: page.createdAt + 3 * HOUR, updatedAt: page.createdAt, endsAt: patientPageEndsAt(page.createdAt) });
  });

  it('stopping ends the page at once and removes its bytes; a second stop, a stranger and an unknown id answer 200 without effect; a malformed id is 404', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await dentist(ctx);
    const stranger = await dentist(ctx);
    const page = await create(ctx, u);

    const notMine = await stop(ctx, stranger.token, page.id);
    expect(notMine.status).toBe(200);
    expect((await open(ctx, page.id)).status).toBe(200); // still alive: a stranger's stop did nothing
    expect(ctx.storage.files.size).toBe(1);

    const mine = await stop(ctx, u.token, page.id);
    expect(mine.status).toBe(200);
    expect(await json(mine)).toEqual({ ok: true });
    expect(mine.headers.get('cache-control')).toBe('private, no-store');
    expect(ctx.storage.files.size).toBe(0);
    const gone = await open(ctx, page.id, '198.51.100.9');
    expect(gone.status).toBe(404);
    expect((await json(gone)).error.code).toBe('page_gone');
    expect((await stop(ctx, u.token, page.id)).status).toBe(200);
    expect((await stop(ctx, u.token, 'AAAAAAAAAAAAAAAA')).status).toBe(200);
    expect((await json(await list(ctx, u.token))).items).toEqual([]);
    for (const id of ['abc', '..%2F..%2Fetc', 'abcdefghijklmnopq', 'abcdefghijklmno!']) expect((await stop(ctx, u.token, id)).status, id).toBe(404);
  });

  it("purges a dentist's dead pages (rows and bytes) the next time they list", async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await dentist(ctx);
    const old = await create(ctx, u);
    const stopped = await create(ctx, u);
    await stop(ctx, u.token, stopped.id);
    ctx.advance(60 * DAY);
    const young = await create(ctx, u);
    ctx.advance(40 * DAY); // `old` is 100 days old (dead since day 90), `young` 40
    expect(ctx.storage.files.size).toBe(2);
    const body = await json(await list(ctx, u.token));
    expect(body.items.map((p: { id: string }) => p.id)).toEqual([young.id]);
    // Their cases keep the rows (the same link can come back), but the bytes are gone and the rows say so.
    expect((await row(ctx, old.id))!.storage_key).toBe(`gone:${old.id}`);
    expect((await row(ctx, stopped.id))!.storage_key).toBe(`gone:${stopped.id}`);
    expect(String((await row(ctx, young.id))!.storage_key)).toMatch(/^[a-f0-9]{48}$/);
    expect(ctx.storage.files.size).toBe(1);
  });

  it("purges a dentist's dead pages the next time they create one, and only their own", async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await dentist(ctx);
    const other = await dentist(ctx);
    const old = await create(ctx, u);
    const stopped = await create(ctx, u);
    await stop(ctx, u.token, stopped.id);
    const othersOld = await create(ctx, other);
    ctx.advance(91 * DAY);
    const fresh = await create(ctx, u);
    expect((await row(ctx, old.id))!.storage_key).toBe(`gone:${old.id}`);
    expect((await row(ctx, stopped.id))!.storage_key).toBe(`gone:${stopped.id}`);
    expect(String((await row(ctx, othersOld.id))!.storage_key)).toMatch(/^[a-f0-9]{48}$/); // somebody else's dead page waits for their own next visit
    expect(await row(ctx, fresh.id)).toBeDefined();
    expect(ctx.storage.files.size).toBe(2); // other's old bytes + the new one
  });

  it('dead pages do not count towards the cap', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await dentist(ctx);
    await setCap(ctx, '1');
    await create(ctx, u);
    expect((await post(ctx, u.token, bytesOf(10))).status).toBe(429);
    ctx.advance(91 * DAY);
    expect((await post(ctx, u.token, bytesOf(10))).status).toBe(201);
  });

  it('deleting a dentist deletes their page rows', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await dentist(ctx);
    const other = await dentist(ctx);
    await create(ctx, u);
    const keep = await create(ctx, other);
    await ctx.db.run(sql`delete from users where id = ${u.id}`);
    expect((await rows(ctx)).map((r) => r.id)).toEqual([keep.id]);
  });
});

describe('GET /v1/public/patient-page/:id', () => {
  it('serves the exact bytes with strict headers, without a login', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await dentist(ctx);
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
    const u = await dentist(ctx);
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
    expect((await row(ctx, id))!.last_opened_at).toBe(ctx.now());
  });

  it('is alive 89 days after creation and gone at 91; the bytes are gone then and the page is marked stopped', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await dentist(ctx);
    const { id } = await create(ctx, u);
    ctx.advance(89 * DAY);
    expect((await open(ctx, id, '198.51.100.1')).status).toBe(200);
    expect(ctx.storage.files.size).toBe(1);
    ctx.advance(2 * DAY);
    const dead = await open(ctx, id, '198.51.100.2');
    expect(dead.status).toBe(404);
    expect((await json(dead)).error.code).toBe('page_gone');
    expect(ctx.storage.files.size).toBe(0);
    expect((await row(ctx, id))!.revoked_at).not.toBeNull();
  });

  it('is alive for the 90 days it promises plus a day of room, and dead after that (never earlier than the date the dentist read)', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await dentist(ctx);
    const { id } = await create(ctx, u);
    ctx.advance(90 * DAY + HOUR); // past 90 x 24 h: the end a dentist in a country that put its clocks back reads (calendar days) is up to an hour later
    expect((await open(ctx, id, '198.51.100.1')).status).toBe(200);
    ctx.advance(DAY - HOUR - 1);
    expect((await open(ctx, id, '198.51.100.2')).status).toBe(200);
    ctx.advance(1);
    expect((await open(ctx, id, '198.51.100.3')).status).toBe(404);
  });

  it('THE OCTOBER BUG: updated 20 Oct 00:35 in Cairo, the page shows 18 Jan 2027 and the server keeps it alive at least until then', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await dentist(ctx);
    const { id } = await create(ctx, u);
    const bug = Date.UTC(2026, 9, 19, 21, 35); // 20 Oct 2026 00:35 in Cairo (UTC+3 still)
    await ctx.db.run(sql`update patient_pages set updated_at = ${bug} where id = ${id}`);
    const shown = patientPageEndsAt(bug);
    expect(new Date(shown).toISOString()).toBe('2027-01-17T22:35:00.000Z'); // 18 Jan 2027 00:35 in Cairo (UTC+2)
    const real = patientPageStopsAt(bug);
    expect(real).toBeGreaterThanOrEqual(shown);
    // the server is still serving right before `shown`, and dead after `real`
    ctx.setNow(shown - 1);
    expect((await open(ctx, id, '198.51.100.1')).status).toBe(200);
    ctx.setNow(real);
    expect((await open(ctx, id, '198.51.100.2')).status).toBe(404);
  });

  it('opening never starts or extends any clock: the page opened on day 89 still ends on day 90', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await dentist(ctx);
    const { id, createdAt } = await create(ctx, u);
    ctx.advance(89 * DAY);
    for (const ip of ['198.51.100.1', '198.51.100.2', '198.51.100.3']) expect((await open(ctx, id, ip)).status).toBe(200);
    expect((await row(ctx, id))!.updated_at).toBe(createdAt);
    ctx.advance(2 * DAY);
    expect((await open(ctx, id, '198.51.100.4')).status).toBe(404);
  });

  it('answers a missing, a malformed, an expired and a stopped page in exactly the same way', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await dentist(ctx);
    const expired = await create(ctx, u);
    const stopped = await create(ctx, u);
    await stop(ctx, u.token, stopped.id);
    ctx.advance(91 * DAY);
    const answers: { status: number; text: string }[] = [];
    for (const id of ['AAAAAAAAAAAAAAAA', 'short', 'x'.repeat(40), expired.id, stopped.id]) {
      const res = await open(ctx, id, '198.51.100.7');
      answers.push({ status: res.status, text: await res.text() });
    }
    expect(new Set(answers.map((a) => a.text)).size).toBe(1);
    expect(answers.every((a) => a.status === 404)).toBe(true);
    expect(JSON.parse(answers[0]!.text).error.code).toBe('page_gone');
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
    const u = await dentist(ctx);
    const { id } = await create(ctx, u);
    ctx.storage.files.clear(); // the store expired them before the row was cleaned
    expect((await open(ctx, id)).status).toBe(404);
  });

  it('does not serve a share link id and a share link route does not serve a patient page', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await dentist(ctx);
    const page = await create(ctx, u);
    expect((await ctx.app.request(`/v1/public/share/${page.id}`, { headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', 'cf-connecting-ip': '198.51.100.1' } })).status).toBe(404);
    const shared = await ctx.app.request('/v1/share', { method: 'POST', headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', Authorization: `Bearer ${u.token}`, 'Content-Type': 'application/octet-stream' }, body: bytesOf(10) });
    expect((await open(ctx, (await json(shared)).share.id, '198.51.100.2')).status).toBe(404);
  });
});

describe('what the server can learn from a patient page', () => {
  const MARKER = 'PATIENT-AHMED-SPECIALTY-ORTHO LANG-AR <html><body>case text</body></html>';
  const COLUMNS = ['aftercare_from', 'aftercare_n', 'case_ref', 'created_at', 'engine_at', 'id', 'key_box', 'last_opened_at', 'notified_at', 'open_count', 'preview_at', 'preview_by', 'preview_card', 'preview_desc', 'preview_image_key', 'preview_lang', 'preview_ribbon', 'preview_title', 'revoked_at', 'size', 'storage_key', 'updated_at', 'user_id'];

  it('keeps nothing about the patient: no answer and no stored row carries text, names, a language or a specialty, and the bytes are stored exactly as sent', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await dentist(ctx);
    const upload = new TextEncoder().encode(MARKER); // what the device sends is ciphertext; here it is plaintext on purpose, to prove the server never reads or repeats it
    const created = await post(ctx, u.token, upload);
    const { page } = await json(created.clone());
    const texts: string[] = [await created.text()];
    texts.push(await (await list(ctx, u.token)).text());
    const publicRes = await open(ctx, page.id);
    texts.push([...publicRes.headers.entries()].map(([k, v]) => `${k}: ${v}`).join('\n'));
    expect(new Uint8Array(await publicRes.arrayBuffer())).toEqual(upload); // stored exactly, never parsed
    const replaced = new TextEncoder().encode(MARKER + ' (second visit)');
    const updated = await put(ctx, u.token, page.id, replaced);
    texts.push(await updated.text());
    const storedKey = String((await row(ctx, page.id))!.storage_key);
    expect(ctx.storage.files.get(storedKey)!.bytes).toEqual(replaced);
    texts.push(await (await open(ctx, 'AAAAAAAAAAAAAAAA')).text());
    texts.push(await (await post(ctx, u.token, 'x', 'application/json')).text());
    texts.push(await (await post(ctx, u.token, new Uint8Array(0))).text());
    texts.push(await (await put(ctx, u.token, 'nope', replaced)).text());
    texts.push(await (await put(ctx, u.token, 'AAAAAAAAAAAAAAAA', replaced)).text());
    texts.push(await (await stop(ctx, u.token, 'nope')).text());
    texts.push(await (await stop(ctx, u.token, page.id)).text());
    texts.push(await (await open(ctx, page.id, '198.51.100.9')).text());
    texts.push(await (await post(ctx, null, replaced)).text());

    // The route path and the one mandated error code say "patient"; the random page id is not text. Everything else must be free of the words.
    const clean = (text: string) => text.replaceAll(page.id, 'ID').replaceAll('patient_page_limit', 'LIMIT').replaceAll('patient-page', 'ROUTE');
    const stored = JSON.stringify(await rows(ctx)).replace(/"preview_\w+":null,?/g, ''); // (the chat-preview columns are null here: they hold nothing until a device sends a record, see chatPreview.test.ts)
    for (const text of [...texts, stored]) {
      expect(clean(text)).not.toMatch(/patient|specialty|<html|name|ortho|ahmed|lang|case text/i);
    }
    const columns = (await ctx.db.all<{ name: string }>(sql`select name from pragma_table_info('patient_pages')`)).map((c) => c.name);
    expect(columns.sort()).toEqual(COLUMNS);
  });

  it('the cap error says nothing about anybody (its code is the only mention of the word)', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await dentist(ctx);
    await setCap(ctx, '1');
    await create(ctx, u);
    const refused = await post(ctx, u.token, new TextEncoder().encode(MARKER));
    expect(refused.status).toBe(429);
    const text = await refused.text();
    expect(text.replaceAll('patient_page_limit', 'LIMIT')).not.toMatch(/patient|specialty|name|ahmed|lang/i);
  });

  it('the stored row is only ids, a size, times, a count and the anonymous case reference', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await dentist(ctx);
    const { id } = await create(ctx, u, new TextEncoder().encode(MARKER));
    await open(ctx, id);
    const stored = (await row(ctx, id))!;
    expect(Object.keys(stored).sort()).toEqual(COLUMNS);
    expect(String(stored.id)).toMatch(PATIENT_PAGE_ID_RE);
    expect(String(stored.storage_key)).toMatch(/^[a-f0-9]{48}$/);
    expect(stored.size).toBe(MARKER.length);
    expect(stored.user_id).toBe(u.id);
    expect(Object.values(stored).filter((v) => typeof v === 'string').sort()).toEqual([u.id, String(stored.id), String(stored.storage_key), String(stored.case_ref)].sort());
    expect(stored.case_ref).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/); // the case's anonymous sync id, nothing else
    expect(stored.key_box).toBeNull();
  });
});
