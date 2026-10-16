import { describe, expect, it } from 'vitest';
import type { D1Meter } from '../db/d1.js';
import { createTestContext, type TestContext } from '../test/helpers.js';
import { json, makeUser, type TestUser } from '../test/adminHelpers.js';

/**
 * Cloudflare's free plan allows about 50 D1 calls per request, and a whole `batch` counts as ONE call. Share links are created, listed and
 * opened often (the public open is hit by every viewer), so what each endpoint costs is pinned here through a fake D1 that counts calls
 * (logins are checked from the token, with no database call; the file store is KV, not D1).
 */
const meter: D1Meter = { calls: 0 };
const DAY = 86_400_000;

async function calls(run: () => Response | Promise<Response>): Promise<{ calls: number; status: number }> {
  meter.calls = 0;
  const res = await run();
  return { calls: meter.calls, status: res.status };
}

const bytes = new Uint8Array(64).fill(3);
const post = (ctx: TestContext, u: TestUser) =>
  ctx.app.request('/v1/share', { method: 'POST', headers: { Authorization: `Bearer ${u.token}`, 'Content-Type': 'application/octet-stream' }, body: bytes });
const list = (ctx: TestContext, u: TestUser) => ctx.app.request('/v1/share', { headers: { Authorization: `Bearer ${u.token}` } });
const revoke = (ctx: TestContext, u: TestUser, id: string) => ctx.app.request(`/v1/share/${id}`, { method: 'DELETE', headers: { Authorization: `Bearer ${u.token}` } });
const open = (ctx: TestContext, id: string, ip: string) => ctx.app.request(`/v1/public/share/${id}`, { headers: { 'cf-connecting-ip': ip } });

describe('what the share endpoints cost, in Cloudflare D1 calls', () => {
  it('create is 1 call (guards, purge and insert in one batch), also when old dead links are purged', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true, d1Meter: meter });
    const u = await makeUser(ctx);
    expect(await calls(() => post(ctx, u))).toEqual({ calls: 1, status: 201 });
    ctx.advance(8 * DAY);
    expect(await calls(() => post(ctx, u))).toEqual({ calls: 1, status: 201 });
  });

  it('a refused create (a limit) is 2 calls: the batch, then one read to say which limit', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true, d1Meter: meter });
    const u = await makeUser(ctx);
    for (let i = 0; i < 5; i++) await post(ctx, u);
    expect(await calls(() => post(ctx, u))).toEqual({ calls: 2, status: 429 });
  });

  it('list is 1 call, with or without dead links to purge', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true, d1Meter: meter });
    const u = await makeUser(ctx);
    expect(await calls(() => list(ctx, u))).toEqual({ calls: 1, status: 200 });
    await post(ctx, u);
    await post(ctx, u);
    expect(await calls(() => list(ctx, u))).toEqual({ calls: 1, status: 200 });
    ctx.advance(8 * DAY);
    expect(await calls(() => list(ctx, u))).toEqual({ calls: 1, status: 200 });
  });

  it('a public open is 1 call when counted and 1 call when it is a repeat from the same address', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true, d1Meter: meter });
    const u = await makeUser(ctx);
    const { share } = await json(await post(ctx, u));
    expect(await calls(() => open(ctx, share.id, '198.51.100.1'))).toEqual({ calls: 1, status: 200 });
    expect(await calls(() => open(ctx, share.id, '198.51.100.1'))).toEqual({ calls: 1, status: 200 });
    expect(await calls(() => open(ctx, share.id, '198.51.100.2'))).toEqual({ calls: 1, status: 200 });
  });

  it('an open of a malformed id is 0 calls; of a dead or unknown link, 2 calls (look, then finish it off)', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true, d1Meter: meter });
    const u = await makeUser(ctx);
    const { share } = await json(await post(ctx, u));
    expect(await calls(() => open(ctx, 'nope', '198.51.100.1'))).toEqual({ calls: 0, status: 404 });
    expect(await calls(() => open(ctx, 'AAAAAAAAAAAAAAAA', '198.51.100.1'))).toEqual({ calls: 2, status: 404 });
    ctx.advance(8 * DAY);
    expect(await calls(() => open(ctx, share.id, '198.51.100.1'))).toEqual({ calls: 2, status: 404 });
  });

  it('a create that knows its case and replaces the others is still 1 call; the case look-up is 1 call', async () => {
    const REF = '7d0f0c1e-5b7a-4b3e-9a55-0a1b2c3d4e5f';
    const BOX = 'Qm94'.repeat(85) + 'AB';
    const ctx = await createTestContext({ simpleCatalogue: true, d1Meter: meter });
    const u = await makeUser(ctx);
    const headers = { Authorization: `Bearer ${u.token}`, 'Content-Type': 'application/octet-stream', 'x-share-case': REF, 'x-share-key-box': BOX, 'x-share-scope': 'full', 'x-share-hide-patient': '1' };
    expect(await calls(() => ctx.app.request('/v1/share', { method: 'POST', headers, body: bytes }))).toEqual({ calls: 1, status: 201 });
    expect(await calls(() => ctx.app.request('/v1/share', { method: 'POST', headers: { ...headers, 'x-share-replace': '1' }, body: bytes }))).toEqual({ calls: 1, status: 201 });
    expect(await calls(() => ctx.app.request(`/v1/share/case/${REF}`, { headers: { Authorization: `Bearer ${u.token}` } }))).toEqual({ calls: 1, status: 200 });
    expect(await calls(() => ctx.app.request('/v1/share/case/not-a-uuid', { headers: { Authorization: `Bearer ${u.token}` } }))).toEqual({ calls: 0, status: 200 });
    // Refused for a limit: the batch (with its replace) is rolled back as a whole, then one read says which limit.
    for (let i = 0; i < 4; i++) await ctx.app.request('/v1/share', { method: 'POST', headers: { ...headers, 'x-share-case': '1b2c3d4e-5f60-4a71-8b92-a3b4c5d6e7f8' }, body: bytes });
    expect(await calls(() => ctx.app.request('/v1/share', { method: 'POST', headers: { ...headers, 'x-share-case': '1b2c3d4e-5f60-4a71-8b92-a3b4c5d6e7f8' }, body: bytes }))).toEqual({ calls: 2, status: 429 });
    const kept = await json(await ctx.app.request(`/v1/share/case/${REF}`, { headers: { Authorization: `Bearer ${u.token}` } }));
    expect(kept.shares).toHaveLength(1);
  });

  it('revoke is 1 call', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true, d1Meter: meter });
    const u = await makeUser(ctx);
    const { share } = await json(await post(ctx, u));
    expect(await calls(() => revoke(ctx, u, share.id))).toEqual({ calls: 1, status: 200 });
    expect(await calls(() => revoke(ctx, u, share.id))).toEqual({ calls: 1, status: 404 });
  });

  it('gives the same answers on the D1 path as the rules say (limits, lifetime, purge)', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true, d1Meter: meter });
    const u = await makeUser(ctx);
    const ids: string[] = [];
    for (let i = 0; i < 5; i++) ids.push((await json(await post(ctx, u))).share.id);
    expect((await post(ctx, u)).status).toBe(429);
    expect((await open(ctx, ids[0]!, '198.51.100.1')).status).toBe(200);
    expect((await json(await list(ctx, u))).active).toBe(5);
    ctx.advance(6 * 86_400_000);
    expect((await open(ctx, ids[0]!, '198.51.100.2')).status).toBe(200); // an open on day 6 renews that link
    ctx.advance(2 * 86_400_000); // day 8: the four never-opened links are 8 days old, the opened one was opened 2 days ago
    expect((await json(await list(ctx, u))).active).toBe(1);
    expect((await open(ctx, ids[1]!, '198.51.100.3')).status).toBe(404);
    expect((await post(ctx, u)).status).toBe(201);
    expect(ctx.storage.files.size).toBe(2);
  });
});
