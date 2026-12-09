import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { D1Meter } from '../db/d1.js';
import { createTestContext, type TestContext } from '../test/helpers.js';
import { json, makeUser, type TestUser } from '../test/adminHelpers.js';

/**
 * "Is there a newer copy?" for a page that is open on someone's screen (`.../meta`): only a version number, one plain read, no open counted, never cached, with its own allowance.
 * The three pages: a patient page (its last upload time), a shared case and a readable link `/dr/<handle>/<name>` (the link's update counter).
 */
const DAY = 86_400_000;
const bytes = new Uint8Array(64).fill(7);
const PAID_CASE = '7d0f0c1e-5b7a-4b3e-9a55-0a1b2c3d4e5f';
const meter: D1Meter = { calls: 0 };

let ctx: TestContext;
beforeEach(async () => {
  ctx = await createTestContext({ simpleCatalogue: true, d1Meter: meter });
});
afterEach(async () => {
  await ctx.close();
});

const auth = (u: TestUser) => ({ Authorization: `Bearer ${u.token}`, 'Content-Type': 'application/octet-stream' });
async function dentist(): Promise<TestUser> {
  const u = await makeUser(ctx);
  await ctx.db.run(sql`insert into quota_ledger (id, user_id, case_uuid, event_id, source, counted_at, kind) values (${'pp-' + u.id}, ${u.id}, ${PAID_CASE}, ${'ev-' + u.id}, 'free_page', 1, 'patient_page')`);
  return u;
}
async function newPage(u: TestUser): Promise<string> {
  const res = await ctx.app.request('/v1/patient-pages', { method: 'POST', headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', ...auth(u), 'X-Charge-For': PAID_CASE }, body: bytes });
  expect(res.status).toBe(201);
  return (await json(res)).page.id;
}
const updatePage = (u: TestUser, id: string) => ctx.app.request(`/v1/patient-pages/${id}`, { method: 'PUT', headers: auth(u), body: new Uint8Array(32).fill(4) });
const newShare = async (u: TestUser): Promise<string> => {
  const res = await ctx.app.request('/v1/share', { method: 'POST', headers: auth(u), body: bytes });
  expect(res.status).toBe(201);
  return (await json(res)).share.id;
};
const updateShare = (u: TestUser, id: string) => ctx.app.request(`/v1/share/${id}`, { method: 'PUT', headers: auth(u), body: new Uint8Array(80).fill(9) });
const get = (path: string, ip = '203.0.113.9') => ctx.app.request(path, { headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', 'cf-connecting-ip': ip } });
const calls = async (run: () => Response | Promise<Response>) => {
  meter.calls = 0;
  const res = await run();
  return { calls: meter.calls, status: res.status };
};

describe('GET /v1/public/patient-page/:id/meta', () => {
  it('answers the time of the last upload, grows with every update, is never cached and counts no open', async () => {
    const u = await dentist();
    const id = await newPage(u);
    const first = await get(`/v1/public/patient-page/${id}/meta`);
    expect(first.status).toBe(200);
    expect(first.headers.get('cache-control')).toBe('no-store');
    const a = (await json(first)).rev as number;
    expect(a).toBe(ctx.now());
    ctx.advance(5_000);
    expect((await updatePage(u, id)).status).toBe(200);
    const b = (await json(await get(`/v1/public/patient-page/${id}/meta`))).rev as number;
    expect(b).toBeGreaterThan(a);
    const stored = (await ctx.db.all<Record<string, unknown>>(sql`select open_count, last_opened_at from patient_pages where id = ${id}`))[0]!;
    expect(stored).toMatchObject({ open_count: 0, last_opened_at: null });
  });

  it('is one D1 call; a stopped, expired, unknown or malformed page answers the same 404', async () => {
    const u = await dentist();
    const id = await newPage(u);
    expect(await calls(() => get(`/v1/public/patient-page/${id}/meta`))).toEqual({ calls: 1, status: 200 });
    expect(await calls(() => get('/v1/public/patient-page/AAAAAAAAAAAAAAAA/meta'))).toEqual({ calls: 1, status: 404 });
    expect((await get('/v1/public/patient-page/short/meta')).status).toBe(404);
    ctx.advance(91 * DAY);
    const dead = await get(`/v1/public/patient-page/${id}/meta`);
    expect(dead.status).toBe(404);
    expect(dead.headers.get('cache-control')).toBe('no-store');
    expect((await json(dead)).error.code).toBe('page_gone');
  });

  it('has its own allowance per address: the 241st look in 10 minutes is refused (429), another address is not', async () => {
    const u = await dentist();
    const id = await newPage(u);
    for (let i = 0; i < 240; i++) expect((await get(`/v1/public/patient-page/${id}/meta`, '198.51.100.7')).status).toBe(200);
    expect((await get(`/v1/public/patient-page/${id}/meta`, '198.51.100.7')).status).toBe(429);
    expect((await get(`/v1/public/patient-page/${id}/meta`, '198.51.100.8')).status).toBe(200);
  });
});

describe('the full download carries the same version in a header', () => {
  it('a patient page and a shared case both say their version, which is what the meta route answers', async () => {
    const u = await dentist();
    const id = await newPage(u);
    const open = await get(`/v1/public/patient-page/${id}`);
    expect(open.status).toBe(200);
    expect(open.headers.get('x-page-rev')).toBe(String((await json(await get(`/v1/public/patient-page/${id}/meta`))).rev));
    const sid = await newShare(u);
    ctx.advance(1_000);
    expect((await updateShare(u, sid)).status).toBe(200);
    const shared = await get(`/v1/public/share/${sid}`);
    expect(shared.headers.get('x-page-rev')).toBe('1');
    expect(String((await json(await get(`/v1/public/share/${sid}/meta`))).rev)).toBe('1');
  });
});

describe('GET /v1/public/share/:id/meta and the readable address', () => {
  it('answers the link\'s update counter (0, then 1 after an update), no open counted, no renewal', async () => {
    const u = await makeUser(ctx);
    const id = await newShare(u);
    const res = await get(`/v1/public/share/${id}/meta`);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect((await json(res)).rev).toBe(0);
    ctx.advance(1_000);
    expect((await updateShare(u, id)).status).toBe(200);
    expect((await json(await get(`/v1/public/share/${id}/meta`))).rev).toBe(1);
    const stored = (await ctx.db.all<Record<string, unknown>>(sql`select open_count, last_opened_at from share_links where id = ${id}`))[0]!;
    expect(stored).toMatchObject({ open_count: 0, last_opened_at: null });
  });

  it('is one D1 call; an unknown, malformed or dead link answers the same 404', async () => {
    const u = await makeUser(ctx);
    const id = await newShare(u);
    expect(await calls(() => get(`/v1/public/share/${id}/meta`))).toEqual({ calls: 1, status: 200 });
    expect((await get('/v1/public/share/not-a-link/meta')).status).toBe(404);
    ctx.advance(8 * DAY); // never opened: dead on day 8
    const dead = await get(`/v1/public/share/${id}/meta`);
    expect(dead.status).toBe(404);
    expect((await json(dead)).error.code).toBe('share_gone');
  });

  it('the readable address /dr/<handle>/<name> has the same meta', async () => {
    const u = await makeUser(ctx);
    const id = await newShare(u);
    await ctx.db.run(sql`insert into portfolio_pages (user_id, handle, name, created_at, updated_at) values (${u.id}, ${'dr-test'}, ${'Dr Test'}, ${ctx.now()}, ${ctx.now()})`);
    await ctx.db.run(sql`update share_links set slug = ${'my-case'} where id = ${id}`);
    const res = await get('/v1/public/share/by/dr-test/my-case/meta');
    expect(res.status).toBe(200);
    expect((await json(res)).rev).toBe(0);
    expect(await calls(() => get('/v1/public/share/by/dr-test/my-case/meta'))).toEqual({ calls: 1, status: 200 });
    expect((await get('/v1/public/share/by/dr-test/other/meta')).status).toBe(404);
    expect((await get('/v1/public/share/by/nobody/my-case/meta')).status).toBe(404);
  });
});
