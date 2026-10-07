import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import type { D1Meter } from '../db/d1.js';
import { createTestContext, type TestContext } from '../test/helpers.js';
import { json, makeUser, type TestUser } from '../test/adminHelpers.js';

/**
 * Cloudflare's free plan allows about 50 D1 calls per request, and a whole `batch` counts as ONE call. Patient pages are created, updated,
 * listed and opened often (the public open is hit by every viewer), so what each endpoint costs is pinned here through a fake D1 that counts
 * calls (logins are checked from the token, with no database call; the file store is KV, not D1). The owner's cap is read INSIDE the same
 * batch that needs it, so a create is one call, not two.
 */
const meter: D1Meter = { calls: 0 };
const DAY = 86_400_000;

async function calls(run: () => Response | Promise<Response>): Promise<{ calls: number; status: number }> {
  meter.calls = 0;
  const res = await run();
  return { calls: meter.calls, status: res.status };
}

/** The case whose page charge pays for the pages these tests create (a proof handle only: see `X-Charge-For`). */
const PAID_CASE = '7d0f0c1e-5b7a-4b3e-9a55-0a1b2c3d4e5f';
/** A dentist whose patient page for `PAID_CASE` is already charged (a free first page), so creating a page is allowed. */
async function dentist(ctx: TestContext, role: 'user' | 'owner' = 'user') {
  const u = await makeUser(ctx, role);
  await ctx.db.run(sql`insert into quota_ledger (id, user_id, case_uuid, event_id, source, counted_at, kind) values (${'pp-' + u.id}, ${u.id}, ${PAID_CASE}, ${'ev-' + u.id}, 'free_page', 1, 'patient_page')`);
  return u;
}

const bytes = new Uint8Array(64).fill(3);
const auth = (u: TestUser) => ({ Authorization: `Bearer ${u.token}`, 'Content-Type': 'application/octet-stream' });
const post = (ctx: TestContext, u: TestUser) => ctx.app.request('/v1/patient-pages', { method: 'POST', headers: { ...auth(u), 'X-Charge-For': PAID_CASE }, body: bytes });
const put = (ctx: TestContext, u: TestUser, id: string) => ctx.app.request(`/v1/patient-pages/${id}`, { method: 'PUT', headers: auth(u), body: new Uint8Array(32).fill(4) });
const list = (ctx: TestContext, u: TestUser) => ctx.app.request('/v1/patient-pages', { headers: { Authorization: `Bearer ${u.token}` } });
const stop = (ctx: TestContext, u: TestUser, id: string) => ctx.app.request(`/v1/patient-pages/${id}`, { method: 'DELETE', headers: { Authorization: `Bearer ${u.token}` } });
const open = (ctx: TestContext, id: string, ip: string) => ctx.app.request(`/v1/public/patient-page/${id}`, { headers: { 'cf-connecting-ip': ip } });
const setCap = (ctx: TestContext, value: string) => ctx.db.run(sql`insert into app_settings (key, value) values ('patient_pages_max', ${value}) on conflict (key) do update set value = excluded.value`);

describe('what the patient-page endpoints cost, in Cloudflare D1 calls', () => {
  it('create is 1 call (cap, purge and insert in one batch), also when old dead pages are purged and when the owner set a cap', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true, d1Meter: meter });
    const u = await dentist(ctx);
    expect(await calls(() => post(ctx, u))).toEqual({ calls: 1, status: 201 });
    await setCap(ctx, '9');
    expect(await calls(() => post(ctx, u))).toEqual({ calls: 1, status: 201 });
    ctx.advance(91 * DAY);
    expect(await calls(() => post(ctx, u))).toEqual({ calls: 1, status: 201 });
  });

  it('a refused create (the cap) is 1 call too: the one guard says why', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true, d1Meter: meter });
    const u = await dentist(ctx);
    await setCap(ctx, '2');
    await post(ctx, u);
    await post(ctx, u);
    expect(await calls(() => post(ctx, u))).toEqual({ calls: 1, status: 429 });
  });

  it('update is 1 call (select and swap in one batch); a refused one (gone, not theirs) is 1 call as well', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true, d1Meter: meter });
    const u = await dentist(ctx);
    const stranger = await dentist(ctx);
    const { page } = await json(await post(ctx, u));
    expect(await calls(() => put(ctx, u, page.id))).toEqual({ calls: 1, status: 200 });
    expect(await calls(() => put(ctx, stranger, page.id))).toEqual({ calls: 1, status: 404 });
    expect(await calls(() => put(ctx, u, 'nope'))).toEqual({ calls: 0, status: 404 });
    ctx.advance(91 * DAY);
    expect(await calls(() => put(ctx, u, page.id))).toEqual({ calls: 1, status: 404 });
  });

  it('list is 1 call (purge, live pages and the cap in one batch), with or without dead pages to purge', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true, d1Meter: meter });
    const u = await dentist(ctx);
    expect(await calls(() => list(ctx, u))).toEqual({ calls: 1, status: 200 });
    await post(ctx, u);
    await post(ctx, u);
    expect(await calls(() => list(ctx, u))).toEqual({ calls: 1, status: 200 });
    ctx.advance(91 * DAY);
    expect(await calls(() => list(ctx, u))).toEqual({ calls: 1, status: 200 });
  });

  it('a public open is 1 call: counted, or a repeat from the same address, or of a dead or unknown page; a malformed id is 0', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true, d1Meter: meter });
    const u = await dentist(ctx);
    const { page } = await json(await post(ctx, u));
    expect(await calls(() => open(ctx, page.id, '198.51.100.1'))).toEqual({ calls: 1, status: 200 });
    expect(await calls(() => open(ctx, page.id, '198.51.100.1'))).toEqual({ calls: 1, status: 200 });
    expect(await calls(() => open(ctx, page.id, '198.51.100.2'))).toEqual({ calls: 1, status: 200 });
    expect(await calls(() => open(ctx, 'nope', '198.51.100.1'))).toEqual({ calls: 0, status: 404 });
    expect(await calls(() => open(ctx, 'AAAAAAAAAAAAAAAA', '198.51.100.1'))).toEqual({ calls: 1, status: 404 });
    ctx.advance(91 * DAY);
    expect(await calls(() => open(ctx, page.id, '198.51.100.1'))).toEqual({ calls: 1, status: 404 });
    expect(await calls(() => open(ctx, page.id, '198.51.100.3'))).toEqual({ calls: 1, status: 404 });
  });

  it('stop is 1 call, and so is a second stop', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true, d1Meter: meter });
    const u = await dentist(ctx);
    const { page } = await json(await post(ctx, u));
    expect(await calls(() => stop(ctx, u, page.id))).toEqual({ calls: 1, status: 200 });
    expect(await calls(() => stop(ctx, u, page.id))).toEqual({ calls: 1, status: 200 });
    expect(await calls(() => stop(ctx, u, 'nope'))).toEqual({ calls: 0, status: 404 });
  });

  it('gives the same answers on the D1 path as the rules say (cap, lifetime, update, purge)', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true, d1Meter: meter });
    const u = await dentist(ctx);
    await setCap(ctx, '3');
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) ids.push((await json(await post(ctx, u))).page.id);
    expect((await post(ctx, u)).status).toBe(429);
    expect((await open(ctx, ids[0]!, '198.51.100.1')).status).toBe(200);
    expect((await json(await list(ctx, u))).items).toHaveLength(3);
    ctx.advance(80 * DAY);
    expect((await put(ctx, u, ids[0]!)).status).toBe(200);
    ctx.advance(11 * DAY); // the other two are 91 days old, the first 11 days since its update
    expect((await open(ctx, ids[1]!, '198.51.100.2')).status).toBe(404);
    expect((await open(ctx, ids[0]!, '198.51.100.2')).status).toBe(200);
    const listed = await json(await list(ctx, u));
    expect(listed.items.map((p: { id: string }) => p.id)).toEqual([ids[0]]);
    expect(listed.max).toBe(3);
    expect((await post(ctx, u)).status).toBe(201);
    expect(ctx.storage.files.size).toBe(2);
  });
});
