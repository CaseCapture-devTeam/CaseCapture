import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PUSH_ACCOUNT_TYPES, PUSH_MAX_DEVICES, PUSH_NOTICE_TYPES, PUSH_TEAM_TYPES, pushKeyResponseSchema, pushOkResponseSchema, pushPayloadSchema, type PushPayload } from '@casecapture/shared';
import { createTestContext, type TestContext } from '../test/helpers.js';
import { json, makeUser, type TestUser } from '../test/adminHelpers.js';
import { addByName, addMember, appendEntry, call, ct, entryId, accept, startCase, rows, type SharedCase } from '../test/teamHelpers.js';
import { fakePushService, makePhone, type Phone } from '../test/pushHelpers.js';
import { PUSH_VAPID_KEY } from '../services/webPush.js';

let ctx: TestContext;
let service: ReturnType<typeof fakePushService>;
let tasks: Promise<unknown>[];
/** What the fake push service answers per endpoint (default 201). */
let status: Map<string, number | Error>;

beforeEach(async () => {
  tasks = [];
  status = new Map();
  service = fakePushService((url) => status.get(url) ?? 201);
  ctx = await createTestContext({ simpleCatalogue: true, fetch: service.fetch, defer: (t) => tasks.push(t) });
});
afterEach(async () => {
  await ctx.close();
});

/** Wait for every background send the routes started. */
const settle = async () => {
  await Promise.all(tasks.splice(0));
};
/** Two actions of one dentist must not share a millisecond (a notice is found by actor + time). */
const tick = () => ctx.advance(7);

const putPush = (u: TestUser | null, body: unknown) => call(ctx, u?.token ?? null, 'PUT', '/v1/me/push', body);
const delPush = (u: TestUser | null, body: unknown) => call(ctx, u?.token ?? null, 'DELETE', '/v1/me/push', body);
const subRows = (u?: TestUser) =>
  rows<{ id: string; user_id: string; endpoint: string; lang: string; created_at: number; seen_at: number; failed_at: number | null }>(
    ctx,
    u ? sql`select * from push_subscriptions where user_id = ${u.id} order by seen_at, rowid` : sql`select * from push_subscriptions order by seen_at, rowid`,
  );

async function subscribe(u: TestUser, lang: 'en' | 'ar' = 'en'): Promise<Phone> {
  const phone = await makePhone(lang);
  const res = await putPush(u, phone.body);
  if (res.status !== 200) throw new Error(`subscribe failed: ${res.status} ${await res.text()}`);
  tick();
  return phone;
}

// ---------------------------------------------------------------- the routes

describe('GET /v1/push/key', () => {
  it('needs a login, answers the public key (65 bytes, base64url) with no-store, the same one every time, and never the private half', async () => {
    const u = await makeUser(ctx, 'user');
    expect((await call(ctx, null, 'GET', '/v1/push/key')).status).toBe(401);
    const res = await call(ctx, u.token, 'GET', '/v1/push/key');
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    const text = await res.text();
    const body = pushKeyResponseSchema.parse(JSON.parse(text));
    expect(Buffer.from(body.key, 'base64url')).toHaveLength(65);
    expect(Object.keys(JSON.parse(text))).toEqual(['key']);
    const other = await makeUser(ctx, 'user');
    expect(await json(await call(ctx, other.token, 'GET', '/v1/push/key'))).toEqual(body);
    // the private half is in the database only
    const stored = JSON.parse((await rows<{ value: string }>(ctx, sql`select value from app_settings where key = ${PUSH_VAPID_KEY}`))[0]!.value) as { publicKey: string; privateJwk: { d: string } };
    expect(stored.publicKey).toBe(body.key);
    expect(text).not.toContain(stored.privateJwk.d);
  });

  it('is rate limited', async () => {
    const u = await makeUser(ctx, 'user');
    for (let i = 0; i < 30; i++) expect((await call(ctx, u.token, 'GET', '/v1/push/key')).status).toBe(200);
    expect((await call(ctx, u.token, 'GET', '/v1/push/key')).status).toBe(429);
  });
});

describe('PUT /v1/me/push', () => {
  it('needs a login and validates the body without echoing it back', async () => {
    const u = await makeUser(ctx, 'user');
    const phone = await makePhone();
    expect((await putPush(null, phone.body)).status).toBe(401);
    const bad: [string, unknown][] = [
      ['an http endpoint', { ...phone.body, endpoint: 'http://push.example.net/abc' }],
      ['a loopback endpoint', { ...phone.body, endpoint: 'https://127.0.0.1/abc' }],
      ['a metadata endpoint', { ...phone.body, endpoint: 'https://169.254.169.254/latest/meta-data' }],
      ['a name inside the network', { ...phone.body, endpoint: 'https://intranet/abc' }],
      ['a localhost endpoint', { ...phone.body, endpoint: 'https://localhost/abc' }],
      ['no endpoint', { keys: phone.keys, lang: 'en' }],
      ['an unknown language', { ...phone.body, lang: 'fr' }],
      ['an extra key', { ...phone.body, secret: 'SECRET-VALUE-XYZ' }],
      ['a key off the curve', { ...phone.body, keys: { ...phone.keys, p256dh: Buffer.alloc(65, 4).toString('base64url') } }],
      ['a short key', { ...phone.body, keys: { ...phone.keys, p256dh: 'AAAA' } }],
      ['an array', [phone.body]],
    ];
    for (const [label, body] of bad) {
      const res = await putPush(u, body);
      expect(res.status, label).toBe(422);
      const text = await res.text();
      expect(text, label).not.toContain('SECRET-VALUE-XYZ');
      expect(text, label).not.toContain(phone.endpoint);
    }
    expect((await putPush(u, 'nope')).status).toBe(422);
    const notJson = await ctx.app.request('/v1/me/push', { method: 'PUT', headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', Authorization: `Bearer ${u.token}`, 'Content-Type': 'application/json' }, body: '{oops' });
    expect(notJson.status).toBe(422);
    expect(await subRows()).toHaveLength(0);
  });

  it('stores the device (no-store answer), and a second call for the same endpoint refreshes it instead of adding a row', async () => {
    const u = await makeUser(ctx, 'user');
    const phone = await makePhone('en');
    const res = await putPush(u, phone.body);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(pushOkResponseSchema.parse(await json(res))).toEqual({ ok: true });
    const [first] = await subRows(u);
    expect(first).toMatchObject({ endpoint: phone.endpoint, lang: 'en', failed_at: null, created_at: ctx.now(), seen_at: ctx.now() });
    ctx.advance(60_000);
    await ctx.db.run(sql`update push_subscriptions set failed_at = ${ctx.now() - 5} where id = ${first!.id}`);
    expect((await putPush(u, { ...phone.body, lang: 'ar' })).status).toBe(200);
    const after = await subRows(u);
    expect(after).toHaveLength(1);
    expect(after[0]).toMatchObject({ id: first!.id, lang: 'ar', created_at: first!.created_at, seen_at: ctx.now(), failed_at: null });
  });

  it('an endpoint that belonged to another account moves to the new one (a shared phone does not keep notifying the previous dentist)', async () => {
    const a = await makeUser(ctx, 'user');
    const b = await makeUser(ctx, 'user');
    const phone = await makePhone();
    await putPush(a, phone.body);
    await putPush(a, (await makePhone()).body);
    ctx.advance(1000);
    expect((await putPush(b, phone.body)).status).toBe(200);
    expect(await subRows(a)).toHaveLength(1);
    const mine = await subRows(b);
    expect(mine).toHaveLength(1);
    expect(mine[0]!.endpoint).toBe(phone.endpoint);
    expect(await subRows()).toHaveLength(2);
    // and the old owner's delete does not touch the new owner's row
    expect((await delPush(a, { endpoint: phone.endpoint })).status).toBe(200);
    expect(await subRows(b)).toHaveLength(1);
  });

  it(`keeps at most ${PUSH_MAX_DEVICES} devices per dentist: the one seen longest ago goes, the one being registered never does`, async () => {
    const u = await makeUser(ctx, 'user');
    const other = await makeUser(ctx, 'user');
    await putPush(other, (await makePhone()).body);
    const phones: Phone[] = [];
    for (let i = 0; i < PUSH_MAX_DEVICES + 2; i++) {
      const phone = await makePhone();
      phones.push(phone);
      ctx.advance(1000);
      await putPush(u, phone.body);
    }
    const kept = (await subRows(u)).map((r) => r.endpoint);
    expect(kept).toHaveLength(PUSH_MAX_DEVICES);
    expect(kept).not.toContain(phones[0]!.endpoint);
    expect(kept).not.toContain(phones[1]!.endpoint);
    expect(kept).toContain(phones[PUSH_MAX_DEVICES + 1]!.endpoint);
    // checking in again with the oldest kept device makes it the newest: the next new one pushes out the second oldest
    ctx.advance(1000);
    await putPush(u, phones[2]!.body);
    ctx.advance(1000);
    await putPush(u, (await makePhone()).body);
    const after = (await subRows(u)).map((r) => r.endpoint);
    expect(after).toHaveLength(PUSH_MAX_DEVICES);
    expect(after).toContain(phones[2]!.endpoint);
    expect(after).not.toContain(phones[3]!.endpoint);
    expect(await subRows(other)).toHaveLength(1);
  });

  it('clears the rows that have been failing for two weeks', async () => {
    const u = await makeUser(ctx, 'user');
    const dead = await subscribe(u);
    const recent = await subscribe(u);
    await ctx.db.run(sql`update push_subscriptions set failed_at = ${ctx.now() - 15 * 86_400_000} where endpoint = ${dead.endpoint}`);
    await ctx.db.run(sql`update push_subscriptions set failed_at = ${ctx.now() - 86_400_000} where endpoint = ${recent.endpoint}`);
    await putPush(u, (await makePhone()).body);
    expect((await subRows(u)).map((r) => r.endpoint)).not.toContain(dead.endpoint);
    expect((await subRows(u)).map((r) => r.endpoint)).toContain(recent.endpoint);
  });

  it('is rate limited per dentist', async () => {
    const u = await makeUser(ctx, 'user');
    const phone = await makePhone();
    for (let i = 0; i < 20; i++) expect((await putPush(u, phone.body)).status).toBe(200);
    expect((await putPush(u, phone.body)).status).toBe(429);
    expect((await putPush(await makeUser(ctx, 'user'), phone.body)).status).toBe(200);
  });

  it('a suspended account stores nothing', async () => {
    const u = await makeUser(ctx, 'user', { status: 'suspended' });
    expect((await putPush(u, (await makePhone()).body)).status).toBe(200);
    expect(await subRows()).toHaveLength(0);
  });
});

describe('DELETE /v1/me/push', () => {
  it('forgets that device only, answers ok whether or not it was there, and never touches another dentist', async () => {
    const a = await makeUser(ctx, 'user');
    const b = await makeUser(ctx, 'user');
    const keep = await subscribe(a);
    const gone = await subscribe(a);
    const theirs = await subscribe(b);
    const res = await delPush(a, { endpoint: gone.endpoint });
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(pushOkResponseSchema.parse(await json(res))).toEqual({ ok: true });
    expect((await subRows(a)).map((r) => r.endpoint)).toEqual([keep.endpoint]);
    expect((await delPush(a, { endpoint: gone.endpoint })).status).toBe(200);
    expect((await delPush(a, { endpoint: theirs.endpoint })).status).toBe(200);
    expect((await delPush(a, { endpoint: 'https://never.example.net/x' })).status).toBe(200);
    expect((await subRows(b)).map((r) => r.endpoint)).toEqual([theirs.endpoint]);
    expect((await delPush(null, { endpoint: keep.endpoint })).status).toBe(401);
    expect((await delPush(a, {})).status).toBe(422);
    expect((await delPush(a, { endpoint: keep.endpoint, extra: 1 })).status).toBe(422);
  });

  it('deleting the account takes its devices', async () => {
    const a = await makeUser(ctx, 'user');
    await subscribe(a);
    await ctx.db.run(sql`delete from users where id = ${a.id}`);
    expect(await subRows()).toHaveLength(0);
  });
});

// ---------------------------------------------------------------- sending

interface Team {
  c: SharedCase;
  lead: TestUser;
  a: TestUser;
  b: TestUser;
  viewer: TestUser;
  phones: { lead: Phone[]; a: Phone; b: Phone; viewer: Phone };
}

/** A lead (two phones), two contributors and a viewer, each with a phone. Joining wrote its own notices and pushes; they are cleared. */
async function team(): Promise<Team> {
  const c = await startCase(ctx);
  const a = await addMember(ctx, c, 'contributor');
  const b = await addMember(ctx, c, 'contributor');
  const viewer = await addMember(ctx, c, 'viewer');
  const phones = { lead: [await subscribe(c.lead, 'en'), await subscribe(c.lead, 'ar')], a: await subscribe(a, 'en'), b: await subscribe(b, 'ar'), viewer: await subscribe(viewer, 'en') };
  await ctx.db.run(sql`delete from notifications`);
  await settle();
  service.clear();
  tick();
  return { c, lead: c.lead, a, b, viewer, phones };
}

/** Every push the fake service received, decrypted with the phone it was addressed to. */
async function received(all: Phone[]): Promise<{ phone: Phone; payload: Record<string, unknown> }[]> {
  const out: { phone: Phone; payload: Record<string, unknown> }[] = [];
  for (const req of service.sent) {
    const phone = all.find((p) => p.endpoint === req.url);
    if (!phone) throw new Error(`a push went to an unknown address: ${req.url}`);
    out.push({ phone, payload: await phone.decrypt(req.body) });
  }
  return out;
}
const everyPhone = (t: Team) => [...t.phones.lead, t.phones.a, t.phones.b, t.phones.viewer];
const nameOf = async (u: TestUser) => (await rows<{ name: string }>(ctx, sql`select name from users where id = ${u.id}`))[0]!.name;
const noticeCount = async (u: TestUser, type: string) => (await rows<{ n: number }>(ctx, sql`select count(*) as n from notifications where user_id = ${u.id} and type = ${type}`))[0]!.n;
const comment = (u: TestUser, id: string, extra: Record<string, unknown> = {}) => call(ctx, u.token, 'POST', `/v1/team-cases/${id}/entries`, { id: entryId(), kind: 'comment', data: ct(), ...extra });

describe('a comment reaches every other phone of the case, every time', () => {
  it('pushes to the lead (both phones), the other contributor and the viewer, never to the author; the payload is exactly the contract', async () => {
    const t = await team();
    const res = await comment(t.a, t.c.id);
    expect(res.status).toBe(201);
    await settle();
    const got = await received(everyPhone(t));
    expect(got).toHaveLength(4);
    expect(got.map((g) => g.phone.endpoint).sort()).toEqual([...t.phones.lead, t.phones.b, t.phones.viewer].map((p) => p.endpoint).sort());
    const from = await nameOf(t.a);
    for (const { phone, payload } of got) {
      const lang = phone.body.lang;
      expect(payload).toEqual({ type: 'shared_activity', teamCaseId: t.c.id, fromName: from, kind: 'comment', lang });
      expect(pushPayloadSchema.safeParse(payload).success).toBe(true);
    }
  });

  it('the hourly bell dedupe does not hold the phone back: the second and third comment push again while only ONE notice row exists', async () => {
    const t = await team();
    await comment(t.a, t.c.id);
    await settle();
    expect(service.sent).toHaveLength(4);
    expect(await noticeCount(t.lead, 'shared_activity')).toBe(1);
    service.clear();
    for (let i = 0; i < 2; i++) {
      tick();
      await comment(t.a, t.c.id);
      await settle();
    }
    expect(service.sent).toHaveLength(8);
    expect(await noticeCount(t.lead, 'shared_activity')).toBe(1);
    expect(await noticeCount(t.b, 'shared_activity')).toBe(1);
    // the lead's reply goes to everybody else, the author's own phone stays quiet
    service.clear();
    tick();
    await comment(t.lead, t.c.id);
    await settle();
    expect((await received(everyPhone(t))).map((g) => g.phone.endpoint).sort()).toEqual([t.phones.a, t.phones.b, t.phones.viewer].map((p) => p.endpoint).sort());
  });

  it('a mentioned colleague gets ONE push, the mention (with the stage id); the others get the comment push', async () => {
    const t = await team();
    const res = await comment(t.a, t.c.id, { mentions: [t.b.id, t.lead.id], stageId: 'p:1' });
    expect(res.status).toBe(201);
    await settle();
    const got = await received(everyPhone(t));
    const from = await nameOf(t.a);
    const byPhone = (p: Phone) => got.filter((g) => g.phone.endpoint === p.endpoint).map((g) => g.payload);
    expect(byPhone(t.phones.b)).toEqual([{ type: 'shared_mention', teamCaseId: t.c.id, fromName: from, stageId: 'p:1', lang: 'ar' }]);
    for (const p of t.phones.lead) expect(byPhone(p)).toEqual([{ type: 'shared_mention', teamCaseId: t.c.id, fromName: from, stageId: 'p:1', lang: p.body.lang }]);
    expect(byPhone(t.phones.viewer)).toEqual([{ type: 'shared_activity', teamCaseId: t.c.id, fromName: from, kind: 'comment', lang: 'en' }]);
    expect(byPhone(t.phones.a)).toEqual([]);
    expect(got).toHaveLength(4);
    // a mention of the same person in the next comment pushes again, still once
    service.clear();
    tick();
    await comment(t.a, t.c.id, { mentions: [t.b.id] });
    await settle();
    const again = await received(everyPhone(t));
    expect(again.filter((g) => g.phone.endpoint === t.phones.b.endpoint).map((g) => g.payload.type)).toEqual(['shared_mention']);
    expect(again.filter((g) => g.phone.endpoint === t.phones.viewer.endpoint).map((g) => g.payload.type)).toEqual(['shared_activity']);
  });

  it('a mention of a stranger or of the author pushes nobody extra', async () => {
    const t = await team();
    const stranger = await makeUser(ctx, 'user');
    const phone = await subscribe(stranger);
    await comment(t.a, t.c.id, { mentions: [stranger.id, t.a.id], stageId: 'p:2' });
    await settle();
    const got = await received([...everyPhone(t), phone]);
    expect(got.map((g) => g.payload.type)).toEqual(Array(4).fill('shared_activity'));
    expect(got.some((g) => g.phone.endpoint === phone.endpoint)).toBe(false);
  });

  it('a retry of the same entry pushes nothing the second time, and a refused comment (a viewer, a stranger, a cap) pushes nothing', async () => {
    const t = await team();
    const eid = entryId();
    const post = (u: TestUser) => call(ctx, u.token, 'POST', `/v1/team-cases/${t.c.id}/entries`, { id: eid, kind: 'comment', data: ct() });
    expect((await post(t.a)).status).toBe(201);
    await settle();
    expect(service.sent).toHaveLength(4);
    service.clear();
    tick();
    expect((await post(t.a)).status).toBe(200);
    expect((await comment(t.viewer, t.c.id)).status).toBe(403);
    expect((await comment(await makeUser(ctx, 'user'), t.c.id)).status).toBe(404);
    await settle();
    expect(service.sent).toHaveLength(0);
  });

  it('a removed member, a suspended dentist and a phone that has been failing for two weeks are not pushed to', async () => {
    const t = await team();
    await call(ctx, t.lead.token, 'DELETE', `/v1/team-cases/${t.c.id}/members/${t.viewer.id}`);
    await settle();
    service.clear();
    tick();
    await ctx.db.run(sql`update users set status = 'suspended' where id = ${t.b.id}`);
    await ctx.db.run(sql`update push_subscriptions set failed_at = ${ctx.now() - 15 * 86_400_000} where endpoint = ${t.phones.lead[1]!.endpoint}`);
    await comment(t.a, t.c.id);
    await settle();
    expect((await received(everyPhone(t))).map((g) => g.phone.endpoint)).toEqual([t.phones.lead[0]!.endpoint]);
  });
});

describe('the other team events', () => {
  it('a step, photo, proposal or decision pushes only when a bell notice was written (the hourly dedupe holds it back), never to the author', async () => {
    const t = await team();
    expect((await appendEntry(ctx, t.a, t.c.id, 'step')).status).toBe(201);
    await settle();
    const first = await received(everyPhone(t));
    expect(first).toHaveLength(4);
    for (const g of first) expect(g.payload).toMatchObject({ type: 'shared_activity', kind: 'step', teamCaseId: t.c.id });
    service.clear();
    tick();
    // same hour, the others' notices still unread: no new notice rows, so no pushes
    expect((await appendEntry(ctx, t.a, t.c.id, 'photo')).status).toBe(201);
    await settle();
    expect(service.sent.map((s) => s.url)).toEqual([]);
    tick();
    // the lead's decision: the author of the first step has no unread notice yet, so only that dentist's phone buzzes
    expect((await appendEntry(ctx, t.lead, t.c.id, 'decision')).status).toBe(201);
    await settle();
    expect(service.sent.map((s) => s.url)).toEqual([t.phones.a.endpoint]);
    service.clear();
    // an hour later it is a new notice again
    ctx.advance(61 * 60_000);
    expect((await appendEntry(ctx, t.lead, t.c.id, 'decision')).status).toBe(201);
    await settle();
    const later = await received(everyPhone(t));
    expect(later.map((g) => g.payload.kind)).toEqual(Array(later.length).fill('decision'));
    expect(later.some((g) => t.phones.lead.some((p) => p.endpoint === g.phone.endpoint))).toBe(false);
  });

  it('a tooth-chart entry of a colleague pushes the word `chart` (never what the edit says) to everybody else, once per hour like the notice', async () => {
    const t = await team();
    expect((await appendEntry(ctx, t.a, t.c.id, 'chart')).status).toBe(201);
    await settle();
    const got = await received(everyPhone(t));
    expect(got).toHaveLength(4);
    for (const g of got) {
      expect(g.payload).toMatchObject({ type: 'shared_activity', kind: 'chart', teamCaseId: t.c.id });
      expect(Object.keys(g.payload).sort()).toEqual(['fromName', 'kind', 'lang', 'teamCaseId', 'type']);
    }
    expect(got.some((g) => g.phone.endpoint === t.phones.a.endpoint)).toBe(false);
    service.clear();
    tick();
    expect((await appendEntry(ctx, t.a, t.c.id, 'chart')).status).toBe(201);
    await settle();
    expect(service.sent).toHaveLength(0);
  });

  it('"it is your turn": a push for each colleague named, deduped like the notice', async () => {
    const t = await team();
    const res = await call(ctx, t.a.token, 'POST', `/v1/team-cases/${t.c.id}/turn`, { userIds: [t.lead.id, t.b.id, t.a.id] });
    expect(await json(res)).toEqual({ notified: 2 });
    await settle();
    const from = await nameOf(t.a);
    const got = await received(everyPhone(t));
    expect(got.map((g) => g.phone.endpoint).sort()).toEqual([...t.phones.lead, t.phones.b].map((p) => p.endpoint).sort());
    for (const g of got) expect(g.payload).toEqual({ type: 'shared_turn', teamCaseId: t.c.id, fromName: from, lang: g.phone.body.lang });
    service.clear();
    tick();
    await call(ctx, t.a.token, 'POST', `/v1/team-cases/${t.c.id}/turn`, { userIds: [t.lead.id, t.b.id] });
    await settle();
    expect(service.sent).toHaveLength(0);
  });

  it('a suggestion pushes the lead; approving it with the colleague\'s account pushes the colleague an "added you"', async () => {
    const t = await team();
    const target = await makeUser(ctx, 'user');
    const targetPhone = await subscribe(target);
    const res = await call(ctx, t.a.token, 'POST', `/v1/team-cases/${t.c.id}/suggestions`, { userId: target.id });
    expect(res.status).toBe(201);
    expect(Object.keys(await json(res))).toEqual(['id']);
    await settle();
    const got = await received([...everyPhone(t), targetPhone]);
    expect(got.map((g) => g.phone.endpoint).sort()).toEqual(t.phones.lead.map((p) => p.endpoint).sort());
    for (const g of got) expect(g.payload).toMatchObject({ type: 'shared_suggested', fromName: await nameOf(t.a) });
    service.clear();
    tick();
    expect((await addByName(ctx, t.c, target)).status).toBe(201);
    await settle();
    const added = await received([...everyPhone(t), targetPhone]);
    expect(added).toHaveLength(3); // one invite to the colleague, one "joined" to each of the lead's phones
    const invited = added.find((g) => g.phone.endpoint === targetPhone.endpoint)!;
    expect(invited.payload).toEqual({ type: 'shared_invited', teamCaseId: t.c.id, fromName: await nameOf(t.lead), inviteId: expect.any(String), lang: 'en' });
    for (const g of added.filter((x) => x !== invited)) expect(g.payload).toEqual({ type: 'shared_joined', teamCaseId: t.c.id, fromName: await nameOf(target), lang: g.phone.body.lang });
  });

  it('an invite made for a named colleague pushes them; a plain link invite pushes nobody; accepting any invite pushes the lead "joined"', async () => {
    const t = await team();
    const target = await makeUser(ctx, 'user');
    const targetPhone = await subscribe(target, 'ar');
    const made = await call(ctx, t.lead.token, 'POST', `/v1/team-cases/${t.c.id}/invites`, { role: 'contributor', forUserId: target.id });
    expect(made.status).toBe(201);
    await settle();
    const first = await received([...everyPhone(t), targetPhone]);
    expect(first).toHaveLength(1);
    expect(first[0]!.phone.endpoint).toBe(targetPhone.endpoint);
    expect(first[0]!.payload).toEqual({ type: 'shared_invited', teamCaseId: t.c.id, fromName: await nameOf(t.lead), inviteId: expect.any(String), lang: 'ar' });
    service.clear();
    tick();
    const link = await call(ctx, t.lead.token, 'POST', `/v1/team-cases/${t.c.id}/invites`, { role: 'viewer' });
    expect(link.status).toBe(201);
    await settle();
    expect(service.sent).toHaveLength(0);
    tick();
    const inviteId = (await json(made)).invite.id as string;
    expect((await accept(ctx, target, inviteId)).status).toBe(200);
    await settle();
    const joined = await received([...everyPhone(t), targetPhone]);
    expect(joined.map((g) => g.phone.endpoint).sort()).toEqual(t.phones.lead.map((p) => p.endpoint).sort());
    for (const g of joined) expect(g.payload).toEqual({ type: 'shared_joined', teamCaseId: t.c.id, fromName: await nameOf(target), lang: g.phone.body.lang });
  });

  it('an invitation by e-mail to a dentist who has an account pushes their phone; to an address with no account pushes nobody', async () => {
    const t = await team();
    const known = await makeUser(ctx, 'user');
    const phone = await subscribe(known);
    const send = (email: string) => call(ctx, t.lead.token, 'POST', `/v1/team-cases/${t.c.id}/email-invites`, { email, role: 'viewer' });
    expect((await send('nobody@example.com')).status).toBe(200);
    await settle();
    expect(service.sent).toHaveLength(0);
    tick();
    expect((await send(known.email)).status).toBe(200);
    await settle();
    const got = await received([phone]);
    expect(got.map((g) => g.payload)).toEqual([{ type: 'shared_invited', teamCaseId: t.c.id, fromName: await nameOf(t.lead), lang: 'en' }]);
  });

  it('claiming an invitation when the dentist next lists their cases pushes their phones', async () => {
    const t = await team();
    const late = await makeUser(ctx, 'user', { emailVerifiedAt: null });
    const phone = await subscribe(late);
    await call(ctx, t.lead.token, 'POST', `/v1/team-cases/${t.c.id}/email-invites`, { email: late.email, role: 'viewer' });
    await settle();
    service.clear();
    await ctx.db.run(sql`update users set email_verified_at = ${ctx.now()} where id = ${late.id}`);
    tick();
    const list = await json(await call(ctx, late.token, 'GET', '/v1/team-cases'));
    expect(Object.keys(list).sort()).toEqual(['joined', 'led']);
    expect(list.joined).toHaveLength(1);
    await settle();
    const got = await received([phone]);
    expect(got.map((g) => g.payload)).toEqual([{ type: 'shared_invited', teamCaseId: t.c.id, fromName: await nameOf(t.lead), lang: 'en' }]);
    // the next list claims nothing and pushes nothing
    service.clear();
    tick();
    await call(ctx, late.token, 'GET', '/v1/team-cases');
    await settle();
    expect(service.sent).toHaveLength(0);
  });

  it('removing a member pushes THEM "removed"; leaving yourself pushes nobody; stopping the case pushes every member but not the lead', async () => {
    const t = await team();
    expect((await call(ctx, t.lead.token, 'DELETE', `/v1/team-cases/${t.c.id}/members/${t.viewer.id}`)).status).toBe(200);
    await settle();
    let got = await received(everyPhone(t));
    expect(got.map((g) => g.phone.endpoint)).toEqual([t.phones.viewer.endpoint]);
    expect(got[0]!.payload).toEqual({ type: 'shared_removed', teamCaseId: t.c.id, fromName: await nameOf(t.lead), lang: 'en' });
    service.clear();
    tick();
    expect((await call(ctx, t.a.token, 'DELETE', `/v1/team-cases/${t.c.id}/members/me`)).status).toBe(200);
    await settle();
    expect(service.sent).toHaveLength(0);
    tick();
    expect((await call(ctx, t.lead.token, 'DELETE', `/v1/team-cases/${t.c.id}`)).status).toBe(200);
    await settle();
    got = await received(everyPhone(t));
    expect(got.map((g) => g.phone.endpoint)).toEqual([t.phones.b.endpoint]);
    expect(got[0]!.payload).toEqual({ type: 'shared_removed', teamCaseId: t.c.id, fromName: await nameOf(t.lead), lang: 'ar' });
  });

  it('every notice type that buzzes the phone is covered above, and a team with no phone registered makes no request at all', async () => {
    // the seven team types are covered in this file, the ten account types (support reply, payments, plan, rewards, stage naming, staff role) in pushAccount.test.ts
    expect([...PUSH_TEAM_TYPES].sort()).toEqual(['shared_activity', 'shared_invited', 'shared_joined', 'shared_mention', 'shared_removed', 'shared_suggested', 'shared_turn']);
    expect([...PUSH_ACCOUNT_TYPES].sort()).toEqual(['level_reached', 'payment_approved', 'payment_rejected', 'referral_reward', 'share_ask', 'share_signup', 'share_updated', 'stage_specialist', 'subscription_expiring', 'support_reply', 'team_promoted']);
    expect([...PUSH_NOTICE_TYPES].sort()).toEqual([...PUSH_TEAM_TYPES, ...PUSH_ACCOUNT_TYPES].sort());
    const c = await startCase(ctx);
    const a = await addMember(ctx, c);
    await comment(a, c.id, { mentions: [c.lead.id] });
    await call(ctx, a.token, 'POST', `/v1/team-cases/${c.id}/turn`, { userIds: [c.lead.id] });
    await settle();
    expect(tasks).toHaveLength(0);
    expect(service.sent).toHaveLength(0);
  });
});

describe('what a push may carry', () => {
  it('only the contract\'s fields: no comment text, ciphertext, key, stage name or e-mail ever appears in a decrypted push', async () => {
    const t = await team();
    const secretData = ct(200);
    await call(ctx, t.a.token, 'POST', `/v1/team-cases/${t.c.id}/entries`, { id: entryId(), kind: 'comment', data: secretData, mentions: [t.b.id], stageId: 'p:3' });
    tick();
    await appendEntry(ctx, t.a, t.c.id, 'step', secretData);
    tick();
    await call(ctx, t.a.token, 'POST', `/v1/team-cases/${t.c.id}/turn`, { userIds: [t.b.id] });
    tick();
    await call(ctx, t.lead.token, 'DELETE', `/v1/team-cases/${t.c.id}/members/${t.viewer.id}`);
    await settle();
    const got = await received(everyPhone(t));
    expect(got.length).toBeGreaterThan(5);
    const allowed = new Set(['type', 'teamCaseId', 'fromName', 'kind', 'stageId', 'lang']);
    const emails = (await rows<{ email: string }>(ctx, sql`select email from users`)).map((r) => r.email);
    for (const { payload } of got) {
      expect(pushPayloadSchema.safeParse(payload).success).toBe(true);
      expect(Object.keys(payload).every((k) => allowed.has(k))).toBe(true);
      const text = JSON.stringify(payload);
      expect(text).not.toContain(secretData.slice(0, 20));
      for (const email of emails) expect(text).not.toContain(email);
      for (const value of Object.values(payload)) {
        expect(typeof value).toBe('string');
        // nothing key-like: the longest value is the 16-character case id
        expect((value as string).length).toBeLessThanOrEqual(24);
      }
    }
    // and what the push SERVICE sees is opaque bytes plus the headers: no case id in clear (the Topic is a hash)
    for (const req of service.sent) {
      expect(Buffer.from(req.body).includes(Buffer.from(t.c.id))).toBe(false);
      expect(Object.values(req.headers).join(' ')).not.toContain(t.c.id);
      expect(req.headers.topic).toMatch(/^[A-Za-z0-9_-]{24}$/);
    }
    // every payload in this test was a valid one for its own type
    const types = new Set(got.map((g) => (g.payload as PushPayload).type));
    expect([...types].sort()).toEqual(['shared_activity', 'shared_mention', 'shared_removed', 'shared_turn']);
  });

  it('pushes about one case share a Topic (they replace each other on a phone that is off); another case has another', async () => {
    const t = await team();
    const other = await startCase(ctx, undefined);
    const otherMember = await addMember(ctx, other);
    const otherPhone = await subscribe(otherMember);
    service.clear();
    tick();
    await comment(t.a, t.c.id);
    tick();
    await comment(t.a, t.c.id);
    await comment(other.lead, other.id);
    await settle();
    const topics = (url: string) => new Set(service.sent.filter((s) => s.url === url).map((s) => s.headers.topic));
    expect(topics(t.phones.viewer.endpoint).size).toBe(1);
    expect(service.sent.filter((s) => s.url === t.phones.viewer.endpoint)).toHaveLength(2);
    expect([...topics(otherPhone.endpoint)][0]).not.toBe([...topics(t.phones.viewer.endpoint)][0]);
    for (const req of service.sent) {
      expect(req.headers.ttl).toBe('43200');
      expect(req.headers.urgency).toBe('high');
      expect(req.headers['content-encoding']).toBe('aes128gcm');
      expect(req.headers.authorization).toMatch(/^vapid t=[\w-]+\.[\w-]+\.[\w-]+, k=[\w-]{87}$/);
    }
  });
});

describe('when the push service misbehaves', () => {
  it('a 404 or 410 answer deletes that subscription (and only that one)', async () => {
    const t = await team();
    status.set(t.phones.viewer.endpoint, 410);
    status.set(t.phones.b.endpoint, 404);
    await comment(t.a, t.c.id);
    await settle();
    const left = (await subRows()).map((r) => r.endpoint);
    expect(left).not.toContain(t.phones.viewer.endpoint);
    expect(left).not.toContain(t.phones.b.endpoint);
    expect(left).toEqual(expect.arrayContaining([...t.phones.lead, t.phones.a].map((p) => p.endpoint)));
    expect(left).toHaveLength(3);
  });

  it('a failing service (errors, 5xx, a network error) never fails or changes the request; the row is marked once and cleared again on success', async () => {
    const t = await team();
    status.set(t.phones.viewer.endpoint, 503);
    status.set(t.phones.b.endpoint, new Error('connection reset'));
    const res = await comment(t.a, t.c.id);
    expect(res.status).toBe(201);
    expect(await json(res)).toMatchObject({ seq: expect.any(Number) });
    await settle();
    const marked = await subRows();
    expect(marked.filter((r) => r.failed_at !== null).map((r) => r.endpoint).sort()).toEqual([t.phones.viewer.endpoint, t.phones.b.endpoint].sort());
    const firstMark = marked.find((r) => r.endpoint === t.phones.viewer.endpoint)!.failed_at;
    tick();
    await comment(t.a, t.c.id);
    await settle();
    expect((await subRows()).find((r) => r.endpoint === t.phones.viewer.endpoint)!.failed_at).toBe(firstMark);
    status.clear();
    tick();
    await comment(t.a, t.c.id);
    await settle();
    expect((await subRows()).filter((r) => r.failed_at !== null)).toHaveLength(0);
  });

  it('the answer does not wait for the push service', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const slow = (async (url: unknown, init?: RequestInit) => {
      await gate;
      return service.fetch(url as string, init);
    }) as typeof fetch;
    const slowCtx = await createTestContext({ simpleCatalogue: true, fetch: slow, defer: (task) => tasks.push(task) });
    try {
      const c = await startCase(slowCtx);
      const a = await addMember(slowCtx, c);
      const lead = await makePhone();
      await call(slowCtx, c.lead.token, 'PUT', '/v1/me/push', lead.body);
      slowCtx.advance(5);
      const res = await call(slowCtx, a.token, 'POST', `/v1/team-cases/${c.id}/entries`, { id: entryId(), kind: 'comment', data: ct() });
      expect(res.status).toBe(201);
      expect(service.sent).toHaveLength(0);
      expect(tasks).toHaveLength(1);
      release();
      await settle();
      expect(service.sent).toHaveLength(1);
    } finally {
      release();
      await slowCtx.close();
    }
  });

  it('an address that is not public is never contacted even if one was stored (belt and braces)', async () => {
    const t = await team();
    await ctx.db.run(sql`update push_subscriptions set endpoint = 'https://169.254.169.254/latest/meta-data' where endpoint = ${t.phones.viewer.endpoint}`);
    await comment(t.a, t.c.id);
    await settle();
    expect(service.sent.map((s) => s.url)).not.toContain('https://169.254.169.254/latest/meta-data');
    expect(service.sent).toHaveLength(3);
  });

  it('without a defer hook the request still works and the send runs on in the background', async () => {
    const own = fakePushService();
    const plain = await createTestContext({ simpleCatalogue: true, fetch: own.fetch });
    try {
      const c = await startCase(plain);
      const a = await addMember(plain, c);
      const phone = await makePhone();
      await call(plain, c.lead.token, 'PUT', '/v1/me/push', phone.body);
      plain.advance(5);
      const res = await call(plain, a.token, 'POST', `/v1/team-cases/${c.id}/entries`, { id: entryId(), kind: 'comment', data: ct() });
      expect(res.status).toBe(201);
      await expect.poll(() => own.sent.length).toBe(1);
    } finally {
      await plain.close();
    }
  });
});
