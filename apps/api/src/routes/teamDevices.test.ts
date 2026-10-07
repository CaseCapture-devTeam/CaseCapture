import { constants, generateKeyPairSync, publicEncrypt, randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  TEAM_BOXES_PER_CALL_MAX,
  TEAM_DEVICES_MAX,
  TEAM_MEMBERS_MAX,
  addTeamMemberResponseSchema,
  openTeamCaseResponseSchema,
  putTeamBoxesResponseSchema,
  putTeamDeviceResponseSchema,
  teamCaseDtoSchema,
  teamDevicesResponseSchema,
  teamNoticeDataSchema,
} from '@casecapture/shared';
import { createTestContext, type TestContext } from '../test/helpers.js';
import { api, json, makeUser, type TestUser } from '../test/adminHelpers.js';
import { DAY, addMember, addByName, asDevice, boxOf, call, ct, deviceId, openCase, pubKey, putBoxes, putDevice, registerDevice, rows, startCase, type TestDevice } from '../test/teamHelpers.js';
import { purgeExpiredTeamCases } from '../services/teamCases.js';

/**
 * Device locks of team cases (an in-app invite with no link): the device registry, "add a colleague by name", the boxes, and what the list and open answers
 * carry for the asking device. The server never opens a box (it is ciphertext), so a box in most tests is just 342 random base64url characters.
 */

let ctx: TestContext;
beforeEach(async () => {
  ctx = await createTestContext({ simpleCatalogue: true });
});
afterEach(async () => {
  vi.restoreAllMocks();
  await ctx.close();
});

const errorCode = async (res: Response) => (await json(res)).error.code as string;
const count = async (table: string, where = '1 = 1') => (await rows<{ n: number }>(ctx, sql.raw(`select count(*) as n from ${table} where ${where}`)))[0]!.n;
const noticesOf = (userId: string) => rows<{ type: string; data: string; actor_id: string | null; read_at: number | null }>(ctx, sql`select type, data, actor_id, read_at from notifications where user_id = ${userId} order by created_at, rowid`);
const boxRows = (caseId?: string) => rows<{ team_case_id: string; user_id: string; device_id: string; box: string; by_user_id: string }>(ctx, caseId ? sql`select * from team_key_boxes where team_case_id = ${caseId}` : sql`select * from team_key_boxes`);
const boxFor = (userId: string, d: TestDevice) => ({ userId, deviceId: d.deviceId, box: boxOf() });
const list = (user: TestUser, device?: TestDevice | string) => call(ctx, user.token, 'GET', '/v1/team-cases', undefined, device ? asDevice(device) : {});
const open = (user: TestUser, id: string, device?: TestDevice | string) => call(ctx, user.token, 'GET', `/v1/team-cases/${id}`, undefined, device ? asDevice(device) : {});
const del = (user: TestUser, path: string) => call(ctx, user.token, 'DELETE', path);
const suspend = (user: TestUser) => ctx.db.run(sql`update users set status = 'suspended' where id = ${user.id}`);

// ---------------------------------------------------------------- PUT /v1/me/team-device

describe('PUT /v1/me/team-device', () => {
  it('registers a device, answers { deviceId }, and a repeat keeps created_at and moves seen_at', async () => {
    const u = await makeUser(ctx, 'user');
    const d = { deviceId: deviceId(), publicKey: pubKey() };
    const res = await putDevice(ctx, u, d);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    const body = await json(res);
    expect(putTeamDeviceResponseSchema.safeParse(body).success).toBe(true);
    expect(body).toEqual({ deviceId: d.deviceId });
    const first = (await rows<{ created_at: number; seen_at: number; public_key: string }>(ctx, sql`select * from team_devices where user_id = ${u.id}`))[0]!;
    expect(first).toMatchObject({ public_key: d.publicKey, created_at: ctx.now(), seen_at: ctx.now() });
    ctx.advance(5000);
    expect((await putDevice(ctx, u, d)).status).toBe(200);
    const again = await rows<{ created_at: number; seen_at: number }>(ctx, sql`select * from team_devices where user_id = ${u.id}`);
    expect(again).toHaveLength(1);
    expect(again[0]).toMatchObject({ created_at: first.created_at, seen_at: ctx.now() });
  });

  it('422 for a bad device id, a key of the wrong length or alphabet, an unknown key, an empty body or not JSON; nothing is stored', async () => {
    const u = await makeUser(ctx, 'user');
    const bad = async (body: unknown) => (await call(ctx, u.token, 'PUT', '/v1/me/team-device', body)).status;
    expect(await bad({ deviceId: 'short', publicKey: pubKey() })).toBe(422);
    expect(await bad({ deviceId: `${deviceId()}x`, publicKey: pubKey() })).toBe(422);
    expect(await bad({ deviceId: 'abcdef+hijkl', publicKey: pubKey() })).toBe(422);
    expect(await bad({ deviceId: deviceId(), publicKey: 'A'.repeat(379) })).toBe(422);
    expect(await bad({ deviceId: deviceId(), publicKey: 'A'.repeat(421) })).toBe(422);
    expect(await bad({ deviceId: deviceId(), publicKey: `${'A'.repeat(391)}+` })).toBe(422);
    expect(await bad({ deviceId: deviceId(), publicKey: pubKey(), extra: 1 })).toBe(422);
    expect(await bad({ deviceId: deviceId() })).toBe(422);
    expect(await bad({})).toBe(422);
    expect((await call(ctx, u.token, 'PUT', '/v1/me/team-device', undefined)).status).toBe(422);
    expect(await count('team_devices')).toBe(0);
    // the edges are fine
    expect(await bad({ deviceId: deviceId(), publicKey: 'A'.repeat(380) })).toBe(200);
    expect(await bad({ deviceId: deviceId(), publicKey: 'A'.repeat(420) })).toBe(200);
  });

  it('401 without a login, 403 for a suspended account (nothing stored)', async () => {
    expect((await call(ctx, null, 'PUT', '/v1/me/team-device', { deviceId: deviceId(), publicKey: pubKey() })).status).toBe(401);
    const u = await makeUser(ctx, 'user');
    await suspend(u);
    expect((await putDevice(ctx, u)).status).toBe(403);
    expect(await count('team_devices')).toBe(0);
  });

  it('the same device id with a NEW key replaces the key and drops that device\'s boxes (and only that device\'s)', async () => {
    const c = await startCase(ctx);
    const m = await makeUser(ctx, 'user');
    const d1 = await registerDevice(ctx, m);
    const d2 = await registerDevice(ctx, m);
    expect((await addByName(ctx, c, m, { boxes: [boxFor(m.id, d1), boxFor(m.id, d2)] })).status).toBe(201);
    expect(await boxRows()).toHaveLength(2);
    // the same key again changes nothing
    expect((await putDevice(ctx, m, d1)).status).toBe(200);
    expect(await boxRows()).toHaveLength(2);
    const fresh = pubKey();
    expect((await putDevice(ctx, m, { deviceId: d1.deviceId, publicKey: fresh })).status).toBe(200);
    expect((await rows<{ public_key: string }>(ctx, sql`select public_key from team_devices where device_id = ${d1.deviceId}`))[0]!.public_key).toBe(fresh);
    expect((await boxRows()).map((b) => b.device_id)).toEqual([d2.deviceId]);
  });

  it('keeps at most 8 devices: the 9th replaces the one unused the longest, and that device\'s boxes vanish; a device seen again is spared', async () => {
    const c = await startCase(ctx);
    const m = await makeUser(ctx, 'user');
    const devices: TestDevice[] = [];
    for (let i = 0; i < TEAM_DEVICES_MAX; i++) {
      devices.push(await registerDevice(ctx, m));
      ctx.advance(1000);
    }
    expect((await addByName(ctx, c, m, { boxes: devices.slice(0, 2).map((d) => boxFor(m.id, d)) })).status).toBe(201);
    expect(await boxRows()).toHaveLength(2);
    // two days later device #1 is used again (the list call moves its seen_at), so the stalest is now #2
    ctx.advance(2 * DAY);
    expect((await list(m, devices[0]!)).status).toBe(200);
    const ninth = await registerDevice(ctx, m);
    const ids = (await rows<{ device_id: string }>(ctx, sql`select device_id from team_devices where user_id = ${m.id}`)).map((r) => r.device_id);
    expect(ids).toHaveLength(TEAM_DEVICES_MAX);
    expect(ids).toContain(ninth.deviceId);
    expect(ids).toContain(devices[0]!.deviceId);
    expect(ids).not.toContain(devices[1]!.deviceId);
    expect((await boxRows()).map((b) => b.device_id)).toEqual([devices[0]!.deviceId]);
    // another account's devices are never touched
    const other = await makeUser(ctx, 'user');
    await registerDevice(ctx, other);
    await registerDevice(ctx, m);
    expect(await count('team_devices', `user_id = '${other.id}'`)).toBe(1);
    expect(await count('team_devices', `user_id = '${m.id}'`)).toBe(TEAM_DEVICES_MAX);
  });

  it('a ninth device registered in the same millisecond still never evicts itself', async () => {
    const m = await makeUser(ctx, 'user');
    for (let i = 0; i < TEAM_DEVICES_MAX; i++) await registerDevice(ctx, m);
    const ninth = await registerDevice(ctx, m);
    const ids = (await rows<{ device_id: string }>(ctx, sql`select device_id from team_devices where user_id = ${m.id}`)).map((r) => r.device_id);
    expect(ids).toHaveLength(TEAM_DEVICES_MAX);
    expect(ids).toContain(ninth.deviceId);
  });
});

// ---------------------------------------------------------------- DELETE /v1/me/team-device/:deviceId

describe('DELETE /v1/me/team-device/:deviceId', () => {
  it('forgets my device and its boxes, 204 every time, and never touches somebody else\'s device with the same id', async () => {
    const c = await startCase(ctx);
    const m = await makeUser(ctx, 'user');
    const d1 = await registerDevice(ctx, m);
    const d2 = await registerDevice(ctx, m);
    const other = await makeUser(ctx, 'user');
    await registerDevice(ctx, other, { deviceId: d1.deviceId });
    expect((await addByName(ctx, c, m, { boxes: [boxFor(m.id, d1), boxFor(m.id, d2)] })).status).toBe(201);
    const res = await del(m, `/v1/me/team-device/${d1.deviceId}`);
    expect(res.status).toBe(204);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect((await boxRows()).map((b) => b.device_id)).toEqual([d2.deviceId]);
    expect(await count('team_devices', `user_id = '${m.id}'`)).toBe(1);
    expect(await count('team_devices', `user_id = '${other.id}'`)).toBe(1);
    expect((await del(m, `/v1/me/team-device/${d1.deviceId}`)).status).toBe(204);
    expect((await del(m, `/v1/me/team-device/${deviceId()}`)).status).toBe(204);
  });

  it('422 for something that is not a device id, 401 without a login', async () => {
    const m = await makeUser(ctx, 'user');
    expect((await del(m, '/v1/me/team-device/short')).status).toBe(422);
    expect((await del(m, '/v1/me/team-device/abcdef+hijkl')).status).toBe(422);
    expect((await call(ctx, null, 'DELETE', `/v1/me/team-device/${deviceId()}`)).status).toBe(401);
  });
});

// ---------------------------------------------------------------- GET /v1/dentists/:id/team-devices

describe('GET /v1/dentists/:id/team-devices', () => {
  const devicesOf = (by: TestUser, id: string) => call(ctx, by.token, 'GET', `/v1/dentists/${id}/team-devices`);

  it('lists a colleague\'s public keys, newest seen first, and nothing else about them', async () => {
    const me = await makeUser(ctx, 'user');
    const colleague = await makeUser(ctx, 'user');
    const a = await registerDevice(ctx, colleague);
    ctx.advance(1000);
    const b = await registerDevice(ctx, colleague);
    const res = await devicesOf(me, colleague.id);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    const body = await json(res);
    expect(teamDevicesResponseSchema.safeParse(body).success).toBe(true);
    expect(body).toEqual({ devices: [b, a] });
    // a dentist with no device is an empty list, not an error
    expect(await json(await devicesOf(me, (await makeUser(ctx, 'user')).id))).toEqual({ devices: [] });
  });

  it('answers the same empty list for an unknown id, a bad id, staff, a suspended account and yourself', async () => {
    const me = await makeUser(ctx, 'user');
    await registerDevice(ctx, me);
    const staff = await makeUser(ctx, 'owner');
    await registerDevice(ctx, staff);
    const suspended = await makeUser(ctx, 'user');
    await registerDevice(ctx, suspended);
    await suspend(suspended);
    for (const id of [randomUUID(), 'not-a-uuid', staff.id, suspended.id, me.id]) {
      const res = await devicesOf(me, id);
      expect(res.status).toBe(200);
      expect(await json(res)).toEqual({ devices: [] });
    }
  });

  it('401 without a login; 60 reads a minute per account, then 429', async () => {
    const me = await makeUser(ctx, 'user');
    expect((await call(ctx, null, 'GET', `/v1/dentists/${randomUUID()}/team-devices`)).status).toBe(401);
    const id = randomUUID();
    for (let i = 0; i < 60; i++) expect((await devicesOf(me, id)).status).toBe(200);
    expect((await devicesOf(me, id)).status).toBe(429);
    ctx.advance(61_000);
    expect((await devicesOf(me, id)).status).toBe(200);
  });
});

// ---------------------------------------------------------------- POST /v1/team-cases/:id/members

describe('POST /v1/team-cases/:id/members', () => {
  it('adds a colleague at once: the roster, the invitee\'s list with the right box per device, one notice, the case clock', async () => {
    const c = await startCase(ctx);
    const m = await makeUser(ctx, 'user');
    const d1 = await registerDevice(ctx, m);
    const d2 = await registerDevice(ctx, m);
    ctx.advance(1000);
    const box1 = boxOf();
    const res = await addByName(ctx, c, m, { role: 'viewer', stageGrant: ct(40), boxes: [{ userId: m.id, deviceId: d1.deviceId, box: box1 }] });
    expect(res.status).toBe(201);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    const body = await json(res);
    expect(addTeamMemberResponseSchema.safeParse(body).success).toBe(true);
    expect(body.member).toMatchObject({ userId: m.id, role: 'viewer', removedAt: null, joinedAt: ctx.now(), keyReady: true });
    expect(body.member.stageGrant).toHaveLength(Math.ceil((40 * 4) / 3));
    expect(await rows(ctx, sql`select role, invite_id, removed_at from team_members where user_id = ${m.id}`)).toEqual([{ role: 'viewer', invite_id: null, removed_at: null }]);
    expect(await rows(ctx, sql`select active_at, changed_at from team_cases where id = ${c.id}`)).toEqual([{ active_at: ctx.now(), changed_at: ctx.now() }]);

    // the invitee sees the case right away; with the header of the boxed device it carries that box, with the other device (or none) it does not
    const withBox = await json(await list(m, d1));
    expect(teamCaseDtoSchema.safeParse(withBox.joined[0]).success).toBe(true);
    expect(withBox.joined).toHaveLength(1);
    expect(withBox.joined[0]).toMatchObject({ id: c.id, role: 'viewer', box: box1 });
    expect((await json(await list(m, d2))).joined[0]).not.toHaveProperty('box');
    expect((await json(await list(m))).joined[0]).not.toHaveProperty('box');
    expect((await json(await call(ctx, m.token, 'GET', '/v1/team-cases', undefined, { 'X-Team-Device': 'not a device' }))).joined[0]).not.toHaveProperty('box');
    expect(await json(await list(c.lead, d1))).toMatchObject({ led: [{ id: c.id }], joined: [] });
    expect((await json(await list(c.lead, d1))).led[0]).not.toHaveProperty('box');

    // one notice, exactly { teamCaseId, fromName }, from the lead
    const notices = await noticesOf(m.id);
    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatchObject({ type: 'shared_invited', actor_id: c.lead.id, read_at: null });
    expect(teamNoticeDataSchema.safeParse(JSON.parse(notices[0]!.data)).success).toBe(true);
    expect(JSON.parse(notices[0]!.data)).toEqual({ teamCaseId: c.id, fromName: expect.any(String) });
    expect(Object.keys(JSON.parse(notices[0]!.data)).sort()).toEqual(['fromName', 'teamCaseId']);
    expect(await noticesOf(c.lead.id)).toHaveLength(0);
  });

  it('with no boxes the colleague is added and keyReady is false; a box for a device they never registered is skipped silently', async () => {
    const c = await startCase(ctx);
    const none = await makeUser(ctx, 'user');
    const res = await addByName(ctx, c, none);
    expect(res.status).toBe(201);
    expect((await json(res)).member.keyReady).toBe(false);
    const m = await makeUser(ctx, 'user');
    const real = await registerDevice(ctx, m);
    const res2 = await addByName(ctx, c, m, { boxes: [{ userId: m.id, deviceId: deviceId(), box: boxOf() }, boxFor(m.id, real)] });
    expect(res2.status).toBe(201);
    expect((await json(res2)).member.keyReady).toBe(true);
    expect((await boxRows()).map((b) => [b.user_id, b.device_id, b.by_user_id])).toEqual([[m.id, real.deviceId, c.lead.id]]);
    // somebody else's device id in the colleague's box list is skipped too (the (user, device) pair must exist)
    const third = await makeUser(ctx, 'user');
    const strangers = await registerDevice(ctx, none);
    expect((await addByName(ctx, c, third, { boxes: [{ userId: third.id, deviceId: strangers.deviceId, box: boxOf() }] })).status).toBe(201);
    expect(await boxRows()).toHaveLength(1);
  });

  it('422 for a body that is not exactly the contract; nothing is written and nothing the client sent is echoed', async () => {
    const c = await startCase(ctx);
    const m = await makeUser(ctx, 'user');
    const d = await registerDevice(ctx, m);
    const other = await makeUser(ctx, 'user');
    const post = (body: unknown) => call(ctx, c.lead.token, 'POST', `/v1/team-cases/${c.id}/members`, body);
    const ok = { userId: m.id, role: 'viewer', boxes: [] };
    const cases: unknown[] = [
      { ...ok, userId: 'nope' },
      { ...ok, role: 'lead' },
      { userId: m.id, role: 'viewer' },
      { ...ok, extra: 1 },
      { ...ok, stageGrant: 'short' },
      { ...ok, boxes: [{ userId: other.id, deviceId: d.deviceId, box: boxOf() }] },
      { ...ok, boxes: [{ userId: m.id, deviceId: d.deviceId, box: boxOf().slice(1) }] },
      { ...ok, boxes: [{ userId: m.id, deviceId: d.deviceId, box: `${boxOf().slice(1)}+` }] },
      { ...ok, boxes: [{ userId: m.id, deviceId: 'short', box: boxOf() }] },
      { ...ok, boxes: Array.from({ length: TEAM_DEVICES_MAX + 1 }, () => ({ userId: m.id, deviceId: deviceId(), box: boxOf() })) },
    ];
    for (const body of cases) {
      const res = await post(body);
      expect(res.status, JSON.stringify(body).slice(0, 80)).toBe(422);
      expect(await errorCode(res)).toBe('validation_failed');
    }
    expect((await post(undefined)).status).toBe(422);
    expect(await count('team_members')).toBe(0);
    expect(await count('notifications', "type = 'shared_invited'")).toBe(0);
    // the boundary: exactly 8 boxes is fine
    expect((await post({ ...ok, boxes: Array.from({ length: TEAM_DEVICES_MAX }, () => ({ userId: m.id, deviceId: deviceId(), box: boxOf() })) })).status).toBe(201);
  });

  it('401 without a login; the same 404 for a member, a stranger, a bad id, a stopped case and an expired case', async () => {
    const c = await startCase(ctx);
    const target = await makeUser(ctx, 'user');
    const member = await addMember(ctx, c, 'contributor');
    const stranger = await makeUser(ctx, 'user');
    expect((await call(ctx, null, 'POST', `/v1/team-cases/${c.id}/members`, { userId: target.id, role: 'viewer', boxes: [] })).status).toBe(401);
    for (const by of [member, stranger]) {
      const res = await addByName(ctx, c, target, { by });
      expect(res.status).toBe(404);
      expect(await errorCode(res)).toBe('team_case_gone');
    }
    const bad = await call(ctx, c.lead.token, 'POST', '/v1/team-cases/short/members', { userId: target.id, role: 'viewer', boxes: [] });
    expect([bad.status, await errorCode(bad)]).toEqual([404, 'team_case_gone']);
    expect(await count('team_members', `user_id = '${target.id}'`)).toBe(0);
    // stopped
    expect((await del(c.lead, `/v1/team-cases/${c.id}`)).status).toBe(200);
    const stopped = await addByName(ctx, c, target);
    expect([stopped.status, await errorCode(stopped)]).toEqual([404, 'team_case_gone']);
    // expired
    const e = await startCase(ctx);
    ctx.advance(181 * DAY);
    const expired = await addByName(ctx, e, target);
    expect([expired.status, await errorCode(expired)]).toEqual([404, 'team_case_gone']);
    expect(await count('team_members', `user_id = '${target.id}'`)).toBe(0);
    expect(await noticesOf(target.id)).toHaveLength(0);
  });

  it('422 team_member_invalid for yourself, staff, a suspended account and an unknown id; 403 when the lead\'s own account is suspended', async () => {
    const c = await startCase(ctx);
    const staff = await makeUser(ctx, 'owner');
    const suspended = await makeUser(ctx, 'user');
    await suspend(suspended);
    for (const id of [c.lead.id, staff.id, suspended.id, randomUUID()]) {
      const res = await call(ctx, c.lead.token, 'POST', `/v1/team-cases/${c.id}/members`, { userId: id, role: 'viewer', boxes: [] });
      expect(res.status).toBe(422);
      expect(await errorCode(res)).toBe('team_member_invalid');
    }
    expect(await count('team_members')).toBe(0);
    expect(await count('notifications')).toBe(0);
    const target = await makeUser(ctx, 'user');
    await suspend(c.lead);
    expect((await addByName(ctx, c, target)).status).toBe(403);
    expect(await count('team_members')).toBe(0);
  });

  it('409 team_member_exists for somebody already in the case (nothing changes: role, boxes, notice); 409 team_full at 20 members', async () => {
    const c = await startCase(ctx);
    const m = await makeUser(ctx, 'user');
    const d = await registerDevice(ctx, m);
    const first = boxOf();
    expect((await addByName(ctx, c, m, { role: 'viewer', boxes: [{ userId: m.id, deviceId: d.deviceId, box: first }] })).status).toBe(201);
    const again = await addByName(ctx, c, m, { role: 'contributor', boxes: [boxFor(m.id, d)] });
    expect([again.status, await errorCode(again)]).toEqual([409, 'team_member_exists']);
    expect(await rows(ctx, sql`select role from team_members where user_id = ${m.id}`)).toEqual([{ role: 'viewer' }]);
    expect((await boxRows())[0]!.box).toBe(first);
    expect(await noticesOf(m.id)).toHaveLength(1);
    // somebody who joined with a link is a member as well
    const linked = await addMember(ctx, c);
    expect(await errorCode(await addByName(ctx, c, linked))).toBe('team_member_exists');

    const full = await startCase(ctx);
    for (let i = 0; i < TEAM_MEMBERS_MAX; i++) {
      const u = await makeUser(ctx, 'user');
      await ctx.db.run(sql`insert into team_members (team_case_id, user_id, role, joined_at) values (${full.id}, ${u.id}, 'viewer', ${ctx.now()})`);
    }
    const late = await makeUser(ctx, 'user');
    const res = await addByName(ctx, full, late);
    expect([res.status, await errorCode(res)]).toEqual([409, 'team_full']);
    expect(await count('team_members', `user_id = '${late.id}'`)).toBe(0);
    expect(await noticesOf(late.id)).toHaveLength(0);
    // somebody leaves: now it works
    const [first20] = await rows<{ user_id: string }>(ctx, sql`select user_id from team_members where team_case_id = ${full.id} limit 1`);
    await ctx.db.run(sql`update team_members set removed_at = ${ctx.now()} where user_id = ${first20!.user_id} and team_case_id = ${full.id}`);
    expect((await addByName(ctx, full, late)).status).toBe(201);
  });

  it('a removed member added again comes back with the new role and grant, a fresh join time, and is told once (an unread notice is replaced, a read one is not)', async () => {
    const c = await startCase(ctx);
    const m = await makeUser(ctx, 'user');
    const d = await registerDevice(ctx, m);
    expect((await addByName(ctx, c, m, { role: 'viewer', boxes: [boxFor(m.id, d)] })).status).toBe(201);
    ctx.advance(1000);
    expect((await del(c.lead, `/v1/team-cases/${c.id}/members/${m.id}`)).status).toBe(200);
    expect(await boxRows()).toHaveLength(0);
    expect((await json(await list(m, d))).joined).toHaveLength(0);
    ctx.advance(1000);
    const grant = ct(40);
    const second = boxOf();
    const res = await addByName(ctx, c, m, { role: 'contributor', stageGrant: grant, boxes: [{ userId: m.id, deviceId: d.deviceId, box: second }] });
    expect(res.status).toBe(201);
    expect((await json(res)).member).toMatchObject({ role: 'contributor', removedAt: null, joinedAt: ctx.now(), keyReady: true });
    expect(await rows(ctx, sql`select role, stage_grant, invite_id, removed_at, joined_at from team_members where user_id = ${m.id}`)).toEqual([
      { role: 'contributor', stage_grant: grant, invite_id: null, removed_at: null, joined_at: ctx.now() },
    ]);
    expect((await json(await list(m, d))).joined[0]).toMatchObject({ id: c.id, role: 'contributor', box: second });
    // one unread "invited" notice, not two (the removal notice is a different kind)
    expect((await noticesOf(m.id)).map((n) => n.type)).toEqual(['shared_removed', 'shared_invited']);
    // once the person has read it, the next add is told again
    await ctx.db.run(sql`update notifications set read_at = ${ctx.now()} where user_id = ${m.id}`);
    ctx.advance(1000);
    await del(c.lead, `/v1/team-cases/${c.id}/members/${m.id}`);
    expect((await addByName(ctx, c, m)).status).toBe(201);
    expect((await noticesOf(m.id)).filter((n) => n.type === 'shared_invited')).toHaveLength(2);
  });

  it('an invite bound to the person earlier leaves one unread shared_invited, not two, when the lead then adds them by name', async () => {
    const c = await startCase(ctx);
    const m = await makeUser(ctx, 'user');
    expect((await call(ctx, c.lead.token, 'POST', `/v1/team-cases/${c.id}/invites`, { role: 'viewer', forUserId: m.id })).status).toBe(201);
    expect(await noticesOf(m.id)).toHaveLength(1);
    expect((await addByName(ctx, c, m)).status).toBe(201);
    expect((await noticesOf(m.id)).filter((n) => n.type === 'shared_invited')).toHaveLength(1);
  });

  it('two adds of the same colleague at once: one member row, one notice, one 201 and one 409', async () => {
    const c = await startCase(ctx);
    const m = await makeUser(ctx, 'user');
    const d = await registerDevice(ctx, m);
    const results = await Promise.all([addByName(ctx, c, m, { boxes: [boxFor(m.id, d)] }), addByName(ctx, c, m, { boxes: [boxFor(m.id, d)] })]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await count('team_members', `user_id = '${m.id}'`)).toBe(1);
    expect(await count('notifications', "type = 'shared_invited'")).toBe(1);
    expect(await boxRows()).toHaveLength(1);
  });
});

// ---------------------------------------------------------------- PUT /v1/team-cases/:id/boxes

describe('PUT /v1/team-cases/:id/boxes', () => {
  /** A case with a lead (one device) and one member (two devices), the member added with no boxes. */
  async function setup() {
    const c = await startCase(ctx);
    const leadDev = await registerDevice(ctx, c.lead);
    const m = await makeUser(ctx, 'user');
    const m1 = await registerDevice(ctx, m);
    const m2 = await registerDevice(ctx, m);
    expect((await addByName(ctx, c, m)).status).toBe(201);
    return { c, leadDev, m, m1, m2 };
  }

  it('the lead stores boxes for a member\'s devices and for their own; the answer counts the rows; the colleague then finds their box', async () => {
    const { c, leadDev, m, m1, m2 } = await setup();
    const b1 = boxOf();
    ctx.advance(1000);
    const res = await putBoxes(ctx, c.lead, c.id, [{ userId: m.id, deviceId: m1.deviceId, box: b1 }, boxFor(m.id, m2), boxFor(c.lead.id, leadDev)]);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    const body = await json(res);
    expect(putTeamBoxesResponseSchema.safeParse(body).success).toBe(true);
    expect(body).toEqual({ stored: 3 });
    expect(await boxRows(c.id)).toHaveLength(3);
    expect((await boxRows()).every((b) => b.by_user_id === c.lead.id)).toBe(true);
    expect((await json(await list(m, m1))).joined[0].box).toBe(b1);
    expect((await json(await list(c.lead, leadDev))).led[0]).toHaveProperty('box');
    expect(await rows(ctx, sql`select changed_at from team_cases where id = ${c.id}`)).toEqual([{ changed_at: ctx.now() }]);
  });

  it('a member stores a box for their own second device; for another member\'s or the lead\'s device the WHOLE call is a 403 and nothing is written', async () => {
    const { c, leadDev, m, m1, m2 } = await setup();
    const peer = await makeUser(ctx, 'user');
    const peerDev = await registerDevice(ctx, peer);
    expect((await addByName(ctx, c, peer)).status).toBe(201);
    const own = boxOf();
    const ok = await putBoxes(ctx, m, c.id, [{ userId: m.id, deviceId: m2.deviceId, box: own }]);
    expect([ok.status, await json(ok)]).toEqual([200, { stored: 1 }]);
    expect(await boxRows()).toEqual([expect.objectContaining({ user_id: m.id, device_id: m2.deviceId, box: own, by_user_id: m.id })]);
    for (const foreign of [boxFor(peer.id, peerDev), boxFor(c.lead.id, leadDev)]) {
      const res = await putBoxes(ctx, m, c.id, [boxFor(m.id, m1), foreign]);
      expect(res.status).toBe(403);
      expect(await errorCode(res)).toBe('team_box_forbidden');
    }
    // the member's own good box in that refused call was not written either
    expect(await boxRows()).toHaveLength(1);
    // a viewer may store their own too
    const viewer = await makeUser(ctx, 'user');
    const vd = await registerDevice(ctx, viewer);
    expect((await addByName(ctx, c, viewer, { role: 'viewer' })).status).toBe(201);
    expect((await json(await putBoxes(ctx, viewer, c.id, [boxFor(viewer.id, vd)]))).stored).toBe(1);
  });

  it('skips (without an error) a box for a device that does not exist, for someone who is not in the case and for a removed member', async () => {
    const { c, m, m1, m2 } = await setup();
    const outsider = await makeUser(ctx, 'user');
    const outDev = await registerDevice(ctx, outsider);
    const unknown = { userId: m.id, deviceId: deviceId(), box: boxOf() };
    const res = await putBoxes(ctx, c.lead, c.id, [unknown, boxFor(outsider.id, outDev), boxFor(m.id, m1), { userId: outsider.id, deviceId: deviceId(), box: boxOf() }]);
    expect([res.status, await json(res)]).toEqual([200, { stored: 1 }]);
    expect((await boxRows()).map((b) => b.device_id)).toEqual([m1.deviceId]);
    // a removed member's device gets nothing, not even from the lead
    expect((await del(c.lead, `/v1/team-cases/${c.id}/members/${m.id}`)).status).toBe(200);
    expect(await boxRows()).toHaveLength(0);
    expect((await json(await putBoxes(ctx, c.lead, c.id, [boxFor(m.id, m2)]))).stored).toBe(0);
    expect(await boxRows()).toHaveLength(0);
    // and the removed member cannot store anything either: the usual 404
    expect((await putBoxes(ctx, m, c.id, [boxFor(m.id, m2)])).status).toBe(404);
  });

  it('replaces a box that is already there (the last one wins), one row per (case, person, device), also with the same device twice in one call', async () => {
    const { c, m, m1 } = await setup();
    const first = boxOf();
    const second = boxOf();
    await putBoxes(ctx, c.lead, c.id, [{ userId: m.id, deviceId: m1.deviceId, box: first }]);
    ctx.advance(1000);
    const res = await putBoxes(ctx, m, c.id, [{ userId: m.id, deviceId: m1.deviceId, box: second }]);
    expect((await json(res)).stored).toBe(1);
    expect(await boxRows()).toEqual([expect.objectContaining({ box: second, by_user_id: m.id, created_at: ctx.now() })]);
    const third = boxOf();
    await putBoxes(ctx, c.lead, c.id, [boxFor(m.id, m1), { userId: m.id, deviceId: m1.deviceId, box: third }]);
    expect(await boxRows()).toEqual([expect.objectContaining({ box: third })]);
  });

  it('422 for no box, more than 40, a box of the wrong length or alphabet, a bad user or device id, an unknown key; 401 without a login', async () => {
    const { c, m, m1 } = await setup();
    const put = (body: unknown) => call(ctx, c.lead.token, 'PUT', `/v1/team-cases/${c.id}/boxes`, body);
    const good = boxFor(m.id, m1);
    const many = (n: number) => Array.from({ length: n }, () => boxFor(m.id, m1));
    const cases: unknown[] = [
      {},
      { boxes: [] },
      { boxes: many(TEAM_BOXES_PER_CALL_MAX + 1) },
      { boxes: [{ ...good, box: good.box.slice(1) }] },
      { boxes: [{ ...good, box: `${good.box}A` }] },
      { boxes: [{ ...good, box: `${good.box.slice(1)}=` }] },
      { boxes: [{ ...good, userId: 'nope' }] },
      { boxes: [{ ...good, deviceId: 'short' }] },
      { boxes: [{ ...good, extra: 1 }] },
      { boxes: [good], extra: 1 },
    ];
    for (const body of cases) expect((await put(body)).status, JSON.stringify(body).slice(0, 80)).toBe(422);
    expect((await call(ctx, c.lead.token, 'PUT', `/v1/team-cases/${c.id}/boxes`, undefined)).status).toBe(422);
    expect(await boxRows()).toHaveLength(0);
    expect((await put({ boxes: many(TEAM_BOXES_PER_CALL_MAX) })).status).toBe(200);
    expect((await call(ctx, null, 'PUT', `/v1/team-cases/${c.id}/boxes`, { boxes: [good] })).status).toBe(401);
  });

  it('the same 404 for a stranger, a bad id, a stopped case and an expired case; a suspended caller is a 403', async () => {
    const { c, m, m1 } = await setup();
    const stranger = await makeUser(ctx, 'user');
    const res = await putBoxes(ctx, stranger, c.id, [boxFor(m.id, m1)]);
    expect([res.status, await errorCode(res)]).toEqual([404, 'team_case_gone']);
    expect((await putBoxes(ctx, c.lead, 'short', [boxFor(m.id, m1)])).status).toBe(404);
    await suspend(m);
    expect((await putBoxes(ctx, m, c.id, [boxFor(m.id, m1)])).status).toBe(403);
    expect(await boxRows()).toHaveLength(0);
    expect((await del(c.lead, `/v1/team-cases/${c.id}`)).status).toBe(200);
    expect((await putBoxes(ctx, c.lead, c.id, [boxFor(m.id, m1)])).status).toBe(404);
    const e = await startCase(ctx);
    const ed = await registerDevice(ctx, e.lead);
    ctx.advance(181 * DAY);
    expect((await putBoxes(ctx, e.lead, e.id, [boxFor(e.lead.id, ed)])).status).toBe(404);
    expect(await boxRows()).toHaveLength(0);
  });

  it('two PUTs of the same box at once leave one row', async () => {
    const { c, m, m1 } = await setup();
    const results = await Promise.all([putBoxes(ctx, c.lead, c.id, [boxFor(m.id, m1)]), putBoxes(ctx, c.lead, c.id, [boxFor(m.id, m1)]), putBoxes(ctx, m, c.id, [boxFor(m.id, m1)])]);
    expect(results.map((r) => r.status)).toEqual([200, 200, 200]);
    expect(await boxRows()).toHaveLength(1);
  });
});

// ---------------------------------------------------------------- open: needsBoxes, keyReady, box

describe('GET /v1/team-cases/:id with a device', () => {
  async function setup() {
    const c = await startCase(ctx);
    const l1 = await registerDevice(ctx, c.lead);
    ctx.advance(1000);
    const l2 = await registerDevice(ctx, c.lead);
    const m = await makeUser(ctx, 'user');
    ctx.advance(1000);
    const m1 = await registerDevice(ctx, m);
    ctx.advance(1000);
    const m2 = await registerDevice(ctx, m);
    const n = await makeUser(ctx, 'user'); // a member with no device yet
    expect((await addByName(ctx, c, m, { boxes: [boxFor(m.id, m1)] })).status).toBe(201);
    expect((await addByName(ctx, c, n)).status).toBe(201);
    return { c, l1, l2, m, m1, m2, n };
  }
  const needs = async (user: TestUser, id: string, device?: TestDevice | string) => {
    const res = await open(user, id, device);
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(openTeamCaseResponseSchema.safeParse(body).success).toBe(true);
    return body;
  };
  const ids = (list: { deviceId: string }[]) => list.map((d) => d.deviceId);

  it('the lead is told every device of every active member that has no box, plus their own other devices, never the asking device', async () => {
    const { c, l1, l2, m, m1, m2 } = await setup();
    const body = await needs(c.lead, c.id, l1);
    expect(body.needsBoxes).toEqual([
      { userId: c.lead.id, deviceId: l2.deviceId, publicKey: l2.publicKey },
      { userId: m.id, deviceId: m2.deviceId, publicKey: m2.publicKey },
    ]);
    expect(ids(body.needsBoxes)).not.toContain(l1.deviceId);
    expect(ids(body.needsBoxes)).not.toContain(m1.deviceId);
    // from the other lead device it is the first one that is missing
    expect(ids((await needs(c.lead, c.id, l2)).needsBoxes)).toEqual([l1.deviceId, m2.deviceId]);
    // it shrinks after the boxes are stored
    expect((await putBoxes(ctx, c.lead, c.id, [boxFor(m.id, m2), boxFor(c.lead.id, l2)])).status).toBe(200);
    expect((await needs(c.lead, c.id, l1)).needsBoxes).toEqual([]);
    // a device registered later shows up again
    const late = await registerDevice(ctx, m);
    expect((await needs(c.lead, c.id, l1)).needsBoxes).toEqual([{ userId: m.id, deviceId: late.deviceId, publicKey: late.publicKey }]);
  });

  it('a member is told only their own other devices that have no box: never the lead\'s, a peer\'s or the asking device', async () => {
    const { c, m, m1, m2 } = await setup();
    const body = await needs(m, c.id, m1);
    expect(body.needsBoxes).toEqual([{ userId: m.id, deviceId: m2.deviceId, publicKey: m2.publicKey }]);
    // from the unboxed device, the boxed one has its box so nothing is missing for it
    expect((await needs(m, c.id, m2)).needsBoxes).toEqual([]);
  });

  it('is absent without the header, and for a header that is not a device id', async () => {
    const { c, m } = await setup();
    expect(await needs(c.lead, c.id)).not.toHaveProperty('needsBoxes');
    expect(await needs(m, c.id)).not.toHaveProperty('needsBoxes');
    const res = await call(ctx, c.lead.token, 'GET', `/v1/team-cases/${c.id}`, undefined, { 'X-Team-Device': 'x' });
    expect(await json(res)).not.toHaveProperty('needsBoxes');
    const res2 = await call(ctx, c.lead.token, 'GET', `/v1/team-cases/${c.id}`, undefined, { 'X-Team-Device': 'abcdef+hijkl' });
    expect(await json(res2)).not.toHaveProperty('needsBoxes');
  });

  it('devices of a removed member are not asked for; a header from a device that is not registered still works (it is just an id)', async () => {
    const { c, l1, l2, m } = await setup();
    expect((await del(c.lead, `/v1/team-cases/${c.id}/members/${m.id}`)).status).toBe(200);
    expect((await needs(c.lead, c.id, l1)).needsBoxes.map((d: { deviceId: string }) => d.deviceId)).toEqual([l2.deviceId]);
    expect((await needs(c.lead, c.id, deviceId())).needsBoxes.map((d: { deviceId: string }) => d.deviceId)).toEqual([l1.deviceId, l2.deviceId]);
  });

  it('lists at most 40, the ones waiting longest first (a device waits from the later of its own registration and its owner joining)', async () => {
    const c = await startCase(ctx);
    const leadDev = await registerDevice(ctx, c.lead);
    const waiting: string[] = [];
    for (let i = 0; i < 6; i++) {
      const m = await makeUser(ctx, 'user');
      await ctx.db.run(sql`insert into team_members (team_case_id, user_id, role, joined_at) values (${c.id}, ${m.id}, 'viewer', ${ctx.now()})`);
      for (let k = 0; k < TEAM_DEVICES_MAX; k++) {
        ctx.advance(10);
        const d = await registerDevice(ctx, m);
        waiting.push(d.deviceId);
      }
    }
    const body = await needs(c.lead, c.id, leadDev);
    expect(body.needsBoxes).toHaveLength(TEAM_BOXES_PER_CALL_MAX);
    expect(body.needsBoxes.map((d: { deviceId: string }) => d.deviceId)).toEqual(waiting.slice(0, TEAM_BOXES_PER_CALL_MAX));
  });

  it('keyReady is true for a person with at least one box and flips when the first box is stored; removed members are never ready', async () => {
    const { c, l1, m, m1, n } = await setup();
    const ready = async () => Object.fromEntries((await needs(c.lead, c.id, l1)).members.map((p: { userId: string; keyReady: boolean }) => [p.userId, p.keyReady]) as [string, boolean][]);
    expect(await ready()).toEqual({ [c.lead.id]: false, [m.id]: true, [n.id]: false });
    const nd = await registerDevice(ctx, n);
    expect((await putBoxes(ctx, c.lead, c.id, [boxFor(n.id, nd), boxFor(c.lead.id, l1)])).status).toBe(200);
    expect(await ready()).toEqual({ [c.lead.id]: true, [m.id]: true, [n.id]: true });
    // the member sees the same flags
    expect((await needs(m, c.id, m1)).members.map((p: { keyReady: boolean }) => p.keyReady)).toEqual([true, true, true]);
    expect((await del(c.lead, `/v1/team-cases/${c.id}/members/${n.id}`)).status).toBe(200);
    expect((await needs(c.lead, c.id)).members.find((p: { userId: string }) => p.userId === n.id).keyReady).toBe(false);
  });

  it('the case carries the box of the asking device when open too, and nobody else\'s', async () => {
    const { c, m, m1, m2 } = await setup();
    const own = (await boxRows())[0]!.box;
    expect((await needs(m, c.id, m1)).case.box).toBe(own);
    expect((await needs(m, c.id, m2)).case).not.toHaveProperty('box');
    expect((await needs(m, c.id)).case).not.toHaveProperty('box');
    expect((await needs(c.lead, c.id, m1)).case).not.toHaveProperty('box');
  });

  it('the list refreshes the asking device\'s seen_at at most once a day, and only for my own device', async () => {
    const m = await makeUser(ctx, 'user');
    const other = await makeUser(ctx, 'user');
    const d = await registerDevice(ctx, m);
    await registerDevice(ctx, other, { deviceId: d.deviceId });
    const t0 = ctx.now();
    ctx.advance(DAY - 1000);
    await list(m, d);
    expect((await rows<{ seen_at: number }>(ctx, sql`select seen_at from team_devices where user_id = ${m.id}`))[0]!.seen_at).toBe(t0);
    ctx.advance(2000);
    await list(m, d);
    expect((await rows<{ seen_at: number }>(ctx, sql`select seen_at from team_devices where user_id = ${m.id}`))[0]!.seen_at).toBe(ctx.now());
    expect((await rows<{ seen_at: number }>(ctx, sql`select seen_at from team_devices where user_id = ${other.id}`))[0]!.seen_at).toBe(t0);
  });
});

// ---------------------------------------------------------------- the pulse

describe('the pulse team fingerprint with device boxes', () => {
  /** The `team` fingerprint of one dentist (the pulse is limited to 10 a minute, so the clock moves past the window first). */
  const team = async (u: TestUser) => {
    ctx.advance(61_000);
    const res = await api(ctx, u.token, '/v1/me/pulse');
    expect(res.status).toBe(200);
    return (await json(res)).team as string;
  };

  it('moves when the account becomes a member, when a box is stored for or removed from one of its devices, and when its membership ends; identical when nothing changed', async () => {
    const c = await startCase(ctx);
    const m = await makeUser(ctx, 'user');
    const d1 = await registerDevice(ctx, m);
    const d2 = await registerDevice(ctx, m);
    const seen: string[] = [await team(m)];
    expect(seen[0]).toBe('0:0:0');
    // nothing changed: the same twice
    expect(await team(m)).toBe(seen[0]);
    const moved = async (what: string) => {
      const now = await team(m);
      expect(now, what).not.toBe(seen.at(-1));
      expect(await team(m), `${what} (stable)`).toBe(now);
      seen.push(now);
    };
    // (a) added by name, with one box
    expect((await addByName(ctx, c, m, { boxes: [boxFor(m.id, d1)] })).status).toBe(201);
    await moved('becoming a member');
    // (b) a box stored for a device
    ctx.advance(1000);
    expect((await putBoxes(ctx, c.lead, c.id, [boxFor(m.id, d2)])).status).toBe(200);
    await moved('a box stored');
    // (b) a box removed with its device
    ctx.advance(1000);
    expect((await del(m, `/v1/me/team-device/${d2.deviceId}`)).status).toBe(204);
    await moved('a box removed');
    // a box replaced by a newer one (same count) also moves it
    ctx.advance(1000);
    expect((await putBoxes(ctx, c.lead, c.id, [boxFor(m.id, d1)])).status).toBe(200);
    await moved('a box replaced');
    // (c) the membership ends
    ctx.advance(1000);
    expect((await del(c.lead, `/v1/team-cases/${c.id}/members/${m.id}`)).status).toBe(200);
    expect(await team(m)).toBe('0:0:0');
    // the lead's own fingerprint moved with the roster changes too (the case's changed_at)
    expect(await team(c.lead)).not.toBe('0:0:0');
  });

  it('a box on a device of a member moves the LEAD\'s fingerprint through the case clock, and a lead\'s own box moves it as well', async () => {
    const c = await startCase(ctx);
    const l = await registerDevice(ctx, c.lead);
    const m = await makeUser(ctx, 'user');
    const md = await registerDevice(ctx, m);
    expect((await addByName(ctx, c, m)).status).toBe(201);
    const before = await team(c.lead);
    expect(await team(c.lead)).toBe(before);
    ctx.advance(1000);
    expect((await putBoxes(ctx, c.lead, c.id, [boxFor(m.id, md)])).status).toBe(200);
    const afterMember = await team(c.lead);
    expect(afterMember).not.toBe(before);
    ctx.advance(1000);
    expect((await putBoxes(ctx, c.lead, c.id, [boxFor(c.lead.id, l)])).status).toBe(200);
    expect(await team(c.lead)).not.toBe(afterMember);
  });
});

// ---------------------------------------------------------------- clean-up

describe('boxes never outlive their case or their person', () => {
  async function shared() {
    const c = await startCase(ctx);
    const ld = await registerDevice(ctx, c.lead);
    const a = await makeUser(ctx, 'user');
    const ad = await registerDevice(ctx, a);
    const b = await makeUser(ctx, 'user');
    const bd = await registerDevice(ctx, b);
    expect((await addByName(ctx, c, a, { boxes: [boxFor(a.id, ad)] })).status).toBe(201);
    expect((await addByName(ctx, c, b, { boxes: [boxFor(b.id, bd)] })).status).toBe(201);
    expect((await putBoxes(ctx, c.lead, c.id, [boxFor(c.lead.id, ld)])).status).toBe(200);
    expect(await boxRows(c.id)).toHaveLength(3);
    return { c, ld, a, ad, b, bd };
  }
  const ownerEmail = async (u: TestUser) => (await rows<{ email: string }>(ctx, sql`select email from users where id = ${u.id}`))[0]!.email;

  it('removing a member deletes that member\'s boxes only (the lead\'s and the others\' stay); so does leaving; removing twice is harmless', async () => {
    const { c, a, b } = await shared();
    expect((await del(c.lead, `/v1/team-cases/${c.id}/members/${a.id}`)).status).toBe(200);
    expect((await boxRows()).map((r) => r.user_id).sort()).toEqual([b.id, c.lead.id].sort());
    expect((await del(c.lead, `/v1/team-cases/${c.id}/members/${a.id}`)).status).toBe(200);
    expect(await boxRows()).toHaveLength(2);
    expect((await del(b, `/v1/team-cases/${c.id}/members/me`)).status).toBe(200);
    expect((await boxRows()).map((r) => r.user_id)).toEqual([c.lead.id]);
    // the lead "removing" themself or a stranger never deletes the lead's box
    expect((await del(c.lead, `/v1/team-cases/${c.id}/members/${c.lead.id}`)).status).toBe(200);
    expect((await del(c.lead, `/v1/team-cases/${c.id}/members/${randomUUID()}`)).status).toBe(200);
    expect(await boxRows()).toHaveLength(1);
  });

  it('stopping the case deletes its boxes (and only its boxes)', async () => {
    const { c } = await shared();
    const other = await startCase(ctx);
    const od = await registerDevice(ctx, other.lead);
    await putBoxes(ctx, other.lead, other.id, [boxFor(other.lead.id, od)]);
    expect((await del(c.lead, `/v1/team-cases/${c.id}`)).status).toBe(200);
    expect(await boxRows(c.id)).toHaveLength(0);
    expect((await boxRows()).map((r) => r.team_case_id)).toEqual([other.id]);
    expect(await count('team_devices')).toBe(4); // the devices belong to the people, not to the case
  });

  it('an expired case loses its boxes: when the lead lists (purge of my own), and when the cron purges', async () => {
    const { c } = await shared();
    ctx.advance(181 * DAY);
    expect((await list(c.lead)).status).toBe(200);
    expect(await boxRows()).toHaveLength(0);
    const again = await shared();
    ctx.advance(181 * DAY);
    await purgeExpiredTeamCases({ db: ctx.db, storage: ctx.storage }, ctx.now());
    expect(await boxRows(again.c.id)).toHaveLength(0);
  });

  it('deleting a member\'s account removes their devices and boxes; deleting the lead\'s removes the case\'s boxes', async () => {
    const { c, a } = await shared();
    const owner = await makeUser(ctx, 'owner');
    expect((await call(ctx, owner.token, 'DELETE', `/v1/admin/users/${a.id}`, { confirmEmail: await ownerEmail(a) })).status).toBe(204);
    expect(await count('team_devices', `user_id = '${a.id}'`)).toBe(0);
    expect((await boxRows()).map((r) => r.user_id)).not.toContain(a.id);
    expect(await boxRows()).toHaveLength(2);
    expect((await call(ctx, owner.token, 'DELETE', `/v1/admin/users/${c.lead.id}`, { confirmEmail: await ownerEmail(c.lead) })).status).toBe(204);
    expect(await boxRows()).toHaveLength(0);
    expect(await count('team_devices', `user_id = '${c.lead.id}'`)).toBe(0);
  });
});

// ---------------------------------------------------------------- the privacy scan

/** Every (table, column) of the database. */
async function everyColumn(): Promise<{ table: string; column: string }[]> {
  const tables = await rows<{ name: string }>(ctx, sql`select name from sqlite_master where type = 'table' and name not like 'sqlite_%' and name not like '\\_\\_%' escape '\\'`);
  const out: { table: string; column: string }[] = [];
  for (const { name } of tables) {
    for (const col of await rows<{ name: string }>(ctx, sql.raw(`pragma table_info('${name}')`))) out.push({ table: name, column: col.name });
  }
  return out;
}

async function whereFound(needle: string): Promise<string[]> {
  const hits: string[] = [];
  for (const { table, column } of await everyColumn()) {
    const [r] = await rows<{ n: number }>(ctx, sql.raw(`select count(*) as n from "${table}" where instr(cast("${column}" as text), '${needle.replaceAll("'", "''")}') > 0`));
    if (r!.n > 0) hits.push(`${table}.${column}`);
  }
  return hits.sort();
}

describe('the privacy scan of device locks', () => {
  const KEY_MARKER = 'CASE_KEY_MARKER_Qw83nZ';

  /** A real device key pair: the public half goes to the server, the private half never leaves this test. */
  function realDevice(): { device: TestDevice; lock: (secret: string) => string } {
    const { publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const spki = publicKey.export({ type: 'spki', format: 'der' });
    return {
      device: { deviceId: deviceId(), publicKey: Buffer.from(spki).toString('base64url') },
      lock: (secret) => publicEncrypt({ key: publicKey, oaepHash: 'sha256', padding: constants.RSA_PKCS1_OAEP_PADDING }, Buffer.from(secret)).toString('base64url'),
    };
  }

  it('runs the whole flow with a case key locked in real boxes: the server sees only 342 characters, and the key is in no table, answer or log line', async () => {
    const logs: string[] = [];
    for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
      vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
        logs.push(args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a, (_k, v) => (v instanceof Error ? v.message : v)))).join(' '));
      });
    }
    const answers: string[] = [];
    const keep = async (res: Response): Promise<Response> => {
      answers.push(await res.clone().text());
      return res;
    };

    const c = await startCase(ctx);
    const lead = realDevice();
    const colleague = await makeUser(ctx, 'user');
    const c1 = realDevice();
    const c2 = realDevice();
    await keep(await putDevice(ctx, c.lead, lead.device));
    await keep(await putDevice(ctx, colleague, c1.device));
    await keep(await putDevice(ctx, colleague, c2.device));
    await keep(await call(ctx, c.lead.token, 'GET', `/v1/dentists/${colleague.id}/team-devices`));

    const lockedFor = (secret: string, d: ReturnType<typeof realDevice>) => ({ userId: colleague.id, deviceId: d.device.deviceId, box: d.lock(secret) });
    const added = await keep(await addByName(ctx, c, colleague, { boxes: [lockedFor(KEY_MARKER, c1)] }));
    expect(added.status).toBe(201);
    await keep(await openCase(ctx, colleague, c.id));
    await keep(await open(colleague, c.id, c1.device));
    await keep(await list(colleague, c1.device));
    const stored = await keep(await putBoxes(ctx, colleague, c.id, [lockedFor(KEY_MARKER, c2)]));
    expect((await json(stored)).stored).toBe(1);
    await keep(await putBoxes(ctx, c.lead, c.id, [{ userId: c.lead.id, deviceId: lead.device.deviceId, box: lead.lock(KEY_MARKER) }]));
    await keep(await open(c.lead, c.id, lead.device));
    await keep(await call(ctx, colleague.token, 'GET', '/v1/notifications'));
    await keep(await api(ctx, colleague.token, '/v1/me/pulse'));
    await keep(await del(c.lead, `/v1/team-cases/${c.id}/members/${colleague.id}`));
    await keep(await addByName(ctx, c, colleague, { boxes: [lockedFor(KEY_MARKER, c1)] }));

    // what the server holds is 342 characters of base64url per box, and 392 of public key
    const stash = await rows<{ box: string }>(ctx, sql`select box from team_key_boxes`);
    expect(stash.length).toBeGreaterThan(0);
    for (const { box } of stash) expect(box).toMatch(/^[A-Za-z0-9_-]{342}$/);
    for (const { public_key } of await rows<{ public_key: string }>(ctx, sql`select public_key from team_devices`)) expect(public_key).toMatch(/^[A-Za-z0-9_-]{392}$/);

    // the key is nowhere, readable or base64url-encoded
    expect(await whereFound(KEY_MARKER)).toEqual([]);
    expect(await whereFound(Buffer.from(KEY_MARKER).toString('base64url').slice(0, 20))).toEqual([]);
    for (const text of [...answers, ...logs]) {
      expect(text).not.toContain(KEY_MARKER);
      expect(text).not.toContain(Buffer.from(KEY_MARKER).toString('base64url').slice(0, 20));
    }
    // a box is stored only in the one column designed for it
    const someBox = stash[0]!.box.slice(0, 60);
    expect(await whereFound(someBox)).toEqual(['team_key_boxes.box']);
    // no log line carries a box or a public key
    for (const line of logs) {
      expect(line).not.toContain(someBox);
      expect(line).not.toContain(lead.device.publicKey.slice(0, 60));
    }
    // the notices hold exactly { teamCaseId, fromName } and nothing else; no other table that could be read holds a box or a key
    const notes = await rows<{ data: string; type: string }>(ctx, sql`select data, type from notifications where type = 'shared_invited'`);
    expect(notes.length).toBeGreaterThan(0);
    for (const n of notes) expect(Object.keys(JSON.parse(n.data)).sort()).toEqual(['fromName', 'teamCaseId']);
    const prefs = await rows(ctx, sql`select * from user_prefs`);
    expect(JSON.stringify(prefs)).not.toContain(someBox);
    expect(await whereFound(lead.device.publicKey.slice(0, 60))).toEqual(['team_devices.public_key']);
  });
});
