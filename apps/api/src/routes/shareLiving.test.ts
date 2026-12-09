import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SHARE_FOLLOWERS_MAX, SHARE_FOLLOWS_MAX, SHARE_ID_RE, SHARE_TTL_SECONDS, shareDiesAt } from '@casecapture/shared';
import type { D1Meter } from '../db/d1.js';
import { createTestContext, type TestContext } from '../test/helpers.js';
import { api, json, makeUser, type TestUser } from '../test/adminHelpers.js';
import { fakePushService, makePhone, type Phone } from '../test/pushHelpers.js';

/**
 * Living share links: a link lives 7 days after its LAST open, the owner can replace the shared copy under the same link, and other dentists can follow a case
 * and are told (bell + phone, generic words) when the copy is replaced.
 */
const HOUR = 3_600_000;
const DAY = 86_400_000;
const bytesOf = (n: number, fill = 7): Uint8Array<ArrayBuffer> => new Uint8Array(new ArrayBuffer(n)).fill(fill);
const MARKER = 'PATIENT-SECRET-TEXT-123';

let ctx: TestContext;
let service: ReturnType<typeof fakePushService>;
let tasks: Promise<unknown>[];
const meter: D1Meter = { calls: 0 };

beforeEach(async () => {
  tasks = [];
  service = fakePushService();
  ctx = await createTestContext({ simpleCatalogue: true, fetch: service.fetch, defer: (t) => tasks.push(t), d1Meter: meter });
});
afterEach(async () => {
  await ctx.close();
});
const settle = async () => void (await Promise.all(tasks.splice(0)));

const auth = (u: TestUser) => ({ Authorization: `Bearer ${u.token}` });
const post = (u: TestUser, body: Uint8Array = bytesOf(64), extra: Record<string, string> = {}) =>
  ctx.app.request('/v1/share', { method: 'POST', headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', ...auth(u), 'Content-Type': 'application/octet-stream', ...extra }, body: body as RequestInit['body'] });
const put = (u: TestUser | null, id: string, body: Uint8Array = bytesOf(80, 9), contentType = 'application/octet-stream') =>
  ctx.app.request(`/v1/share/${id}`, { method: 'PUT', headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', ...(u ? auth(u) : {}), 'Content-Type': contentType }, body: body as RequestInit['body'] });
const open = (id: string, ip = '203.0.113.1') => ctx.app.request(`/v1/public/share/${id}`, { headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', 'cf-connecting-ip': ip } });
const follow = (u: TestUser | null, id: string) => ctx.app.request(`/v1/share/${id}/follow`, { method: 'POST', headers: u ? auth(u) : {} });
const unfollow = (u: TestUser, id: string) => ctx.app.request(`/v1/share/${id}/follow`, { method: 'DELETE', headers: auth(u) });
const follows = (u: TestUser | null) => ctx.app.request('/v1/share/follows', { headers: u ? auth(u) : {} });
const list = (u: TestUser) => ctx.app.request('/v1/share', { headers: auth(u) });
const row = async (id: string) => (await ctx.db.all<Record<string, unknown>>(sql`select * from share_links where id = ${id}`))[0];
const create = async (u: TestUser, body?: Uint8Array, extra?: Record<string, string>): Promise<{ id: string }> => {
  const res = await post(u, body, extra);
  if (res.status !== 201) throw new Error(`create failed ${res.status}`);
  return (await json(res)).share;
};
const calls = async (run: () => Response | Promise<Response>) => {
  meter.calls = 0;
  const res = await run();
  return { calls: meter.calls, status: res.status };
};
async function phoneFor(u: TestUser, lang: 'en' | 'ar' = 'en'): Promise<Phone> {
  const phone = await makePhone(lang);
  const res = await api(ctx, u.token, '/v1/me/push', { method: 'PUT', body: phone.body });
  if (res.status !== 200) throw new Error(`subscribe failed ${res.status}`);
  ctx.advance(7);
  return phone;
}

describe('a link lives 7 days after its last open', () => {
  it('an open on day 6 keeps it alive; 8 days after the last open it is dead; never opened, dead on day 8', async () => {
    const owner = await makeUser(ctx);
    const a = await create(owner);
    const b = await create(owner);
    ctx.advance(6 * DAY);
    expect((await open(a.id, '198.51.100.1')).status).toBe(200);
    ctx.advance(2 * DAY); // day 8
    expect((await open(a.id, '198.51.100.2')).status).toBe(200); // opened 2 days ago: alive
    expect((await open(b.id, '198.51.100.3')).status).toBe(404); // never opened, made 8 days ago
    expect((await json(await list(owner))).shares.map((s: { id: string }) => s.id)).toEqual([a.id]);
    ctx.advance(8 * DAY);
    expect((await open(a.id, '198.51.100.4')).status).toBe(404);
  });

  it("an alive link's bytes get a fresh store expiry at most once a day, and are never deleted while it is alive", async () => {
    const owner = await makeUser(ctx);
    const { id } = await create(owner);
    const key = String((await row(id))!.storage_key);
    const puts: number[] = [];
    const realPut = ctx.storage.put.bind(ctx.storage);
    ctx.storage.put = async (k, bytes, mime, opts) => {
      puts.push(opts?.ttlSeconds ?? -1);
      return realPut(k, bytes, mime, opts);
    };
    ctx.advance(2 * HOUR);
    expect((await open(id, '198.51.100.1')).status).toBe(200); // made 2 hours ago: no renewal yet
    expect(puts).toEqual([]);
    ctx.advance(2 * DAY);
    expect((await open(id, '198.51.100.2')).status).toBe(200); // last renewal 2 days ago: renewed
    expect(puts).toEqual([SHARE_TTL_SECONDS]);
    ctx.advance(3 * HOUR);
    expect((await open(id, '198.51.100.3')).status).toBe(200); // renewed 3 hours ago: not again
    expect(puts).toHaveLength(1);
    ctx.advance(5 * DAY);
    expect((await open(id, '198.51.100.4')).status).toBe(200);
    expect(puts).toHaveLength(2);
    expect(ctx.storage.files.has(key)).toBe(true);
    expect((await row(id))!.renewed_at).toBe(ctx.now());
  });

  it('a failing store write on renewal never fails the open', async () => {
    const owner = await makeUser(ctx);
    const { id } = await create(owner);
    ctx.storage.put = async () => {
      throw new Error('store down');
    };
    ctx.advance(2 * DAY);
    expect((await open(id)).status).toBe(200);
  });
});

describe('PUT /v1/share/:id (update the shared copy)', () => {
  it('replaces the page under the same id, the old bytes are deleted, the key box and the life stay', async () => {
    const owner = await makeUser(ctx);
    const BOX = 'A'.repeat(342);
    const { id } = await create(owner, bytesOf(64, 1), { 'x-share-case': '1b2c3d4e-5f60-4a71-8b92-a3b4c5d6e7f8', 'x-share-key-box': BOX });
    const oldKey = String((await row(id))!.storage_key);
    await open(id, '198.51.100.1');
    const before = await row(id);
    ctx.advance(3 * HOUR);
    const next = bytesOf(120, 5);
    const res = await put(owner, id, next);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    const { share } = await json(res);
    expect(share).toMatchObject({ id, rev: 1, updatedAt: ctx.now(), size: 120, keyBox: BOX, openCount: 1, followers: 0 });
    const after = (await row(id))!;
    expect(after.storage_key).not.toBe(oldKey);
    expect(ctx.storage.files.has(oldKey)).toBe(false);
    expect(ctx.storage.files.size).toBe(1);
    expect([...ctx.storage.files.get(String(after.storage_key))!.bytes]).toEqual([...next]);
    expect(ctx.storage.files.get(String(after.storage_key))!.ttlSeconds).toBe(SHARE_TTL_SECONDS);
    // updating is not an open: the life does not renew
    expect(after.last_opened_at).toBe(before!.last_opened_at);
    expect(after.open_count).toBe(1);
    expect(share.diesAt).toBe(shareDiesAt({ createdAt: Number(before!.created_at), lastOpenedAt: Number(before!.last_opened_at) }));
    // and the viewer gets the new page under the same link
    const viewer = await open(id, '198.51.100.9');
    expect([...new Uint8Array(await viewer.arrayBuffer())]).toEqual([...next]);
    // a second update bumps the number again
    expect((await json(await put(owner, id, bytesOf(10)))).share.rev).toBe(2);
  });

  it('is for the owner only, for an alive link only, with the right body', async () => {
    const owner = await makeUser(ctx);
    const stranger = await makeUser(ctx);
    const { id } = await create(owner);
    const oldKey = String((await row(id))!.storage_key);
    expect((await put(null, id)).status).toBe(401);
    expect((await put(stranger, id)).status).toBe(404);
    expect((await put(owner, 'short')).status).toBe(404);
    expect((await put(owner, id, bytesOf(10), 'application/json')).status).toBe(415);
    expect((await put(owner, id, new Uint8Array(0))).status).toBe(422);
    expect(String((await row(id))!.storage_key)).toBe(oldKey);
    expect(ctx.storage.files.size).toBe(1); // every refused update removed its new bytes again
    ctx.advance(8 * DAY);
    const dead = await put(owner, id);
    expect(dead.status).toBe(404);
    expect((await json(dead)).error.code).toBe('share_gone');
    expect(ctx.storage.files.size).toBe(1);
    // a stopped link cannot be revived by an update
    const second = await create(owner);
    await ctx.app.request(`/v1/share/${second.id}`, { method: 'DELETE', headers: auth(owner) });
    expect((await put(owner, second.id)).status).toBe(404);
  });
});

describe('Follow this case', () => {
  it('needs a login, is idempotent, counts followers, and unfollowing is idempotent too', async () => {
    const owner = await makeUser(ctx);
    const a = await makeUser(ctx);
    const b = await makeUser(ctx);
    const { id } = await create(owner);
    expect((await follow(null, id)).status).toBe(401);
    expect(await json(await follow(a, id))).toEqual({ ok: true, followers: 1 });
    expect(await json(await follow(a, id))).toEqual({ ok: true, followers: 1 });
    expect(await json(await follow(b, id))).toEqual({ ok: true, followers: 2 });
    expect((await json(await list(owner))).shares[0].followers).toBe(2);
    expect((await json(await follows(a))).follows).toEqual([{ shareId: id, followedAt: expect.any(Number), alive: true, rev: 0, updatedAt: null }]);
    expect((await follows(null)).status).toBe(401);
    expect((await unfollow(a, id)).status).toBe(200);
    expect((await unfollow(a, id)).status).toBe(200);
    expect((await json(await follows(a))).follows).toEqual([]);
    expect((await json(await list(owner))).shares[0].followers).toBe(1);
  });

  it('refuses the owner, a dead link, a stopped link and a malformed id; a follower sees "no longer shared" when it ends', async () => {
    const owner = await makeUser(ctx);
    const fan = await makeUser(ctx);
    const { id } = await create(owner);
    const stopped = await create(owner);
    await ctx.app.request(`/v1/share/${stopped.id}`, { method: 'DELETE', headers: auth(owner) });
    const own = await follow(owner, id);
    expect(own.status).toBe(409);
    expect((await json(own)).error.code).toBe('share_follow_own');
    expect((await follow(fan, stopped.id)).status).toBe(404);
    expect((await follow(fan, 'nope')).status).toBe(404);
    expect((await follow(fan, 'AAAAAAAAAAAAAAAA')).status).toBe(404);
    expect((await follow(fan, id)).status).toBe(200);
    ctx.advance(8 * DAY);
    const gone = await follow(fan, id);
    expect(gone.status).toBe(404);
    expect((await json(gone)).error.code).toBe('share_gone');
    // the follow row is still listed (until the link row is purged) and says it is no longer alive
    expect((await json(await follows(fan))).follows[0]).toMatchObject({ shareId: id, alive: false });
    // once the owner's next visit purges the dead link, the follow goes with it
    await list(owner);
    await create(owner);
    expect((await json(await follows(fan))).follows).toEqual([]);
  });

  it('holds at most 500 followers per case and 200 follows per dentist (a repeat follow is always fine)', async () => {
    const owner = await makeUser(ctx);
    const fan = await makeUser(ctx);
    const late = await makeUser(ctx);
    const { id } = await create(owner);
    // Fill the case with 499 fake followers (rows only; the real follower is the 500th)
    await ctx.db.run(sql`pragma foreign_keys = off`);
    for (let i = 0; i < SHARE_FOLLOWERS_MAX - 1; i++) await ctx.db.run(sql`insert into share_follows (share_id, user_id, created_at) values (${id}, ${'ghost-' + i}, ${ctx.now()})`);
    await ctx.db.run(sql`pragma foreign_keys = on`);
    expect((await follow(fan, id)).status).toBe(200);
    expect((await follow(fan, id)).status).toBe(200); // repeat: fine at the cap
    const full = await follow(late, id);
    expect(full.status).toBe(429);
    expect((await json(full)).error.code).toBe('share_followers_full');

    // 200 follows for one dentist
    const keen = await makeUser(ctx);
    await ctx.db.run(sql`pragma foreign_keys = off`);
    for (let i = 0; i < SHARE_FOLLOWS_MAX; i++) await ctx.db.run(sql`insert into share_follows (share_id, user_id, created_at) values (${'ghost-link-' + i}, ${keen.id}, ${ctx.now()})`);
    await ctx.db.run(sql`pragma foreign_keys = on`);
    const fresh = await create(owner);
    const over = await follow(keen, fresh.id);
    expect(over.status).toBe(429);
    expect((await json(over)).error.code).toBe('share_follows_full');
  });

  it('keeps no key and no text: the follow row is three columns, and nothing in any table holds the page text', async () => {
    const owner = await makeUser(ctx);
    const fan = await makeUser(ctx);
    const { id } = await create(owner, new TextEncoder().encode(MARKER));
    await follow(fan, id);
    await put(owner, id, new TextEncoder().encode(MARKER + '-2'));
    const columns = (await ctx.db.all<{ name: string }>(sql`select name from pragma_table_info('share_follows')`)).map((c) => c.name);
    expect(columns.sort()).toEqual(['created_at', 'share_id', 'user_id']);
    const everything = JSON.stringify([
      await ctx.db.all(sql`select * from share_follows`),
      await ctx.db.all(sql`select * from share_links`),
      await ctx.db.all(sql`select * from notifications`),
      await json(await follows(fan)),
    ]);
    expect(everything).not.toContain('PATIENT');
    expect(everything).not.toMatch(/#k=|"key"|secret/i);
  });
});

describe('telling the followers when the copy is replaced', () => {
  it('writes ONE bell notice per follower (not the owner) and one generic phone notice, at most once per 12 hours per follower and link', async () => {
    const owner = await makeUser(ctx, 'user', { name: 'Dr Mona' });
    const fan = await makeUser(ctx);
    const other = await makeUser(ctx);
    const fanPhone = await phoneFor(fan, 'ar');
    const ownerPhone = await phoneFor(owner);
    const { id } = await create(owner);
    await follow(fan, id);
    await follow(other, id);
    ctx.advance(HOUR);
    expect((await put(owner, id)).status).toBe(200);
    await settle();
    const notices = await ctx.db.all<{ user_id: string; type: string; data: string; actor_id: string }>(sql`select user_id, type, data, actor_id from notifications where type = 'share_updated' order by user_id`);
    expect(notices.map((n) => n.user_id).sort()).toEqual([fan.id, other.id].sort());
    for (const n of notices) {
      expect(JSON.parse(n.data)).toEqual({ shareId: id, fromName: 'Dr Mona' });
      expect(n.actor_id).toBe(owner.id);
    }
    // exactly one push, to the follower's phone: the type, the sharer's name and the language - nothing of the case
    expect(service.sent).toHaveLength(1);
    expect(service.sent[0]!.url).toBe(fanPhone.endpoint);
    expect(await fanPhone.decrypt(service.sent[0]!.body)).toEqual({ type: 'share_updated', fromName: 'Dr Mona', lang: 'ar' });
    expect(service.sent.some((s) => s.url === ownerPhone.endpoint)).toBe(false);
    service.clear();

    // a second update 5 hours later: no new notice, no push
    ctx.advance(5 * HOUR);
    expect((await put(owner, id)).status).toBe(200);
    await settle();
    expect(await ctx.db.all(sql`select 1 from notifications where type = 'share_updated'`)).toHaveLength(2);
    expect(service.sent).toHaveLength(0);

    // 13 hours after the first: noticed again
    ctx.advance(8 * HOUR + 1);
    expect((await put(owner, id)).status).toBe(200);
    await settle();
    expect(await ctx.db.all(sql`select 1 from notifications where type = 'share_updated'`)).toHaveLength(4);
    expect(service.sent).toHaveLength(1);
    // the follower's list shows the new copy number
    expect((await json(await follows(fan))).follows[0]).toMatchObject({ rev: 3, alive: true });
  });

  it('a follower who left is not told, and a link with no followers writes no notice', async () => {
    const owner = await makeUser(ctx);
    const fan = await makeUser(ctx);
    const { id } = await create(owner);
    await put(owner, id);
    await follow(fan, id);
    await unfollow(fan, id);
    ctx.advance(HOUR);
    await put(owner, id);
    expect(await ctx.db.all(sql`select 1 from notifications where type = 'share_updated'`)).toHaveLength(0);
  });
});

describe('what each endpoint costs, in D1 calls', () => {
  it('update is 1 call; follow 1 (a refused one 2); unfollow 1; the follows list 1', async () => {
    const owner = await makeUser(ctx);
    const fan = await makeUser(ctx);
    const { id } = await create(owner);
    expect(await calls(() => follow(fan, id))).toEqual({ calls: 1, status: 200 });
    expect(await calls(() => follow(fan, id))).toEqual({ calls: 1, status: 200 });
    expect(await calls(() => follow(owner, id))).toEqual({ calls: 2, status: 409 });
    expect(await calls(() => follows(fan))).toEqual({ calls: 1, status: 200 });
    expect(await calls(() => put(owner, id))).toEqual({ calls: 1, status: 200 });
    expect(await calls(() => put(owner, id))).toEqual({ calls: 1, status: 200 });
    expect(await calls(() => unfollow(fan, id))).toEqual({ calls: 1, status: 200 });
    expect(await calls(() => put(owner, 'AAAAAAAAAAAAAAAA'))).toEqual({ calls: 1, status: 404 });
    // a counted open that renews the store expiry is still one database call
    ctx.advance(2 * DAY);
    expect(await calls(() => open(id, '198.51.100.1'))).toEqual({ calls: 1, status: 200 });
  });

  it('the ids made are real share ids', async () => {
    const owner = await makeUser(ctx);
    expect((await create(owner)).id).toMatch(SHARE_ID_RE);
  });
});
