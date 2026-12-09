import { describe, expect, it } from 'vitest';
import type { D1Meter } from '../db/d1.js';
import { createTestContext } from '../test/helpers.js';
import { api, json, makeUser } from '../test/adminHelpers.js';
import { addFeature, makeShare, newVisitor, postBeacon, postVisit } from '../test/shareVisitHelpers.js';

/**
 * What the visit funnel costs, in Cloudflare D1 calls (a whole `batch` is ONE call; the free plan allows about 50 per request).
 * The public visit and beacon are hit by every viewer of a shared page, so they must stay at one call each.
 */
const meter: D1Meter = { calls: 0 };

async function calls(run: () => Response | Promise<Response>): Promise<{ calls: number; status: number }> {
  meter.calls = 0;
  const res = await run();
  return { calls: meter.calls, status: res.status };
}

describe('what the share-visit endpoints cost, in Cloudflare D1 calls', () => {
  it('a visit is 1 call (guard + insert in one batch), a repeat visit is 1 call, an unknown link is 1 call, a malformed id or body is 0', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true, d1Meter: meter });
    const owner = await makeUser(ctx);
    const shareId = await makeShare(ctx, owner);
    const visitor = newVisitor();
    expect(await calls(() => postVisit(ctx, shareId, { visitor }))).toEqual({ calls: 1, status: 200 });
    expect(await calls(() => postVisit(ctx, shareId, { visitor }))).toEqual({ calls: 1, status: 200 });
    expect(await calls(() => postVisit(ctx, 'AAAAAAAAAAAAAAAA', { visitor }))).toEqual({ calls: 1, status: 404 });
    expect(await calls(() => postVisit(ctx, 'nope', { visitor }))).toEqual({ calls: 0, status: 404 });
    expect(await calls(() => postVisit(ctx, shareId, { visitor: 'short' }))).toEqual({ calls: 0, status: 422 });
    ctx.close();
  });

  it('a beacon is exactly 1 call (one statement), also for a browser it never saw; a bad body is 0', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true, d1Meter: meter });
    const owner = await makeUser(ctx);
    const shareId = await makeShare(ctx, owner);
    const visitor = newVisitor();
    await postVisit(ctx, shareId, { visitor });
    expect(await calls(() => postBeacon(ctx, shareId, { visitor, seconds: 12, scroll: 30, cta: 'signup' }))).toEqual({ calls: 1, status: 204 });
    expect(await calls(() => postBeacon(ctx, shareId, { visitor: newVisitor(), seconds: 12, scroll: 30 }))).toEqual({ calls: 1, status: 204 });
    expect(await calls(() => postBeacon(ctx, shareId, { visitor, seconds: -5, scroll: 30 }))).toEqual({ calls: 0, status: 422 });
    expect(await calls(() => postBeacon(ctx, 'nope', { visitor, seconds: 5, scroll: 30 }))).toEqual({ calls: 0, status: 404 });
    ctx.close();
  });

  it('registering with a visit id costs one more call than without (the account is read back after its batch), and linking itself adds none', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true, d1Meter: meter });
    const owner = await makeUser(ctx);
    const shareId = await makeShare(ctx, owner);
    const visitor = newVisitor();
    await postVisit(ctx, shareId, { visitor });
    const register = (n: number, extra: object) =>
      ctx.app.request('/v1/auth/register', {
        method: 'POST',
        headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', 'Content-Type': 'application/json', 'X-CC-Auth': '1' },
        body: JSON.stringify({ name: `Dr Call ${n}`, phone: `0101234590${n}`, email: `call${n}@example.com`, password: 'goodpass1', ...extra }),
      });
    const plain = await calls(() => register(1, {}));
    const linked = await calls(() => register(2, { visitor }));
    const noRow = await calls(() => register(3, { visitor: newVisitor() }));
    expect(plain.status).toBe(201);
    expect(linked.status).toBe(201);
    expect(linked.calls).toBe(plain.calls + 1);
    expect(noRow.calls).toBe(linked.calls);
    ctx.close();
  });

  it('the per-dentist features read is 1 call (existence, features and share numbers in one batch), also for an unknown id', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true, d1Meter: meter });
    const owner = await makeUser(ctx, 'owner');
    const dentist = await makeUser(ctx);
    await addFeature(ctx, dentist.id, 'ocr');
    const get = (id: string) => api(ctx, owner.token, `/v1/admin/users/${id}/features`);
    const known = await calls(() => get(dentist.id));
    expect(known.status).toBe(200);
    expect((await json(await get(dentist.id))).items).toHaveLength(1);
    // the permission check reads the staff member's role first (that part is not new); everything new is ONE call
    const unknown = await calls(() => get('3f2b8c1e-5d4a-4b6f-9a7e-1c2d3e4f5a6b'));
    expect(unknown.status).toBe(404);
    expect(unknown.calls).toBe(known.calls);
    // and a bare user read costs the same permission overhead + 1
    const base = await calls(() => api(ctx, owner.token, '/v1/admin/users/not-a-uuid'));
    expect(known.calls - base.calls).toBe(1);
    ctx.close();
  });
});
