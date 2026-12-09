import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestContext, type TestContext } from '../test/helpers.js';
import { json, makeUser, type TestUser } from '../test/adminHelpers.js';

/** "Every device can show every link": the device that holds the key of an older link sends it locked for the account, once. */
const REF = '1b2c3d4e-5f60-4a71-8b92-a3b4c5d6e7f8';
const BOX = 'B'.repeat(342);
const DAY = 86_400_000;

let ctx: TestContext;
beforeEach(async () => {
  ctx = await createTestContext({ simpleCatalogue: true });
});
afterEach(async () => {
  await ctx.close();
});

const auth = (u: TestUser) => ({ Authorization: `Bearer ${u.token}` });
const make = async (u: TestUser, extra: Record<string, string> = {}): Promise<string> => {
  const res = await ctx.app.request('/v1/share', {
    method: 'POST',
    headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', ...auth(u), 'Content-Type': 'application/octet-stream', ...extra },
    body: new Uint8Array([1, 2, 3, 4]),
  });
  return (await json(res)).share.id;
};
const putBox = (u: TestUser | null, id: string, headers: Record<string, string> = { 'x-share-case': REF, 'x-share-key-box': BOX }) =>
  ctx.app.request(`/v1/share/${id}/box`, { method: 'PUT', headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', ...(u ? auth(u) : {}), ...headers } });
const row = async (id: string) => (await ctx.db.all<Record<string, unknown>>(sql`select * from share_links where id = ${id}`))[0]!;

describe('PUT /v1/share/:id/box', () => {
  it('fills the empty locked key and the case of an older link, and the case list then names it', async () => {
    const owner = await makeUser(ctx);
    const id = await make(owner);
    expect(await row(id)).toMatchObject({ key_box: null, case_ref: null });
    const res = await putBox(owner, id);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect((await json(res)).share).toMatchObject({ id, keyBox: BOX, caseRef: REF });
    expect(await row(id)).toMatchObject({ key_box: BOX, case_ref: REF });
    const list = await ctx.app.request(`/v1/share/case/${REF}`, { headers: auth(owner) });
    expect((await json(list)).shares.map((s: { id: string; keyBox: string }) => [s.id, s.keyBox])).toEqual([[id, BOX]]);
  });

  it('never replaces a box that is already there (a second device cannot overwrite the first)', async () => {
    const owner = await makeUser(ctx);
    const id = await make(owner, { 'x-share-case': REF, 'x-share-key-box': BOX });
    const res = await putBox(owner, id, { 'x-share-case': REF, 'x-share-key-box': 'C'.repeat(342) });
    expect(res.status).toBe(200);
    expect((await json(res)).share.keyBox).toBe(BOX);
    expect((await row(id)).key_box).toBe(BOX);
  });

  it('is for the owner and an alive link only, and wants a box that looks like one', async () => {
    const owner = await makeUser(ctx);
    const stranger = await makeUser(ctx);
    const id = await make(owner);
    expect((await putBox(null, id)).status).toBe(401);
    expect((await putBox(stranger, id)).status).toBe(404);
    expect((await putBox(owner, 'short')).status).toBe(404);
    expect((await putBox(owner, id, { 'x-share-case': REF })).status).toBe(422);
    expect((await putBox(owner, id, { 'x-share-case': REF, 'x-share-key-box': 'not a box' })).status).toBe(422);
    expect((await row(id)).key_box).toBeNull();
    ctx.advance(8 * DAY);
    expect((await putBox(owner, id)).status).toBe(404);
  });

  it('keeps a case already set, and ignores a case that is not a UUID', async () => {
    const owner = await makeUser(ctx);
    const other = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
    const withCase = await make(owner, { 'x-share-case': other });
    await putBox(owner, withCase);
    expect(await row(withCase)).toMatchObject({ case_ref: other, key_box: BOX });
    const none = await make(owner);
    await putBox(owner, none, { 'x-share-case': 'nope', 'x-share-key-box': BOX });
    expect(await row(none)).toMatchObject({ case_ref: null, key_box: BOX });
  });
});
