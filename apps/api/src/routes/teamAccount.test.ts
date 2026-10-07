import { constants, generateKeyPairSync, publicEncrypt, randomBytes } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  TEAM_ACCOUNT_DEVICE_ID,
  TEAM_DEVICES_MAX,
  addTeamMemberResponseSchema,
  openTeamCaseResponseSchema,
  teamAccountResponseSchema,
  teamCaseDtoSchema,
  teamDevicesResponseSchema,
} from '@casecapture/shared';
import { createTestContext, type TestContext } from '../test/helpers.js';
import { api, json, makeUser, type TestUser } from '../test/adminHelpers.js';
import {
  ACCOUNT,
  DAY,
  accountBoxFor,
  accountLock,
  addByName,
  asDevice,
  boxOf,
  call,
  deviceId,
  openCase,
  pubKey,
  putAccount,
  putBoxes,
  putDevice,
  registerAccount,
  registerDevice,
  rows,
  startCase,
  type TestAccountLock,
  type TestDevice,
} from '../test/teamHelpers.js';
import { purgeExpiredTeamCases } from '../services/teamCases.js';

/**
 * The account lock of team cases: one key pair per account, its private half locked with the dentist's password (so the server holds only ciphertext), its
 * public half also the `team_devices` row of the reserved id, and the boxes for it (`accountBox`). The server never opens anything, so a lock in most tests
 * is opaque random text of the right shape.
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
const boxRows = (caseId?: string) =>
  rows<{ team_case_id: string; user_id: string; device_id: string; box: string }>(ctx, caseId ? sql`select * from team_key_boxes where team_case_id = ${caseId}` : sql`select * from team_key_boxes`);
const accountBoxRows = () => rows<{ team_case_id: string; user_id: string; box: string }>(ctx, sql`select * from team_key_boxes where device_id = ${ACCOUNT}`);
const caseClocks = async () => Object.fromEntries((await rows<{ id: string; changed_at: number }>(ctx, sql`select id, changed_at from team_cases`)).map((r) => [r.id, r.changed_at]));
const lockRow = (u: TestUser) => rows<{ public_key: string; wrapped_key: string; salt: string; iterations: number; created_at: number; updated_at: number }>(ctx, sql`select * from team_account_keys where user_id = ${u.id}`);
const mirrorRows = (u: TestUser) => rows<{ device_id: string; public_key: string; created_at: number; seen_at: number }>(ctx, sql`select * from team_devices where user_id = ${u.id} and device_id = ${ACCOUNT}`);
const getAccount = (u: TestUser | null) => call(ctx, u?.token ?? null, 'GET', '/v1/me/team-account');
const list = (user: TestUser, device?: TestDevice | string) => call(ctx, user.token, 'GET', '/v1/team-cases', undefined, device ? asDevice(device) : {});
const open = (user: TestUser, id: string, device?: TestDevice | string) => call(ctx, user.token, 'GET', `/v1/team-cases/${id}`, undefined, device ? asDevice(device) : {});
const del = (user: TestUser, path: string) => call(ctx, user.token, 'DELETE', path);
const suspend = (user: TestUser) => ctx.db.run(sql`update users set status = 'suspended' where id = ${user.id}`);
const keysOf = (list: { userId: string; deviceId: string }[]) => list.map((d) => `${d.userId}/${d.deviceId}`).sort();

// ---------------------------------------------------------------- GET and PUT /v1/me/team-account

describe('GET /v1/me/team-account', () => {
  it('answers { lock: null } before there is a lock, then the lock exactly as it was stored; never cached', async () => {
    const u = await makeUser(ctx, 'user');
    const none = await getAccount(u);
    expect(none.status).toBe(200);
    expect(none.headers.get('cache-control')).toBe('private, no-store');
    expect(await json(none)).toEqual({ lock: null });
    const lock = await registerAccount(ctx, u);
    const res = await getAccount(u);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    const body = await json(res);
    expect(teamAccountResponseSchema.safeParse(body).success).toBe(true);
    expect(body).toEqual({ lock });
    // somebody else's lock is never shown
    expect(await json(await getAccount(await makeUser(ctx, 'user')))).toEqual({ lock: null });
  });

  it('401 without a login', async () => {
    expect((await getAccount(null)).status).toBe(401);
  });
});

describe('PUT /v1/me/team-account', () => {
  it('stores the lock, answers { lock }, mirrors the public key as the reserved device, and a repeat keeps created_at and moves updated_at and seen_at', async () => {
    const u = await makeUser(ctx, 'user');
    const lock = accountLock();
    const res = await putAccount(ctx, u, lock);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    const body = await json(res);
    expect(teamAccountResponseSchema.safeParse(body).success).toBe(true);
    expect(body).toEqual({ lock });
    const t0 = ctx.now();
    expect(await lockRow(u)).toEqual([{ user_id: u.id, public_key: lock.publicKey, wrapped_key: lock.wrappedKey, salt: lock.salt, iterations: lock.iterations, created_at: t0, updated_at: t0 }]);
    expect(await mirrorRows(u)).toEqual([{ user_id: u.id, device_id: ACCOUNT, public_key: lock.publicKey, created_at: t0, seen_at: t0 }]);
    ctx.advance(5000);
    const again = accountLock({ publicKey: lock.publicKey });
    expect((await putAccount(ctx, u, again)).status).toBe(200);
    expect(await lockRow(u)).toEqual([{ user_id: u.id, public_key: lock.publicKey, wrapped_key: again.wrappedKey, salt: again.salt, iterations: again.iterations, created_at: t0, updated_at: ctx.now() }]);
    expect(await mirrorRows(u)).toMatchObject([{ created_at: t0, seen_at: ctx.now() }]);
    expect(await count('team_account_keys')).toBe(1);
    expect(await json(await getAccount(u))).toEqual({ lock: again });
  });

  it('a different public key replaces the lock and the mirror row; other accounts are never touched', async () => {
    const u = await makeUser(ctx, 'user');
    const other = await makeUser(ctx, 'user');
    const otherLock = await registerAccount(ctx, other);
    await registerAccount(ctx, u);
    const fresh = accountLock();
    expect((await putAccount(ctx, u, fresh)).status).toBe(200);
    expect(await json(await getAccount(u))).toEqual({ lock: fresh });
    expect((await mirrorRows(u))[0]!.public_key).toBe(fresh.publicKey);
    expect(await json(await getAccount(other))).toEqual({ lock: otherLock });
    expect(await count('team_account_keys')).toBe(2);
  });

  it('422 for lengths off by one, characters outside base64url, iterations out of range or not whole, an unknown key, a missing key, an empty body or not JSON; nothing is stored', async () => {
    // The hourly limit counts refusals too, so every try is made by a new account.
    const bad = async (over: Record<string, unknown>, drop?: string) => {
      const body: Record<string, unknown> = { ...accountLock(), ...over };
      if (drop) delete body[drop];
      return (await call(ctx, (await makeUser(ctx, 'user')).token, 'PUT', '/v1/me/team-account', body)).status;
    };
    const u = await makeUser(ctx, 'user');
    const wrapped = (n: number) => randomBytes(Math.ceil((n * 3) / 4)).toString('base64url').slice(0, n);
    expect(await bad({ publicKey: 'A'.repeat(379) })).toBe(422);
    expect(await bad({ publicKey: 'A'.repeat(421) })).toBe(422);
    expect(await bad({ publicKey: `${'A'.repeat(391)}+` })).toBe(422);
    expect(await bad({ wrappedKey: wrapped(1499) })).toBe(422);
    expect(await bad({ wrappedKey: wrapped(2401) })).toBe(422);
    expect(await bad({ wrappedKey: `${wrapped(1600)}+` })).toBe(422);
    expect(await bad({ wrappedKey: `${wrapped(1600)}=` })).toBe(422);
    expect(await bad({ salt: 'A'.repeat(21) })).toBe(422);
    expect(await bad({ salt: 'A'.repeat(23) })).toBe(422);
    expect(await bad({ salt: `${'A'.repeat(21)}/` })).toBe(422);
    expect(await bad({ iterations: 99_999 })).toBe(422);
    expect(await bad({ iterations: 5_000_001 })).toBe(422);
    expect(await bad({ iterations: 600_000.5 })).toBe(422);
    expect(await bad({ iterations: '600000' })).toBe(422);
    expect(await bad({ iterations: null })).toBe(422);
    expect(await bad({ extra: 1 })).toBe(422);
    expect(await bad({}, 'publicKey')).toBe(422);
    expect(await bad({}, 'wrappedKey')).toBe(422);
    expect(await bad({}, 'salt')).toBe(422);
    expect(await bad({}, 'iterations')).toBe(422);
    expect((await call(ctx, u.token, 'PUT', '/v1/me/team-account', {})).status).toBe(422);
    expect((await call(ctx, u.token, 'PUT', '/v1/me/team-account', undefined)).status).toBe(422);
    expect(await count('team_account_keys')).toBe(0);
    expect(await count('team_devices')).toBe(0);
    expect(await count('team_account_keys', `user_id = '${u.id}'`)).toBe(0);
    // the edges are fine
    expect(await bad({ publicKey: 'A'.repeat(380), wrappedKey: wrapped(1500), iterations: 100_000 })).toBe(200);
    expect(await bad({ publicKey: 'A'.repeat(420), wrappedKey: wrapped(2400), iterations: 5_000_000 })).toBe(200);
    const res = await call(ctx, u.token, 'PUT', '/v1/me/team-account', { ...accountLock(), iterations: 1 });
    expect(await errorCode(res)).toBe('validation_failed');
    expect((await json(await call(ctx, u.token, 'PUT', '/v1/me/team-account', { ...accountLock(), iterations: 1 }))).error.fields).toEqual([{ path: 'iterations', code: 'team_account_invalid' }]);
  });

  it('nothing the client sent is echoed in a refusal (an unknown key name or a bad value)', async () => {
    const u = await makeUser(ctx, 'user');
    const lock = accountLock();
    const res = await call(ctx, u.token, 'PUT', '/v1/me/team-account', { ...lock, 'leaky-key-name': lock.wrappedKey, wrappedKey: `${lock.wrappedKey.slice(0, 1600)}+` });
    expect(res.status).toBe(422);
    const text = await res.text();
    expect(text).not.toContain('leaky-key-name');
    expect(text).not.toContain(lock.wrappedKey.slice(0, 60));
  });

  it('401 without a login, 403 for a suspended account (nothing stored); a staff account works like it does for a device', async () => {
    expect((await call(ctx, null, 'PUT', '/v1/me/team-account', accountLock())).status).toBe(401);
    const u = await makeUser(ctx, 'user');
    await suspend(u);
    expect((await putAccount(ctx, u)).status).toBe(403);
    expect(await count('team_account_keys')).toBe(0);
    expect(await count('team_devices')).toBe(0);
    const staff = await makeUser(ctx, 'owner');
    expect((await putDevice(ctx, staff)).status).toBe(200);
    expect((await putAccount(ctx, staff)).status).toBe(200);
    expect(await count('team_account_keys', `user_id = '${staff.id}'`)).toBe(1);
  });

  it('is limited to 10 writes an hour per account (then 429, nothing changed), and another account is not affected', async () => {
    const u = await makeUser(ctx, 'user');
    const other = await makeUser(ctx, 'user');
    const lock = accountLock();
    for (let i = 0; i < 10; i++) expect((await putAccount(ctx, u, { ...lock, iterations: 100_000 + i })).status).toBe(200);
    const refused = await putAccount(ctx, u, { ...lock, iterations: 200_000 });
    expect(refused.status).toBe(429);
    expect((await lockRow(u))[0]!.iterations).toBe(100_009);
    expect((await putAccount(ctx, other)).status).toBe(200);
    ctx.advance(10 * 60_000);
    expect((await putAccount(ctx, u, lock)).status).toBe(429);
    ctx.advance(51 * 60_000);
    expect((await putAccount(ctx, u, lock)).status).toBe(200);
    // reading is not part of that limit
    for (let i = 0; i < 12; i++) expect((await getAccount(u)).status).toBe(200);
  });
});

// ---------------------------------------------------------------- the reserved id

describe('the reserved device id', () => {
  it('PUT /me/team-device refuses it (422, nothing stored) and DELETE /me/team-device/:id does too, so the lock\'s mirror row survives', async () => {
    const u = await makeUser(ctx, 'user');
    const lock = await registerAccount(ctx, u);
    const put = await call(ctx, u.token, 'PUT', '/v1/me/team-device', { deviceId: TEAM_ACCOUNT_DEVICE_ID, publicKey: pubKey() });
    expect(put.status).toBe(422);
    const putBody = await json(put);
    expect(putBody.error.code).toBe('validation_failed');
    expect(putBody.error.fields).toEqual([{ path: 'deviceId', code: 'team_device_invalid' }]);
    const gone = await del(u, `/v1/me/team-device/${ACCOUNT}`);
    expect(gone.status).toBe(422);
    expect((await json(gone)).error.fields).toEqual([{ path: 'deviceId', code: 'team_device_invalid' }]);
    expect(await mirrorRows(u)).toMatchObject([{ public_key: lock.publicKey }]);
    expect(await count('team_devices')).toBe(1);
    // refused for an account with no lock as well
    const none = await makeUser(ctx, 'user');
    expect((await call(ctx, none.token, 'PUT', '/v1/me/team-device', { deviceId: ACCOUNT, publicKey: pubKey() })).status).toBe(422);
    expect(await count('team_devices', `user_id = '${none.id}'`)).toBe(0);
  });

  it('the cap of 8 devices never counts or evicts the account row: 9 real devices leave 8 of them and the lock', async () => {
    const m = await makeUser(ctx, 'user');
    const lock = await registerAccount(ctx, m);
    const devices: TestDevice[] = [];
    for (let i = 0; i < TEAM_DEVICES_MAX; i++) {
      ctx.advance(1000);
      devices.push(await registerDevice(ctx, m));
    }
    // 8 devices and the lock: nothing was evicted
    expect(await count('team_devices', `user_id = '${m.id}'`)).toBe(TEAM_DEVICES_MAX + 1);
    ctx.advance(1000);
    const ninth = await registerDevice(ctx, m);
    const ids = (await rows<{ device_id: string }>(ctx, sql`select device_id from team_devices where user_id = ${m.id}`)).map((r) => r.device_id);
    expect(ids).toHaveLength(TEAM_DEVICES_MAX + 1);
    expect(ids).toContain(ACCOUNT);
    expect(ids).toContain(ninth.deviceId);
    expect(ids).not.toContain(devices[0]!.deviceId); // the stalest real device gave way, not the older lock row
    expect((await mirrorRows(m))[0]!.public_key).toBe(lock.publicKey);
  });

  it('the account row is listed first, then the newest real devices, at most 8 entries in all', async () => {
    const me = await makeUser(ctx, 'user');
    const colleague = await makeUser(ctx, 'user');
    const devices: TestDevice[] = [];
    for (let i = 0; i < 3; i++) {
      devices.push(await registerDevice(ctx, colleague));
      ctx.advance(1000);
    }
    const lock = await registerAccount(ctx, colleague); // the NEWEST row, yet still first
    const devicesOf = async () => {
      const res = await call(ctx, me.token, 'GET', `/v1/dentists/${colleague.id}/team-devices`);
      expect(res.status).toBe(200);
      const body = await json(res);
      expect(teamDevicesResponseSchema.safeParse(body).success).toBe(true);
      return body.devices as { deviceId: string; publicKey: string }[];
    };
    expect(await devicesOf()).toEqual([{ deviceId: ACCOUNT, publicKey: lock.publicKey }, ...[...devices].reverse()]);
    // the oldest lock row among many devices is still first, and the total stays at 8
    const old = await makeUser(ctx, 'user');
    const oldLock = await registerAccount(ctx, old);
    const many: TestDevice[] = [];
    for (let i = 0; i < TEAM_DEVICES_MAX; i++) {
      ctx.advance(1000);
      many.push(await registerDevice(ctx, old));
    }
    const res = await call(ctx, me.token, 'GET', `/v1/dentists/${old.id}/team-devices`);
    const listed = (await json(res)).devices as { deviceId: string; publicKey: string }[];
    expect(teamDevicesResponseSchema.safeParse({ devices: listed }).success).toBe(true);
    expect(listed).toHaveLength(TEAM_DEVICES_MAX);
    expect(listed[0]).toEqual({ deviceId: ACCOUNT, publicKey: oldLock.publicKey });
    expect(listed.slice(1).map((d) => d.deviceId)).toEqual([...many].reverse().slice(0, TEAM_DEVICES_MAX - 1).map((d) => d.deviceId));
    // an account with no lock lists only its devices, as before
    const plain = await makeUser(ctx, 'user');
    const pd = await registerDevice(ctx, plain);
    expect((await json(await call(ctx, me.token, 'GET', `/v1/dentists/${plain.id}/team-devices`))).devices).toEqual([pd]);
  });

  it('a request that names the reserved id as its device is treated as having no device: no needsBoxes, no device box, no seen_at change', async () => {
    const c = await startCase(ctx);
    const m = await makeUser(ctx, 'user');
    await registerAccount(ctx, m);
    expect((await addByName(ctx, c, m, { boxes: [accountBoxFor(m.id)] })).status).toBe(201);
    const t0 = ctx.now();
    ctx.advance(2 * DAY);
    const res = await open(m, c.id, ACCOUNT);
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body).not.toHaveProperty('needsBoxes');
    expect(body.case).not.toHaveProperty('box');
    expect(body.case.accountBox).toBeDefined(); // the account box is carried with or without a device
    expect((await list(m, ACCOUNT)).status).toBe(200);
    expect((await mirrorRows(m))[0]!.seen_at).toBe(t0);
  });
});

// ---------------------------------------------------------------- accountBox on the case

describe('accountBox', () => {
  it('add a colleague with a box for the reserved id: stored, and their list and open answer carry it as accountBox with NO device header', async () => {
    const c = await startCase(ctx);
    const m = await makeUser(ctx, 'user');
    await registerAccount(ctx, m);
    const box = boxOf();
    const res = await addByName(ctx, c, m, { boxes: [accountBoxFor(m.id, box)] });
    expect(res.status).toBe(201);
    const body = await json(res);
    expect(addTeamMemberResponseSchema.safeParse(body).success).toBe(true);
    expect(body.member.keyReady).toBe(true);
    expect(await boxRows()).toMatchObject([{ team_case_id: c.id, user_id: m.id, device_id: ACCOUNT, box }]);
    const listed = await json(await list(m));
    expect(teamCaseDtoSchema.safeParse(listed.joined[0]).success).toBe(true);
    expect(listed.joined[0]).toMatchObject({ id: c.id, accountBox: box });
    expect(listed.joined[0]).not.toHaveProperty('box');
    const opened = await json(await openCase(ctx, m, c.id));
    expect(openTeamCaseResponseSchema.safeParse(opened).success).toBe(true);
    expect(opened.case.accountBox).toBe(box);
    expect(opened.case).not.toHaveProperty('box');
    expect(opened).not.toHaveProperty('needsBoxes');
    // the lead does not get the member's account box (it is the member's own lock), and has no accountBox of their own yet
    const led = await json(await list(c.lead));
    expect(led.led[0]).not.toHaveProperty('accountBox');
    expect((await json(await openCase(ctx, c.lead, c.id))).case).not.toHaveProperty('accountBox');
  });

  it('with a device header the case carries BOTH the device box and the account box; an account box is only for the person it was locked for', async () => {
    const c = await startCase(ctx);
    const m = await makeUser(ctx, 'user');
    const md = await registerDevice(ctx, m);
    await registerAccount(ctx, m);
    const deviceBox = boxOf();
    const accBox = boxOf();
    expect((await addByName(ctx, c, m, { boxes: [{ userId: m.id, deviceId: md.deviceId, box: deviceBox }, accountBoxFor(m.id, accBox)] })).status).toBe(201);
    const both = await json(await open(m, c.id, md));
    expect(both.case).toMatchObject({ box: deviceBox, accountBox: accBox });
    expect((await json(await list(m, md))).joined[0]).toMatchObject({ box: deviceBox, accountBox: accBox });
    expect((await json(await list(m))).joined[0]).toMatchObject({ accountBox: accBox });
    expect((await json(await list(m))).joined[0]).not.toHaveProperty('box');
    // a colleague's list never carries it
    const n = await makeUser(ctx, 'user');
    expect((await addByName(ctx, c, n)).status).toBe(201);
    expect((await json(await list(n))).joined[0]).not.toHaveProperty('accountBox');
  });

  it('a box for the reserved id of somebody who has no lock is skipped, like a box for an unknown device', async () => {
    const c = await startCase(ctx);
    const m = await makeUser(ctx, 'user');
    const res = await addByName(ctx, c, m, { boxes: [accountBoxFor(m.id)] });
    expect(res.status).toBe(201);
    expect((await json(res)).member.keyReady).toBe(false);
    expect(await boxRows()).toHaveLength(0);
  });

  it('keyReady counts an account box like any other, for the roster the lead and the member see', async () => {
    const c = await startCase(ctx);
    const ld = await registerDevice(ctx, c.lead);
    const m = await makeUser(ctx, 'user');
    await registerAccount(ctx, m);
    expect((await addByName(ctx, c, m)).status).toBe(201);
    const ready = async (by: TestUser, device?: TestDevice) =>
      Object.fromEntries((await json(await open(by, c.id, device))).members.map((p: { userId: string; keyReady: boolean }) => [p.userId, p.keyReady]) as [string, boolean][]);
    expect(await ready(c.lead, ld)).toEqual({ [c.lead.id]: false, [m.id]: false });
    expect((await putBoxes(ctx, c.lead, c.id, [accountBoxFor(m.id)])).status).toBe(200);
    expect(await ready(c.lead, ld)).toEqual({ [c.lead.id]: false, [m.id]: true });
    expect(await ready(m)).toEqual({ [c.lead.id]: false, [m.id]: true });
  });
});

// ---------------------------------------------------------------- needsBoxes

describe('needsBoxes with the account lock', () => {
  async function setup() {
    const c = await startCase(ctx);
    const ld = await registerDevice(ctx, c.lead);
    const leadLock = await registerAccount(ctx, c.lead);
    const m = await makeUser(ctx, 'user');
    const md = await registerDevice(ctx, m);
    const memberLock = await registerAccount(ctx, m);
    const n = await makeUser(ctx, 'user');
    const nLock = await registerAccount(ctx, n);
    expect((await addByName(ctx, c, m, { boxes: [{ userId: m.id, deviceId: md.deviceId, box: boxOf() }] })).status).toBe(201);
    expect((await addByName(ctx, c, n)).status).toBe(201);
    return { c, ld, leadLock, m, md, memberLock, n, nLock };
  }
  const needs = async (user: TestUser, id: string, device: TestDevice | string) => {
    const res = await open(user, id, device);
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(openTeamCaseResponseSchema.safeParse(body).success).toBe(true);
    return body.needsBoxes as { userId: string; deviceId: string; publicKey: string }[];
  };

  it('the lead is told the account lock of every active member that has no account box, and their own, from any of their devices; it shrinks after each PUT', async () => {
    const { c, ld, leadLock, m, memberLock, n, nLock } = await setup();
    const first = await needs(c.lead, c.id, ld);
    expect(keysOf(first)).toEqual([`${c.lead.id}/${ACCOUNT}`, `${m.id}/${ACCOUNT}`, `${n.id}/${ACCOUNT}`].sort());
    expect(first.find((d) => d.userId === m.id)!.publicKey).toBe(memberLock.publicKey);
    expect(first.find((d) => d.userId === n.id)!.publicKey).toBe(nLock.publicKey);
    expect(first.find((d) => d.userId === c.lead.id)!.publicKey).toBe(leadLock.publicKey);
    expect((await putBoxes(ctx, c.lead, c.id, [accountBoxFor(m.id)])).status).toBe(200);
    expect(keysOf(await needs(c.lead, c.id, ld))).toEqual([`${c.lead.id}/${ACCOUNT}`, `${n.id}/${ACCOUNT}`].sort());
    expect((await putBoxes(ctx, c.lead, c.id, [accountBoxFor(n.id), accountBoxFor(c.lead.id)])).status).toBe(200);
    expect(await needs(c.lead, c.id, ld)).toEqual([]);
    // a new lock (a different key) drops the box and the lead is told again, with the new key
    const fresh = accountLock();
    expect((await putAccount(ctx, m, fresh)).status).toBe(200);
    expect(await needs(c.lead, c.id, ld)).toEqual([{ userId: m.id, deviceId: ACCOUNT, publicKey: fresh.publicKey }]);
  });

  it('a member is told only their own account lock (never the lead\'s or a peer\'s), from their own device', async () => {
    const { c, md, m, memberLock } = await setup();
    expect(await needs(m, c.id, md)).toEqual([{ userId: m.id, deviceId: ACCOUNT, publicKey: memberLock.publicKey }]);
    expect((await putBoxes(ctx, m, c.id, [accountBoxFor(m.id)])).status).toBe(200);
    expect(await needs(m, c.id, md)).toEqual([]);
  });

  it('a person with no lock is never asked for one; a removed member\'s lock is not asked for; the asking device is not hiding the account row', async () => {
    const { c, ld, m } = await setup();
    const plain = await makeUser(ctx, 'user');
    expect((await addByName(ctx, c, plain)).status).toBe(201);
    expect(keysOf(await needs(c.lead, c.id, ld))).not.toContain(`${plain.id}/${ACCOUNT}`);
    expect((await del(c.lead, `/v1/team-cases/${c.id}/members/${m.id}`)).status).toBe(200);
    expect(keysOf(await needs(c.lead, c.id, ld))).not.toContain(`${m.id}/${ACCOUNT}`);
    // from a device the server never saw, the lead's own account row is still listed (it is not "the calling device")
    expect(keysOf(await needs(c.lead, c.id, deviceId()))).toContain(`${c.lead.id}/${ACCOUNT}`);
  });

  it('a member cannot lock a key for another member\'s account row or the lead\'s (403, nothing stored); the lead can for anybody\'s; a member can for their own', async () => {
    const { c, m, n } = await setup();
    const before = (await boxRows()).length;
    for (const target of [n.id, c.lead.id]) {
      const res = await putBoxes(ctx, m, c.id, [accountBoxFor(target)]);
      expect(res.status).toBe(403);
      expect(await errorCode(res)).toBe('team_box_forbidden');
    }
    const mixed = await putBoxes(ctx, m, c.id, [accountBoxFor(m.id), accountBoxFor(n.id)]);
    expect(mixed.status).toBe(403);
    expect(await boxRows()).toHaveLength(before);
    expect(await accountBoxRows()).toHaveLength(0);
    expect((await putBoxes(ctx, m, c.id, [accountBoxFor(m.id)])).status).toBe(200);
    expect((await putBoxes(ctx, c.lead, c.id, [accountBoxFor(n.id)])).status).toBe(200);
    expect((await accountBoxRows()).map((r) => r.user_id).sort()).toEqual([m.id, n.id].sort());
  });

  it('a box for an account row that does not exist (no lock) or for a stranger is skipped without an error', async () => {
    const { c } = await setup();
    const none = await makeUser(ctx, 'user');
    expect((await addByName(ctx, c, none)).status).toBe(201);
    const stranger = await makeUser(ctx, 'user');
    await registerAccount(ctx, stranger);
    const res = await putBoxes(ctx, c.lead, c.id, [accountBoxFor(none.id), accountBoxFor(stranger.id)]);
    expect(res.status).toBe(200);
    expect((await json(res)).stored).toBe(0);
    expect(await accountBoxRows()).toHaveLength(0);
  });
});

// ---------------------------------------------------------------- a new lock or a new key

describe('PUT /v1/me/team-account and the boxes of the account', () => {
  it('the same public key again (a new password) keeps the account boxes and moves no case; a different one drops them (and only them) and moves every live case of the account', async () => {
    const c1 = await startCase(ctx);
    const c2 = await startCase(ctx);
    const m = await makeUser(ctx, 'user');
    const md = await registerDevice(ctx, m);
    const lock = await registerAccount(ctx, m);
    const other = await makeUser(ctx, 'user');
    await registerAccount(ctx, other);
    for (const c of [c1, c2]) expect((await addByName(ctx, c, m, { boxes: [accountBoxFor(m.id), { userId: m.id, deviceId: md.deviceId, box: boxOf() }] })).status).toBe(201);
    expect((await addByName(ctx, c1, other, { boxes: [accountBoxFor(other.id)] })).status).toBe(201);
    expect(await boxRows()).toHaveLength(5);
    const clocks = await caseClocks();
    ctx.advance(1000);
    // the same key, wrapped again under a new password
    expect((await putAccount(ctx, m, accountLock({ publicKey: lock.publicKey }))).status).toBe(200);
    expect(await boxRows()).toHaveLength(5);
    expect(await caseClocks()).toEqual(clocks);
    // another key
    const fresh = accountLock();
    expect((await putAccount(ctx, m, fresh)).status).toBe(200);
    expect((await accountBoxRows()).map((r) => r.user_id)).toEqual([other.id]); // m's two account boxes are gone, other's stays
    expect(await boxRows()).toHaveLength(3); // the device boxes of m and the account box of the other stay
    expect((await boxRows()).filter((r) => r.user_id === m.id).map((r) => r.device_id)).toEqual([md.deviceId, md.deviceId]);
    expect(await caseClocks()).toEqual({ [c1.id]: ctx.now(), [c2.id]: ctx.now() });
    expect(await json(await getAccount(m))).toEqual({ lock: fresh });
    expect((await mirrorRows(m))[0]!.public_key).toBe(fresh.publicKey);
    // the member's open answer no longer carries an account box
    expect((await json(await list(m))).joined.every((x: Record<string, unknown>) => !('accountBox' in x))).toBe(true);
  });

  it('a first lock changes the case clock of the cases the account leads and belongs to, and of no other case, dead or removed ones included', async () => {
    const led = await startCase(ctx);
    const me = led.lead;
    const joined = await startCase(ctx);
    const removed = await startCase(ctx);
    const strangers = await startCase(ctx);
    const expired = await startCase(ctx);
    expect((await addByName(ctx, joined, me)).status).toBe(201);
    expect((await addByName(ctx, removed, me)).status).toBe(201);
    expect((await del(removed.lead, `/v1/team-cases/${removed.id}/members/${me.id}`)).status).toBe(200);
    await ctx.db.run(sql`update team_cases set active_at = ${ctx.now() - 181 * DAY} where id = ${expired.id}`);
    await ctx.db.run(sql`insert into team_members (team_case_id, user_id, role, joined_at) values (${expired.id}, ${me.id}, 'viewer', 1)`);
    const clocks = await caseClocks();
    ctx.advance(1000);
    expect((await putAccount(ctx, me)).status).toBe(200);
    const after = await caseClocks();
    expect(after[led.id]).toBe(ctx.now());
    expect(after[joined.id]).toBe(ctx.now());
    expect(after[removed.id]).toBe(clocks[removed.id]);
    expect(after[strangers.id]).toBe(clocks[strangers.id]);
    expect(after[expired.id]).toBe(clocks[expired.id]);
  });

  it('a refused request (suspended account, bad body) changes no case', async () => {
    const c = await startCase(ctx);
    const m = await makeUser(ctx, 'user');
    expect((await addByName(ctx, c, m)).status).toBe(201);
    const clocks = await caseClocks();
    ctx.advance(1000);
    expect((await call(ctx, m.token, 'PUT', '/v1/me/team-account', { ...accountLock(), salt: 'x' })).status).toBe(422);
    await suspend(m);
    expect((await putAccount(ctx, m)).status).toBe(403);
    expect(await caseClocks()).toEqual(clocks);
  });
});

// ---------------------------------------------------------------- telling the others at once

describe('a new device or a new lock moves the case clock, so the others\' devices deliver the box within one pulse', () => {
  /** The `team` fingerprint of one dentist (the pulse is limited to 10 a minute, so the clock moves past the window first). */
  const team = async (u: TestUser) => {
    ctx.advance(61_000);
    const res = await api(ctx, u.token, '/v1/me/pulse');
    expect(res.status).toBe(200);
    return (await json(res)).team as string;
  };

  it('the lead\'s fingerprint changes when an invited member\'s device registers later (and when its key changes), not when the same device registers again', async () => {
    const c = await startCase(ctx);
    const m = await makeUser(ctx, 'user');
    expect((await addByName(ctx, c, m)).status).toBe(201);
    const before = await team(c.lead);
    expect(await team(c.lead)).toBe(before); // nothing happened: the same
    const d = await registerDevice(ctx, m);
    const registered = await team(c.lead);
    expect(registered).not.toBe(before);
    expect(await team(m)).toBe(registered); // the member sees the same case clock
    // the same device and key again: a plain refresh, nothing moves
    expect((await putDevice(ctx, m, d)).status).toBe(200);
    expect(await team(c.lead)).toBe(registered);
    expect((await putDevice(ctx, m, d)).status).toBe(200);
    expect(await team(c.lead)).toBe(registered);
    // the same device with a NEW key is a different lock: it moves
    expect((await putDevice(ctx, m, { deviceId: d.deviceId, publicKey: pubKey() })).status).toBe(200);
    const rekeyed = await team(c.lead);
    expect(rekeyed).not.toBe(registered);
    // a second device moves it again
    await registerDevice(ctx, m);
    expect(await team(c.lead)).not.toBe(rekeyed);
  });

  it('the lead\'s fingerprint also moves with a member\'s new account lock or new key, and not with the same key wrapped again', async () => {
    const c = await startCase(ctx);
    const m = await makeUser(ctx, 'user');
    expect((await addByName(ctx, c, m)).status).toBe(201);
    const before = await team(c.lead);
    const lock = await registerAccount(ctx, m);
    const created = await team(c.lead);
    expect(created).not.toBe(before);
    expect((await putAccount(ctx, m, accountLock({ publicKey: lock.publicKey }))).status).toBe(200);
    expect(await team(c.lead)).toBe(created);
    expect((await putAccount(ctx, m, accountLock())).status).toBe(200);
    expect(await team(c.lead)).not.toBe(created);
  });

  it('a device of an account that is in no case moves nobody\'s fingerprint', async () => {
    const c = await startCase(ctx);
    const outsider = await makeUser(ctx, 'user');
    const before = await team(c.lead);
    await registerDevice(ctx, outsider);
    await registerAccount(ctx, outsider);
    expect(await team(c.lead)).toBe(before);
    expect(await team(outsider)).toBe('0:0:0');
  });

  it('storing an account box moves the member\'s own fingerprint, and removing it with a new key moves it back', async () => {
    const c = await startCase(ctx);
    const m = await makeUser(ctx, 'user');
    await registerAccount(ctx, m);
    expect((await addByName(ctx, c, m)).status).toBe(201);
    const before = await team(m);
    expect(await team(m)).toBe(before);
    expect(before).not.toMatch(/:\d+\.\d+$/); // no box yet
    ctx.advance(1000);
    expect((await putBoxes(ctx, c.lead, c.id, [accountBoxFor(m.id)])).status).toBe(200);
    const boxed = await team(m);
    expect(boxed).not.toBe(before);
    expect(boxed).toMatch(/:1\.\d+$/);
    expect(await team(m)).toBe(boxed);
    ctx.advance(1000);
    expect((await putAccount(ctx, m, accountLock())).status).toBe(200);
    const dropped = await team(m);
    expect(dropped).not.toBe(boxed);
    expect(dropped).not.toMatch(/:\d+\.\d+$/);
  });
});

// ---------------------------------------------------------------- clean-up

describe('the account box and the lock never outlive their case or their person', () => {
  async function shared() {
    const c = await startCase(ctx);
    const a = await makeUser(ctx, 'user');
    const b = await makeUser(ctx, 'user');
    await registerAccount(ctx, c.lead);
    await registerAccount(ctx, a);
    await registerAccount(ctx, b);
    expect((await addByName(ctx, c, a, { boxes: [accountBoxFor(a.id)] })).status).toBe(201);
    expect((await addByName(ctx, c, b, { boxes: [accountBoxFor(b.id)] })).status).toBe(201);
    expect((await putBoxes(ctx, c.lead, c.id, [accountBoxFor(c.lead.id)])).status).toBe(200);
    expect(await accountBoxRows()).toHaveLength(3);
    return { c, a, b };
  }
  const ownerEmail = async (u: TestUser) => (await rows<{ email: string }>(ctx, sql`select email from users where id = ${u.id}`))[0]!.email;

  it('removing a member deletes their account box only; so does leaving; the lead\'s own and the others\' stay; removing twice is harmless', async () => {
    const { c, a, b } = await shared();
    expect((await del(c.lead, `/v1/team-cases/${c.id}/members/${a.id}`)).status).toBe(200);
    expect((await accountBoxRows()).map((r) => r.user_id).sort()).toEqual([b.id, c.lead.id].sort());
    expect((await del(c.lead, `/v1/team-cases/${c.id}/members/${a.id}`)).status).toBe(200);
    expect(await accountBoxRows()).toHaveLength(2);
    expect((await del(b, `/v1/team-cases/${c.id}/members/me`)).status).toBe(200);
    expect((await accountBoxRows()).map((r) => r.user_id)).toEqual([c.lead.id]);
    // the locks themselves belong to the people, not to the case
    expect(await count('team_account_keys')).toBe(3);
    expect(await count('team_devices', `device_id = '${ACCOUNT}'`)).toBe(3);
  });

  it('stopping the case and an expired case (the lead\'s list, and the cron) delete the account boxes', async () => {
    const { c } = await shared();
    const other = await startCase(ctx);
    await registerAccount(ctx, other.lead);
    await putBoxes(ctx, other.lead, other.id, [accountBoxFor(other.lead.id)]);
    expect((await del(c.lead, `/v1/team-cases/${c.id}`)).status).toBe(200);
    expect((await accountBoxRows()).map((r) => r.team_case_id)).toEqual([other.id]);
    ctx.advance(181 * DAY);
    expect((await list(other.lead)).status).toBe(200);
    expect(await accountBoxRows()).toHaveLength(0);
    const again = await shared();
    ctx.advance(181 * DAY);
    await purgeExpiredTeamCases({ db: ctx.db, storage: ctx.storage }, ctx.now());
    expect(await boxRows(again.c.id)).toHaveLength(0);
  });

  it('deleting an account removes its lock, its mirror row and the boxes locked for them, and nobody else\'s', async () => {
    const { c, a, b } = await shared();
    const owner = await makeUser(ctx, 'owner');
    expect((await call(ctx, owner.token, 'DELETE', `/v1/admin/users/${a.id}`, { confirmEmail: await ownerEmail(a) })).status).toBe(204);
    expect(await count('team_account_keys', `user_id = '${a.id}'`)).toBe(0);
    expect(await count('team_devices', `user_id = '${a.id}'`)).toBe(0);
    expect((await accountBoxRows()).map((r) => r.user_id).sort()).toEqual([b.id, c.lead.id].sort());
    expect(await count('team_account_keys')).toBe(2);
  });

  it('a password reset on the server leaves the lock and its boxes exactly as they were (the app replaces the lock when the old one no longer opens)', async () => {
    const { a } = await shared();
    const lock = (await json(await getAccount(a))).lock as TestAccountLock;
    const boxes = await boxRows();
    const forgot = await call(ctx, null, 'POST', '/v1/auth/forgot', { email: a.email });
    expect(forgot.status).toBe(200);
    const mail = ctx.mailer.lastTo(a.email)!;
    const token = new URL(mail.text.match(/https?:\/\/\S+/)![0]).searchParams.get('token')!;
    expect((await call(ctx, null, 'POST', '/v1/auth/reset', { token, password: 'newpassword1' })).status).toBe(200);
    expect((await call(ctx, null, 'POST', '/v1/auth/login', { identifier: a.email, password: 'newpassword1' })).status).toBe(200);
    expect((await json(await getAccount(a))).lock).toEqual(lock);
    expect(await boxRows()).toEqual(boxes);
    expect(await mirrorRows(a)).toHaveLength(1);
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

describe('the privacy scan of the account lock', () => {
  const KEY_MARKER = 'CASE_KEY_MARKER_Zr41kP';

  it('runs the whole flow with a case key in a real account box and a stand-in locked private key: the server stores both as ciphertext and the key is in no table, answer or log line', async () => {
    const logs: string[] = [];
    for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
      vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
        logs.push(args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a, (_k, v) => (v instanceof Error ? v.message : v)))).join(' '));
      });
    }
    const answers: string[] = [];
    const lockAnswers: string[] = [];
    const keep = async (res: Response, into = answers): Promise<Response> => {
      into.push(await res.clone().text());
      return res;
    };

    const c = await startCase(ctx);
    const m = await makeUser(ctx, 'user');
    // The colleague's account key pair: the public half goes to the server; the private half would be locked with the password on the device, so here it is
    // opaque bytes of the right size (the server cannot tell the difference, which is the point).
    const { publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const spki = Buffer.from(publicKey.export({ type: 'spki', format: 'der' })).toString('base64url');
    const lock = accountLock({ publicKey: spki });
    await keep(await putAccount(ctx, m, lock), lockAnswers);
    await keep(await getAccount(m), lockAnswers);
    await keep(await call(ctx, c.lead.token, 'GET', `/v1/dentists/${m.id}/team-devices`));
    const accountBox = publicEncrypt({ key: publicKey, oaepHash: 'sha256', padding: constants.RSA_PKCS1_OAEP_PADDING }, Buffer.from(KEY_MARKER)).toString('base64url');
    expect(accountBox).toHaveLength(342);
    expect((await keep(await addByName(ctx, c, m, { boxes: [accountBoxFor(m.id, accountBox)] }))).status).toBe(201);
    await keep(await list(m));
    await keep(await openCase(ctx, m, c.id));
    await keep(await api(ctx, m.token, '/v1/me/pulse'));
    await keep(await putBoxes(ctx, c.lead, c.id, [accountBoxFor(m.id, accountBox)]));
    // refusals answer with nothing of the request
    await keep(await call(ctx, m.token, 'PUT', '/v1/me/team-account', { ...lock, wrappedKey: `${lock.wrappedKey.slice(0, 1600)}+` }));
    await keep(await call(ctx, null, 'PUT', '/v1/me/team-account', lock));
    await keep(await call(ctx, m.token, 'PUT', '/v1/me/team-device', { deviceId: ACCOUNT, publicKey: lock.publicKey }));
    await keep(await del(c.lead, `/v1/team-cases/${c.id}/members/${m.id}`));

    // the locked private key is stored exactly as it was sent, in one column of one table
    expect((await lockRow(m))[0]!.wrapped_key).toBe(lock.wrappedKey);
    expect(await whereFound(lock.wrappedKey.slice(0, 60))).toEqual(['team_account_keys.wrapped_key']);
    expect(await whereFound(lock.salt)).toEqual(['team_account_keys.salt']);
    // the case key is nowhere, readable or base64url-encoded, and an account box is only in the one column designed for it
    expect(await whereFound(KEY_MARKER)).toEqual([]);
    expect(await whereFound(Buffer.from(KEY_MARKER).toString('base64url').slice(0, 20))).toEqual([]);
    for (const text of [...answers, ...lockAnswers, ...logs]) {
      expect(text).not.toContain(KEY_MARKER);
      expect(text).not.toContain(Buffer.from(KEY_MARKER).toString('base64url').slice(0, 20));
    }
    // the locked private key is handed back only to its owner, in the two lock answers, and is in no other answer or log line
    expect(lockAnswers.every((t) => t.includes(lock.wrappedKey))).toBe(true);
    for (const text of [...answers, ...logs]) expect(text).not.toContain(lock.wrappedKey.slice(0, 60));
    expect(accountBox).toMatch(/^[A-Za-z0-9_-]{342}$/);
    // nobody else can read it: the lead's view of the colleague holds only the PUBLIC key
    const seen = await json(await call(ctx, c.lead.token, 'GET', `/v1/dentists/${m.id}/team-devices`));
    expect(JSON.stringify(seen)).not.toContain(lock.wrappedKey.slice(0, 60));
    expect(JSON.stringify(seen)).not.toContain(lock.salt);
    expect(JSON.stringify(await rows(ctx, sql`select * from user_prefs`))).not.toContain(lock.wrappedKey.slice(0, 60));
  });
});
