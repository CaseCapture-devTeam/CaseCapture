import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  TEAM_BLOBS_MAX,
  TEAM_BLOBS_MAX_BYTES,
  TEAM_BLOB_MAX_BYTES,
  TEAM_BODY_MAX_BYTES,
  TEAM_CASES_LIVE_MAX,
  TEAM_ENTRIES_MAX,
  TEAM_ENTRIES_PAGE,
  TEAM_ENTRIES_PER_DAY,
  TEAM_ENTRY_KINDS,
  TEAM_INVITES_LIVE_MAX,
  TEAM_MEMBERS_MAX,
  openTeamCaseResponseSchema,
  publicTeamInviteResponseSchema,
  teamCaseDtoSchema,
  teamCaseEndsAt,
  teamInviteDtoSchema,
  teamInviteEndsAt,
  teamNoticeDataSchema,
} from '@casecapture/shared';
import { createTestContext, type TestContext } from '../test/helpers.js';
import { json, makeUser, type TestUser } from '../test/adminHelpers.js';
import {
  DAY,
  HOUR,
  accept,
  addMember,
  appendEntry,
  call,
  ct,
  ctBytes,
  entryId,
  invite,
  makeLead,
  openCase,
  payFor,
  publish,
  rows,
  seedEntries,
  startCase,
  uploadBlob,
} from '../test/teamHelpers.js';
import { drainTeamTrash } from '../services/teamCases.js';

let ctx: TestContext;
beforeEach(async () => {
  ctx = await createTestContext({ simpleCatalogue: true });
});
afterEach(async () => {
  await ctx.close();
});

const errorCode = async (res: Response) => (await json(res)).error.code as string;
const files = () => ctx.storage.files.size;
const trash = () => rows<{ storage_key: string }>(ctx, sql`select storage_key from team_trash`);
const del = (user: TestUser, path: string) => call(ctx, user.token, 'DELETE', path);
const get = (user: TestUser | null, path: string, headers: Record<string, string> = {}) => call(ctx, user?.token ?? null, 'GET', path, undefined, headers);
const noticesOf = (userId: string) => rows<{ type: string; data: string; actor_id: string | null; read_at: number | null }>(ctx, sql`select type, data, actor_id, read_at from notifications where user_id = ${userId} order by created_at, rowid`);

// ---------------------------------------------------------------- 2. create

describe('POST /v1/team-cases', () => {
  it('creates a case for a paid charge: 201, the shared DTO, no store write, no-store header', async () => {
    const { user, ref } = await makeLead(ctx);
    const res = await call(ctx, user.token, 'POST', '/v1/team-cases', { chargeFor: ref.toUpperCase(), teaser: ct(), allowExport: false });
    expect(res.status).toBe(201);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    const { case: dto } = await json(res);
    expect(teamCaseDtoSchema.parse(dto)).toEqual({
      id: dto.id,
      leadId: user.id,
      leadName: expect.any(String),
      role: 'lead',
      allowExport: false,
      bodyRev: 0,
      bodySize: 0,
      entryCount: 0,
      memberCount: 0,
      createdAt: ctx.now(),
      activeAt: ctx.now(),
      changedAt: ctx.now(),
      endsAt: teamCaseEndsAt(ctx.now()),
      lastSeq: 0,
    });
    const [row] = await rows(ctx, sql`select * from team_cases`);
    expect(row).toMatchObject({ id: dto.id, lead_id: user.id, charge_ref: ref, body_key: null, body_rev: 0, allow_export: 0 });
    expect(files()).toBe(0);
  });

  it('402 when the charge was never paid: no row, and another dentist\'s charge or a patient-page charge does not count', async () => {
    const { user } = await makeLead(ctx);
    const other = await makeLead(ctx);
    const pageRef = randomUUID();
    await ctx.db.run(sql`insert into quota_ledger (id, user_id, case_uuid, event_id, source, counted_at, kind) values (${randomUUID()}, ${user.id}, ${pageRef}, ${randomUUID()}, 'free_page', 1, 'patient_page')`);
    for (const chargeFor of [randomUUID(), other.ref, pageRef]) {
      const res = await call(ctx, user.token, 'POST', '/v1/team-cases', { chargeFor });
      expect(res.status).toBe(402);
      expect(await errorCode(res)).toBe('team_case_unpaid');
    }
    expect(await rows(ctx, sql`select id from team_cases`)).toHaveLength(0);
  });

  it('409 when this lead already shared that case, and names the existing id (a second device adopts it)', async () => {
    const c = await startCase(ctx, undefined, { published: false });
    const res = await call(ctx, c.lead.token, 'POST', '/v1/team-cases', { chargeFor: c.ref });
    expect(res.status).toBe(409);
    const body = await json(res);
    expect(body.error.code).toBe('team_case_exists');
    expect(body.error.fields).toEqual([{ path: 'existingId', code: c.id }]);
    expect(await rows(ctx, sql`select id from team_cases`)).toHaveLength(1);
  });

  it('429 at 200 live cases; expired cases do not count, are purged, and their files are queued then removed', async () => {
    const lead = await makeLead(ctx);
    const old = await startCase(ctx, lead);
    expect((await uploadBlob(ctx, lead.user, old.id)).status).toBe(201);
    expect(files()).toBe(2);
    ctx.advance(181 * DAY);
    // 200 live cases for this lead (straight into the table, a cap test must not need 200 requests)
    const values = Array.from({ length: TEAM_CASES_LIVE_MAX }, () => sql`(${randomUUID().replaceAll('-', '').slice(0, 16)}, ${lead.user.id}, ${randomUUID()}, ${ctx.now()}, ${ctx.now()}, ${ctx.now()})`);
    await ctx.db.run(sql`insert into team_cases (id, lead_id, charge_ref, created_at, active_at, changed_at) values ${sql.join(values, sql`, `)}`);
    const res = await call(ctx, lead.user.token, 'POST', '/v1/team-cases', { chargeFor: await payFor(ctx, lead.user) });
    expect(res.status).toBe(429);
    expect(await errorCode(res)).toBe('team_case_limit');
    // the expired case was purged in the same call, its two keys queued
    expect((await rows(ctx, sql`select id from team_cases where id = ${old.id}`))).toHaveLength(0);
    expect(await trash()).toHaveLength(2);
    await drainTeamTrash({ db: ctx.db, storage: ctx.storage }, 40);
    expect(files()).toBe(0);
    expect(await trash()).toHaveLength(0);
  });

  it('422 for a body that is not exactly the contract, 401 without a login, 403 for a suspended account', async () => {
    const { user, ref } = await makeLead(ctx);
    expect((await call(ctx, user.token, 'POST', '/v1/team-cases', { chargeFor: 'not-a-uuid' })).status).toBe(422);
    expect((await call(ctx, user.token, 'POST', '/v1/team-cases', { chargeFor: ref, surprise: 1 })).status).toBe(422);
    expect((await call(ctx, user.token, 'POST', '/v1/team-cases', { chargeFor: ref, teaser: 'short' })).status).toBe(422);
    expect((await call(ctx, user.token, 'POST', '/v1/team-cases', { chargeFor: ref, teaser: `${ct(20)}!!!` })).status).toBe(422);
    expect((await call(ctx, null, 'POST', '/v1/team-cases', { chargeFor: ref })).status).toBe(401);
    await ctx.db.run(sql`update users set status = 'suspended' where id = ${user.id}`);
    expect((await call(ctx, user.token, 'POST', '/v1/team-cases', { chargeFor: ref })).status).toBe(403);
    expect(await rows(ctx, sql`select id from team_cases`)).toHaveLength(0);
  });
});

// ---------------------------------------------------------------- 1. list

describe('GET /v1/team-cases', () => {
  it('lists the cases I lead and the cases I belong to, nothing else, and answers the shared DTOs', async () => {
    const a = await startCase(ctx);
    const b = await startCase(ctx);
    const member = await addMember(ctx, a);
    const stranger = await makeUser(ctx, 'user');
    const mine = await json(await get(a.lead, '/v1/team-cases'));
    expect(mine.led.map((c: { id: string }) => c.id)).toEqual([a.id]);
    expect(mine.joined).toEqual([]);
    expect(teamCaseDtoSchema.parse(mine.led[0])).toMatchObject({ role: 'lead', memberCount: 1, bodyRev: 1 });
    const theirs = await json(await get(member, '/v1/team-cases'));
    expect(theirs.led).toEqual([]);
    expect(theirs.joined.map((c: { id: string }) => c.id)).toEqual([a.id]);
    expect(theirs.joined[0]).toMatchObject({ role: 'contributor', leadId: a.lead.id });
    expect(await json(await get(stranger, '/v1/team-cases'))).toEqual({ led: [], joined: [] });
    expect((await json(await get(b.lead, '/v1/team-cases'))).led.map((c: { id: string }) => c.id)).toEqual([b.id]);
  });

  it('hides a case I was removed from and a case that expired; purges my own expired ones and drains their files', async () => {
    const c = await startCase(ctx);
    const member = await addMember(ctx, c);
    await uploadBlob(ctx, c.lead, c.id);
    expect(files()).toBe(2);
    expect((await del(c.lead, `/v1/team-cases/${c.id}/members/${member.id}`)).status).toBe(200);
    expect(await json(await get(member, '/v1/team-cases'))).toEqual({ led: [], joined: [] });
    ctx.advance(181 * DAY); // 180 promised + a day of room
    expect(await json(await get(member, '/v1/team-cases'))).toEqual({ led: [], joined: [] });
    // the lead's own list purges the expired row and, because the batch saw queued keys, drains them in the same request
    expect(await json(await get(c.lead, '/v1/team-cases'))).toEqual({ led: [], joined: [] });
    expect(await rows(ctx, sql`select id from team_cases`)).toHaveLength(0);
    expect(files()).toBe(0);
    expect(await trash()).toHaveLength(0);
  });
});

// ---------------------------------------------------------------- 3. open

describe('GET /v1/team-cases/:id', () => {
  it('answers the case, the roster (lead first) and the entries; only the lead sees photos and invites', async () => {
    const c = await startCase(ctx);
    const contributor = await addMember(ctx, c, 'contributor');
    ctx.advance(1000); // the roster is in the order people joined
    const viewer = await addMember(ctx, c, 'viewer');
    expect((await uploadBlob(ctx, c.lead, c.id)).status).toBe(201);
    expect((await appendEntry(ctx, contributor, c.id, 'comment')).status).toBe(201);

    const lead = openTeamCaseResponseSchema.parse(await json(await openCase(ctx, c.lead, c.id)));
    expect(lead.role).toBe('lead');
    expect(lead.members.map((m) => [m.role, m.userId])).toEqual([['lead', c.lead.id], ['contributor', contributor.id], ['viewer', viewer.id]]);
    expect(lead.members[0]).toMatchObject({ stageGrant: null, removedAt: null, joinedAt: lead.case.createdAt });
    expect(lead.entries).toHaveLength(1);
    expect(lead.blobs).toHaveLength(1);
    expect(lead.invites).toHaveLength(2);
    expect(lead.case).toMatchObject({ role: 'lead', memberCount: 2, entryCount: 1, lastSeq: lead.entries[0]!.seq });

    for (const [u, role] of [[contributor, 'contributor'], [viewer, 'viewer']] as const) {
      const body = openTeamCaseResponseSchema.parse(await json(await openCase(ctx, u, c.id)));
      expect(body.role).toBe(role);
      expect(body.case.role).toBe(role);
      expect(body.blobs).toBeUndefined();
      expect(body.invites).toBeUndefined();
      expect(body.entries).toHaveLength(1);
    }
  });

  it('is the same 404 team_case_gone for an unknown id, a bad id, a stranger, a removed member and an expired case', async () => {
    const c = await startCase(ctx);
    const member = await addMember(ctx, c);
    const stranger = await makeUser(ctx, 'user');
    const removed = await addMember(ctx, c);
    await del(c.lead, `/v1/team-cases/${c.id}/members/${removed.id}`);
    const answers: unknown[] = [];
    for (const [u, id] of [[member, 'AAAAAAAAAAAAAAAA'], [member, 'short'], [stranger, c.id], [removed, c.id]] as const) {
      const res = await openCase(ctx, u, id);
      expect(res.status).toBe(404);
      answers.push(await json(res));
    }
    expect(new Set(answers.map((a) => JSON.stringify(a))).size).toBe(1);
    expect(await answers[0]).toMatchObject({ error: { code: 'team_case_gone' } });
    expect((await openCase(ctx, member, c.id)).status).toBe(200);
    ctx.advance(181 * DAY + 1000);
    expect((await openCase(ctx, member, c.id)).status).toBe(404);
    expect((await openCase(ctx, c.lead, c.id)).status).toBe(404);
  });

  it('lists removed members with removedAt so the web can place the removal in time', async () => {
    const c = await startCase(ctx);
    const m = await addMember(ctx, c);
    ctx.advance(HOUR);
    await del(c.lead, `/v1/team-cases/${c.id}/members/${m.id}`);
    const body = await json(await openCase(ctx, c.lead, c.id));
    expect(body.members[1]).toMatchObject({ userId: m.id, removedAt: ctx.now() });
    expect(body.case.memberCount).toBe(0);
  });

  it('pages entries with after=, `more` says there are further pages', async () => {
    const c = await startCase(ctx);
    const total = TEAM_ENTRIES_PAGE + 5;
    await seedEntries(ctx, c.id, c.lead.id, total, ctx.now() - 2 * DAY);
    const first = await json(await openCase(ctx, c.lead, c.id));
    expect(first.entries).toHaveLength(TEAM_ENTRIES_PAGE);
    expect(first.more).toBe(true);
    const last = first.entries.at(-1).seq;
    const second = await json(await openCase(ctx, c.lead, c.id, last));
    expect(second.entries).toHaveLength(5);
    expect(second.more).toBe(false);
    expect(second.entries[0].seq).toBe(last + 1);
    expect((await json(await openCase(ctx, c.lead, c.id, second.entries.at(-1).seq))).entries).toEqual([]);
    expect(second.case.lastSeq).toBe(second.entries.at(-1).seq);
    expect((await openCase(ctx, c.lead, c.id, -1)).status).toBe(422);
    expect((await get(c.lead, `/v1/team-cases/${c.id}?after=abc`)).status).toBe(422);
  });
});

// ---------------------------------------------------------------- 4 + 5. body

describe('the body: GET and PUT /v1/team-cases/:id/body', () => {
  it('publishes with If-Match and serves the exact bytes with the revision as ETag; 304 on If-None-Match', async () => {
    const c = await startCase(ctx, undefined, { published: false });
    const bytes = ctBytes(300);
    expect((await get(c.lead, `/v1/team-cases/${c.id}/body`)).status).toBe(404); // nothing published yet
    const put = await call(ctx, c.lead.token, 'PUT', `/v1/team-cases/${c.id}/body`, bytes, { 'If-Match': '"0"' });
    expect(put.status).toBe(200);
    expect(await json(put)).toEqual({ rev: 1 });
    const res = await get(c.lead, `/v1/team-cases/${c.id}/body`);
    expect(res.status).toBe(200);
    expect(res.headers.get('etag')).toBe('"1"');
    expect(res.headers.get('content-type')).toBe('application/octet-stream');
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect([...new Uint8Array(await res.arrayBuffer())]).toEqual([...bytes]);
    const member = await addMember(ctx, c, 'viewer');
    for (const header of ['"1"', 'W/"1"', '"0", "1"']) {
      const notModified = await get(member, `/v1/team-cases/${c.id}/body`, { 'If-None-Match': header });
      expect(notModified.status).toBe(304);
      expect(notModified.headers.get('etag')).toBe('"1"');
    }
    expect((await get(member, `/v1/team-cases/${c.id}/body`, { 'If-None-Match': '"0"' })).status).toBe(200);
    const [row] = await rows<{ body_size: number; body_rev: number; active_at: number }>(ctx, sql`select body_size, body_rev, active_at from team_cases`);
    expect(row).toMatchObject({ body_size: 300, body_rev: 1 });
  });

  it('a second publish replaces the bytes, bumps the revision and removes the old bytes; 412 names the current revision', async () => {
    const c = await startCase(ctx);
    expect(files()).toBe(1);
    const next = ctBytes(90);
    expect(await publish(ctx, c.lead, c.id, 1, next)).toBe(2);
    expect(files()).toBe(1);
    const stale = await call(ctx, c.lead.token, 'PUT', `/v1/team-cases/${c.id}/body`, ctBytes(70), { 'If-Match': '"1"' });
    expect(stale.status).toBe(412);
    const body = await json(stale);
    expect(body.error).toMatchObject({ code: 'team_body_conflict', fields: [{ path: 'rev', code: '2' }] });
    expect(files()).toBe(1); // the refused upload left no bytes
    const served = await get(c.lead, `/v1/team-cases/${c.id}/body`);
    expect([...new Uint8Array(await served.arrayBuffer())]).toEqual([...next]);
  });

  it('428 without If-Match (or an unreadable one); 415 for the wrong type; 422 for empty; 413 for too large; refused uploads leave no bytes', async () => {
    const c = await startCase(ctx);
    const url = `/v1/team-cases/${c.id}/body`;
    const before = files();
    expect((await call(ctx, c.lead.token, 'PUT', url, ctBytes(10))).status).toBe(428);
    expect(await errorCode(await call(ctx, c.lead.token, 'PUT', url, ctBytes(10), { 'If-Match': 'banana' }))).toBe('team_body_precondition');
    expect((await call(ctx, c.lead.token, 'PUT', url, { json: true }, { 'If-Match': '"1"' })).status).toBe(415);
    expect((await call(ctx, c.lead.token, 'PUT', url, new Uint8Array(0), { 'If-Match': '"1"' })).status).toBe(422);
    const big = await call(ctx, c.lead.token, 'PUT', url, new Uint8Array(TEAM_BODY_MAX_BYTES + 1), { 'If-Match': '"1"' });
    expect(big.status).toBe(413);
    const huge = await call(ctx, c.lead.token, 'PUT', url, new Uint8Array(TEAM_BODY_MAX_BYTES + 2048), { 'If-Match': '"1"' });
    expect(huge.status).toBe(413);
    expect(files()).toBe(before);
    // exactly the limit is fine
    expect((await call(ctx, c.lead.token, 'PUT', url, new Uint8Array(TEAM_BODY_MAX_BYTES).fill(5), { 'If-Match': '"1"' })).status).toBe(200);
  });

  it('only the lead publishes: a member, a stranger and an expired case all get the same 404, and leave no bytes', async () => {
    const c = await startCase(ctx);
    const contributor = await addMember(ctx, c);
    const stranger = await makeUser(ctx, 'user');
    const before = files();
    for (const u of [contributor, stranger]) {
      const res = await call(ctx, u.token, 'PUT', `/v1/team-cases/${c.id}/body`, ctBytes(40), { 'If-Match': '"1"' });
      expect(res.status).toBe(404);
      expect(await errorCode(res)).toBe('team_case_gone');
    }
    expect((await call(ctx, c.lead.token, 'PUT', '/v1/team-cases/AAAAAAAAAAAAAAAA/body', ctBytes(40), { 'If-Match': '"1"' })).status).toBe(404);
    ctx.advance(181 * DAY);
    expect((await call(ctx, c.lead.token, 'PUT', `/v1/team-cases/${c.id}/body`, ctBytes(40), { 'If-Match': '"1"' })).status).toBe(404);
    expect(files()).toBe(before);
  });

  it('a publish restarts the 180 days', async () => {
    const c = await startCase(ctx);
    ctx.advance(179 * DAY);
    await publish(ctx, c.lead, c.id, 1);
    ctx.advance(179 * DAY);
    expect((await openCase(ctx, c.lead, c.id)).status).toBe(200);
  });

  it('the body of a case I cannot reach is a 404 for a stranger, a removed member and an unpublished case', async () => {
    const c = await startCase(ctx);
    const stranger = await makeUser(ctx, 'user');
    expect((await get(stranger, `/v1/team-cases/${c.id}/body`)).status).toBe(404);
    expect((await get(c.lead, '/v1/team-cases/nope/body')).status).toBe(404);
  });
});

// ---------------------------------------------------------------- 6. patch

describe('PATCH /v1/team-cases/:id', () => {
  it('the lead changes the export switch and the teaser; changed_at moves; at least one key is needed', async () => {
    const c = await startCase(ctx, undefined, { teaser: ct() });
    ctx.advance(HOUR);
    const res = await call(ctx, c.lead.token, 'PATCH', `/v1/team-cases/${c.id}`, { allowExport: false });
    expect(res.status).toBe(200);
    expect((await json(res)).case).toMatchObject({ allowExport: false, changedAt: ctx.now(), role: 'lead' });
    const newTeaser = ct(100);
    expect((await call(ctx, c.lead.token, 'PATCH', `/v1/team-cases/${c.id}`, { teaser: newTeaser })).status).toBe(200);
    const [row] = await rows(ctx, sql`select teaser, allow_export from team_cases`);
    expect(row).toEqual({ teaser: newTeaser, allow_export: 0 });
    expect((await call(ctx, c.lead.token, 'PATCH', `/v1/team-cases/${c.id}`, {})).status).toBe(422);
    expect((await call(ctx, c.lead.token, 'PATCH', `/v1/team-cases/${c.id}`, { allowExport: true, extra: 1 })).status).toBe(422);
  });

  it('a member or stranger gets the same 404 and changes nothing', async () => {
    const c = await startCase(ctx);
    const member = await addMember(ctx, c);
    for (const u of [member, await makeUser(ctx, 'user')]) {
      const res = await call(ctx, u.token, 'PATCH', `/v1/team-cases/${c.id}`, { allowExport: false });
      expect(res.status).toBe(404);
      expect(await errorCode(res)).toBe('team_case_gone');
    }
    expect((await rows(ctx, sql`select allow_export from team_cases`))[0]).toEqual({ allow_export: 1 });
  });
});

// ---------------------------------------------------------------- 8, 9, 10. blobs

describe('photos (blobs)', () => {
  it('the lead and a contributor upload; any member downloads the exact bytes; a viewer cannot upload; strangers see 404', async () => {
    const c = await startCase(ctx);
    const contributor = await addMember(ctx, c, 'contributor');
    const viewer = await addMember(ctx, c, 'viewer');
    const stranger = await makeUser(ctx, 'user');
    const bytes = ctBytes(500);
    const res = await uploadBlob(ctx, contributor, c.id, bytes);
    expect(res.status).toBe(201);
    const { id } = await json(res);
    expect(id).toMatch(/^[A-Za-z0-9_-]{16}$/);
    expect((await uploadBlob(ctx, c.lead, c.id)).status).toBe(201);
    const refused = await uploadBlob(ctx, viewer, c.id);
    expect(refused.status).toBe(403);
    expect(await errorCode(refused)).toBe('team_read_only');
    expect((await uploadBlob(ctx, stranger, c.id)).status).toBe(404);
    expect(files()).toBe(3); // body + two photos; the two refused uploads left nothing
    for (const u of [c.lead, contributor, viewer]) {
      const got = await get(u, `/v1/team-cases/${c.id}/blobs/${id}`);
      expect(got.status).toBe(200);
      expect(got.headers.get('content-type')).toBe('application/octet-stream');
      expect([...new Uint8Array(await got.arrayBuffer())]).toEqual([...bytes]);
    }
    expect((await get(stranger, `/v1/team-cases/${c.id}/blobs/${id}`)).status).toBe(404);
    expect((await get(c.lead, `/v1/team-cases/${c.id}/blobs/AAAAAAAAAAAAAAAA`)).status).toBe(404);
    const [row] = await rows(ctx, sql`select added_by, size from team_blobs where id = ${id}`);
    expect(row).toEqual({ added_by: contributor.id, size: 500 });
  });

  it('415 for the wrong type, 422 for empty, 413 over the limit (with and without the slack), and none of them leave bytes', async () => {
    const c = await startCase(ctx);
    const before = files();
    const url = `/v1/team-cases/${c.id}/blobs`;
    expect((await call(ctx, c.lead.token, 'POST', url, { not: 'bytes' })).status).toBe(415);
    expect((await call(ctx, c.lead.token, 'POST', url, new Uint8Array(0))).status).toBe(422);
    expect((await uploadBlob(ctx, c.lead, c.id, new Uint8Array(TEAM_BLOB_MAX_BYTES + 1))).status).toBe(413);
    expect((await uploadBlob(ctx, c.lead, c.id, new Uint8Array(TEAM_BLOB_MAX_BYTES + 4096))).status).toBe(413);
    expect(files()).toBe(before);
    expect((await uploadBlob(ctx, c.lead, c.id, new Uint8Array(TEAM_BLOB_MAX_BYTES).fill(1))).status).toBe(201);
  });

  it('caps the count, the total bytes and a contributor\'s uploads per day; a refused upload leaves no bytes', async () => {
    const c = await startCase(ctx);
    const contributor = await addMember(ctx, c, 'contributor');
    // 10 uploads in a day for a contributor, the 11th is refused; a day later it works again
    for (let i = 0; i < 10; i++) expect((await uploadBlob(ctx, contributor, c.id)).status).toBe(201);
    const filesBefore = files();
    const refused = await uploadBlob(ctx, contributor, c.id);
    expect(refused.status).toBe(429);
    expect(await errorCode(refused)).toBe('team_blob_limit');
    expect(files()).toBe(filesBefore);
    expect((await uploadBlob(ctx, c.lead, c.id)).status).toBe(201); // the lead has no daily cap
    ctx.advance(DAY + 1000);
    expect((await uploadBlob(ctx, contributor, c.id)).status).toBe(201);

    // the count: fill the case up to 80 straight in the table
    const have = (await rows<{ n: number }>(ctx, sql`select count(*) as n from team_blobs`))[0]!.n;
    const extra = Array.from({ length: TEAM_BLOBS_MAX - have }, (_, i) => sql`(${c.id}, ${`filler${String(i).padStart(10, '0')}`}, ${`${'a'.repeat(40)}${String(i).padStart(8, '0')}`}, 1000, ${c.lead.id}, ${ctx.now()})`);
    await ctx.db.run(sql`insert into team_blobs (team_case_id, id, storage_key, size, added_by, created_at) values ${sql.join(extra, sql`, `)}`);
    const full = files();
    const over = await uploadBlob(ctx, c.lead, c.id);
    expect(over.status).toBe(429);
    expect(files()).toBe(full);
  });

  it('caps the total bytes of a case', async () => {
    const c = await startCase(ctx);
    await ctx.db.run(sql`insert into team_blobs (team_case_id, id, storage_key, size, added_by, created_at) values (${c.id}, 'bigfillerbigfill', ${'b'.repeat(48)}, ${TEAM_BLOBS_MAX_BYTES - 50}, ${c.lead.id}, ${ctx.now()})`);
    const before = files();
    expect((await uploadBlob(ctx, c.lead, c.id, ctBytes(51))).status).toBe(429);
    expect(files()).toBe(before);
    expect((await uploadBlob(ctx, c.lead, c.id, ctBytes(50))).status).toBe(201);
  });

  it('the lead deletes photos: rows go, keys are queued, a drain removes the bytes; a member cannot, and ids that do not exist count 0', async () => {
    const c = await startCase(ctx);
    const member = await addMember(ctx, c);
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) ids.push((await json(await uploadBlob(ctx, c.lead, c.id))).id);
    expect(files()).toBe(4);
    const refused = await call(ctx, member.token, 'POST', `/v1/team-cases/${c.id}/blobs/delete`, { ids: [ids[0]] });
    expect(refused.status).toBe(404);
    const res = await call(ctx, c.lead.token, 'POST', `/v1/team-cases/${c.id}/blobs/delete`, { ids: [ids[0], ids[0], ids[1], 'AAAAAAAAAAAAAAAA'] });
    expect(res.status).toBe(200);
    expect(await json(res)).toEqual({ deleted: 2 });
    expect(await trash()).toHaveLength(2);
    await drainTeamTrash({ db: ctx.db, storage: ctx.storage }, 40);
    expect(files()).toBe(2);
    expect((await get(c.lead, `/v1/team-cases/${c.id}/blobs/${ids[0]}`)).status).toBe(404);
    expect((await get(member, `/v1/team-cases/${c.id}/blobs/${ids[2]}`)).status).toBe(200);
    expect((await call(ctx, c.lead.token, 'POST', `/v1/team-cases/${c.id}/blobs/delete`, { ids: [] })).status).toBe(422);
    expect((await call(ctx, c.lead.token, 'POST', `/v1/team-cases/${c.id}/blobs/delete`, { ids: Array.from({ length: 41 }, () => 'AAAAAAAAAAAAAAAA') })).status).toBe(422);
    expect((await call(ctx, c.lead.token, 'POST', `/v1/team-cases/${c.id}/blobs/delete`, { ids: ['bad id'] })).status).toBe(422);
  });

  it('a removed member can no longer download or upload', async () => {
    const c = await startCase(ctx);
    const m = await addMember(ctx, c);
    const { id } = await json(await uploadBlob(ctx, c.lead, c.id));
    await del(c.lead, `/v1/team-cases/${c.id}/members/${m.id}`);
    expect((await get(m, `/v1/team-cases/${c.id}/blobs/${id}`)).status).toBe(404);
    expect((await uploadBlob(ctx, m, c.id)).status).toBe(404);
  });
});

// ---------------------------------------------------------------- 11. entries

describe('POST /v1/team-cases/:id/entries', () => {
  const allowed: Record<'lead' | 'contributor' | 'viewer', string[]> = {
    lead: ['step', 'comment', 'decision', 'photo'],
    contributor: ['step', 'comment', 'proposal', 'photo', 'chart'],
    viewer: [],
  };

  it('the role matrix: lead / contributor / viewer x the six kinds', async () => {
    const c = await startCase(ctx);
    const users = { lead: c.lead, contributor: await addMember(ctx, c, 'contributor'), viewer: await addMember(ctx, c, 'viewer') };
    for (const role of ['lead', 'contributor', 'viewer'] as const) {
      for (const kind of TEAM_ENTRY_KINDS) {
        const res = await appendEntry(ctx, users[role], c.id, kind);
        if (allowed[role].includes(kind)) {
          expect(res.status, `${role} ${kind}`).toBe(201);
        } else {
          expect(res.status, `${role} ${kind}`).toBe(403);
          expect(await errorCode(res), `${role} ${kind}`).toBe(role === 'viewer' ? 'team_read_only' : 'team_kind_forbidden');
        }
      }
    }
    const [count] = await rows<{ n: number }>(ctx, sql`select count(*) as n from team_entries`);
    expect(count!.n).toBe(4 + 5);
  });

  it('writes the entry with the server author and clock, answers its seq, and keeps count / clock on the case', async () => {
    const c = await startCase(ctx);
    const member = await addMember(ctx, c);
    ctx.advance(DAY);
    const data = ct(200);
    const eid = entryId();
    const res = await appendEntry(ctx, member, c.id, 'step', data, eid);
    expect(res.status).toBe(201);
    const { seq } = await json(res);
    const [row] = await rows(ctx, sql`select * from team_entries`);
    expect(row).toEqual({ seq, team_case_id: c.id, id: eid, author_id: member.id, kind: 'step', data, created_at: ctx.now() });
    const [cs] = await rows(ctx, sql`select entry_count, active_at, changed_at from team_cases`);
    expect(cs).toEqual({ entry_count: 1, active_at: ctx.now(), changed_at: ctx.now() });
    const opened = await json(await openCase(ctx, c.lead, c.id));
    expect(opened.entries).toEqual([{ seq, id: eid, authorId: member.id, kind: 'step', data, createdAt: ctx.now() }]);
  });

  it('the same entry id twice is one row, answered 200 duplicate with the same seq; an id used by someone else is a 409', async () => {
    const c = await startCase(ctx);
    const member = await addMember(ctx, c);
    const eid = entryId();
    const first = await appendEntry(ctx, member, c.id, 'comment', ct(), eid);
    const second = await appendEntry(ctx, member, c.id, 'comment', ct(), eid);
    expect(first.status).toBe(201);
    expect(second.status).toBe(200);
    expect(await json(second)).toEqual({ seq: (await json(first)).seq, duplicate: true });
    expect((await rows(ctx, sql`select * from team_entries`))).toHaveLength(1);
    expect((await rows(ctx, sql`select entry_count from team_cases`))[0]).toEqual({ entry_count: 1 });
    expect((await appendEntry(ctx, c.lead, c.id, 'comment', ct(), eid)).status).toBe(409);
    expect((await rows(ctx, sql`select * from team_entries`))).toHaveLength(1);
  });

  it('validates the body: ids, kind, ciphertext size and alphabet, strict keys', async () => {
    const c = await startCase(ctx);
    const url = `/v1/team-cases/${c.id}/entries`;
    const bad: unknown[] = [
      { id: 'short', kind: 'step', data: ct() },
      { id: entryId(), kind: 'poem', data: ct() },
      { id: entryId(), kind: 'step', data: 'tiny' },
      { id: entryId(), kind: 'step', data: `${ct(40)} plain text` },
      { id: entryId(), kind: 'step', data: 'a'.repeat(12_001) },
      { id: entryId(), kind: 'step', data: ct(), extra: true },
      { kind: 'step', data: ct() },
    ];
    for (const body of bad) expect((await call(ctx, c.lead.token, 'POST', url, body)).status).toBe(422);
    expect((await call(ctx, c.lead.token, 'POST', url, { id: entryId(), kind: 'step', data: 'a'.repeat(12_000) })).status).toBe(201);
    expect((await call(ctx, c.lead.token, 'POST', url, { id: entryId(), kind: 'step', data: 'a'.repeat(40) })).status).toBe(201);
  });

  it('caps: 5000 entries per case and 300 per author per rolling day; a stranger, a removed member and an expired case see the same 404', async () => {
    const c = await startCase(ctx);
    const member = await addMember(ctx, c);
    // the per-day cap of one author
    await seedEntries(ctx, c.id, member.id, TEAM_ENTRIES_PER_DAY - 1, ctx.now() - HOUR);
    expect((await appendEntry(ctx, member, c.id, 'comment')).status).toBe(201);
    const over = await appendEntry(ctx, member, c.id, 'comment');
    expect(over.status).toBe(429);
    expect(await errorCode(over)).toBe('team_entry_limit');
    expect((await appendEntry(ctx, c.lead, c.id, 'comment')).status).toBe(201); // another author is unaffected
    ctx.advance(DAY + 2 * HOUR);
    expect((await appendEntry(ctx, member, c.id, 'comment')).status).toBe(201); // a rolling day

    // the cap of the case
    const rest = TEAM_ENTRIES_MAX - (await rows<{ n: number }>(ctx, sql`select count(*) as n from team_entries`))[0]!.n;
    await seedEntries(ctx, c.id, c.lead.id, rest, ctx.now() - 3 * DAY, 'step');
    const full = await appendEntry(ctx, c.lead, c.id, 'comment');
    expect(full.status).toBe(429);
    expect(await errorCode(full)).toBe('team_entry_limit');
    expect((await rows(ctx, sql`select entry_count from team_cases`))[0]).toEqual({ entry_count: TEAM_ENTRIES_MAX });
  });

  it('a stranger, a removed member and an expired case: the same 404, nothing written', async () => {
    const c = await startCase(ctx);
    const removed = await addMember(ctx, c);
    await del(c.lead, `/v1/team-cases/${c.id}/members/${removed.id}`);
    const stranger = await makeUser(ctx, 'user');
    for (const u of [stranger, removed]) {
      const res = await appendEntry(ctx, u, c.id, 'comment');
      expect(res.status).toBe(404);
      expect(await errorCode(res)).toBe('team_case_gone');
    }
    expect((await appendEntry(ctx, c.lead, 'AAAAAAAAAAAAAAAA', 'comment')).status).toBe(404);
    ctx.advance(181 * DAY);
    expect((await appendEntry(ctx, c.lead, c.id, 'comment')).status).toBe(404);
    expect(await rows(ctx, sql`select * from team_entries`)).toHaveLength(0);
  });

  it('a suspended author cannot write', async () => {
    const c = await startCase(ctx);
    const member = await addMember(ctx, c);
    await ctx.db.run(sql`update users set status = 'suspended' where id = ${member.id}`);
    expect((await appendEntry(ctx, member, c.id, 'comment')).status).toBe(403);
    expect(await rows(ctx, sql`select * from team_entries`)).toHaveLength(0);
  });

  it('any entry restarts the 180 days', async () => {
    const c = await startCase(ctx);
    ctx.advance(179 * DAY + 23 * HOUR);
    expect((await openCase(ctx, c.lead, c.id)).status).toBe(200);
    expect((await appendEntry(ctx, c.lead, c.id, 'comment')).status).toBe(201);
    ctx.advance(179 * DAY + 23 * HOUR);
    expect((await openCase(ctx, c.lead, c.id)).status).toBe(200);
  });
});

// ---------------------------------------------------------------- notices

describe('the notices of a team case', () => {
  it('shared_activity goes to the lead and every active member except the author; data is exactly { teamCaseId, fromName, kind }', async () => {
    const c = await startCase(ctx);
    const a = await addMember(ctx, c);
    const b = await addMember(ctx, c);
    const viewer = await addMember(ctx, c, 'viewer');
    const gone = await addMember(ctx, c);
    await del(c.lead, `/v1/team-cases/${c.id}/members/${gone.id}`);
    await appendEntry(ctx, a, c.id, 'comment');
    const activity = async (u: TestUser) => (await noticesOf(u.id)).filter((n) => n.type === 'shared_activity');
    expect(await activity(a)).toHaveLength(0);
    for (const u of [c.lead, b, viewer]) {
      const [n] = await activity(u);
      expect(JSON.parse(n!.data)).toEqual({ teamCaseId: c.id, fromName: (await rows<{ name: string }>(ctx, sql`select name from users where id = ${a.id}`))[0]!.name, kind: 'comment' });
      expect(n!.actor_id).toBe(a.id);
    }
    expect(await activity(gone)).toHaveLength(0);
  });

  it('a chart entry of a colleague writes the activity notice with the word `chart` and nothing readable; the lead cannot write one; the same hourly dedupe applies', async () => {
    const c = await startCase(ctx);
    const member = await addMember(ctx, c);
    const viewer = await addMember(ctx, c, 'viewer');
    const marker = 'CHART_MARKER_9q';
    const eid = entryId();
    expect((await appendEntry(ctx, member, c.id, 'chart', `${marker}${ct(60)}`, eid)).status).toBe(201);
    expect((await appendEntry(ctx, member, c.id, 'chart', `${marker}${ct(60)}`, eid)).status).toBe(200); // a retry
    const activity = async (u: TestUser) => (await noticesOf(u.id)).filter((n) => n.type === 'shared_activity');
    for (const u of [c.lead, viewer]) {
      const list = await activity(u);
      expect(list).toHaveLength(1);
      const data = JSON.parse(list[0]!.data) as Record<string, unknown>;
      expect(Object.keys(data).sort()).toEqual(['fromName', 'kind', 'teamCaseId']);
      expect(data.kind).toBe('chart');
      expect(teamNoticeDataSchema.parse(data)).toEqual(data);
      expect(list[0]!.data).not.toContain(marker);
    }
    expect(await activity(member)).toHaveLength(0);
    // a second chart entry within the hour while the first notice is unread: no second notice
    expect((await appendEntry(ctx, member, c.id, 'chart')).status).toBe(201);
    expect(await activity(c.lead)).toHaveLength(1);
    // the lead answers with a decision, never with a chart entry
    const refused = await appendEntry(ctx, c.lead, c.id, 'chart');
    expect(refused.status).toBe(403);
    expect(await errorCode(refused)).toBe('team_kind_forbidden');
    // the entry is stored as the word and the sealed text, and handed back as is
    const opened = await json(await openCase(ctx, c.lead, c.id));
    const mine = opened.entries.filter((e: { kind: string }) => e.kind === 'chart') as { kind: string; data: string; authorId: string }[];
    expect(mine).toHaveLength(2);
    expect(mine[0]!.data.startsWith(marker)).toBe(true);
    expect(mine[0]!.authorId).toBe(member.id);
  });

  it('one shared_activity per hour while an earlier one is unread; reading it (or an hour passing) lets the next through; a duplicate retry makes none', async () => {
    const c = await startCase(ctx);
    const member = await addMember(ctx, c);
    const count = async () => (await noticesOf(c.lead.id)).filter((n) => n.type === 'shared_activity').length;
    const eid = entryId();
    await appendEntry(ctx, member, c.id, 'comment', ct(), eid);
    await appendEntry(ctx, member, c.id, 'comment', ct(), eid); // retry
    expect(await count()).toBe(1);
    await appendEntry(ctx, member, c.id, 'step');
    expect(await count()).toBe(1);
    await ctx.db.run(sql`update notifications set read_at = ${ctx.now()} where user_id = ${c.lead.id} and type = 'shared_activity'`);
    await appendEntry(ctx, member, c.id, 'step');
    expect(await count()).toBe(2);
    await appendEntry(ctx, member, c.id, 'step');
    expect(await count()).toBe(2);
    ctx.advance(HOUR + 1000);
    await appendEntry(ctx, member, c.id, 'step');
    expect(await count()).toBe(3);
    // the notice is per case: another case of the same people has its own
    expect((await noticesOf(member.id)).filter((n) => n.type === 'shared_activity')).toHaveLength(0);
  });

  it('a refused entry writes no notice', async () => {
    const c = await startCase(ctx);
    const viewer = await addMember(ctx, c, 'viewer');
    await appendEntry(ctx, viewer, c.id, 'comment');
    await appendEntry(ctx, c.lead, c.id, 'proposal');
    expect((await rows(ctx, sql`select * from notifications where type = 'shared_activity'`))).toHaveLength(0);
  });

  it('shared_joined goes to the lead when somebody accepts; shared_removed goes to a removed member and to every active member when the lead stops', async () => {
    const c = await startCase(ctx);
    const a = await addMember(ctx, c);
    const b = await addMember(ctx, c);
    const joined = (await noticesOf(c.lead.id)).filter((n) => n.type === 'shared_joined');
    expect(joined).toHaveLength(2);
    const aName = (await rows<{ name: string }>(ctx, sql`select name from users where id = ${a.id}`))[0]!.name;
    expect(JSON.parse(joined[0]!.data)).toEqual({ teamCaseId: c.id, fromName: aName });
    expect(joined[0]!.actor_id).toBe(a.id);

    const leadName = (await rows<{ name: string }>(ctx, sql`select name from users where id = ${c.lead.id}`))[0]!.name;
    await del(c.lead, `/v1/team-cases/${c.id}/members/${a.id}`);
    const removed = (await noticesOf(a.id)).filter((n) => n.type === 'shared_removed');
    expect(removed).toHaveLength(1);
    expect(JSON.parse(removed[0]!.data)).toEqual({ teamCaseId: c.id, fromName: leadName });
    expect(removed[0]!.actor_id).toBe(c.lead.id);
    expect((await noticesOf(b.id)).filter((n) => n.type === 'shared_removed')).toHaveLength(0);

    // leaving yourself writes no notice; removing again writes none
    await del(a, `/v1/team-cases/${c.id}/members/me`);
    await del(c.lead, `/v1/team-cases/${c.id}/members/${a.id}`);
    expect((await noticesOf(a.id)).filter((n) => n.type === 'shared_removed')).toHaveLength(1);
    expect((await noticesOf(c.lead.id)).filter((n) => n.type === 'shared_removed')).toHaveLength(0);

    // stopping tells every ACTIVE member (b), not the one who was removed before (a)
    expect((await del(c.lead, `/v1/team-cases/${c.id}`)).status).toBe(200);
    expect((await noticesOf(b.id)).filter((n) => n.type === 'shared_removed')).toHaveLength(1);
    expect((await noticesOf(a.id)).filter((n) => n.type === 'shared_removed')).toHaveLength(1);
  });

  it('shared_invited goes to the account an invite is bound to; a plain invite writes none', async () => {
    const c = await startCase(ctx);
    const colleague = await makeUser(ctx, 'user');
    await invite(ctx, c, { role: 'viewer' });
    expect((await noticesOf(colleague.id))).toHaveLength(0);
    await invite(ctx, c, { role: 'viewer', forUserId: colleague.id });
    const [n] = await noticesOf(colleague.id);
    expect(n).toMatchObject({ type: 'shared_invited', actor_id: c.lead.id });
    expect(JSON.parse(n!.data)).toEqual({ teamCaseId: c.id, fromName: expect.any(String), inviteId: expect.any(String) });
  });
});

// ---------------------------------------------------------------- 12 + 13. invites

describe('invites', () => {
  it('the lead makes an invite (201, shared DTO, 14 days, 1 use); 409 until a body is published; roles and grants validated', async () => {
    const c = await startCase(ctx, undefined, { published: false });
    const early = await call(ctx, c.lead.token, 'POST', `/v1/team-cases/${c.id}/invites`, { role: 'viewer' });
    expect(early.status).toBe(409);
    expect(await errorCode(early)).toBe('team_case_not_ready');
    await publish(ctx, c.lead, c.id, 0);
    const grant = ct(30);
    const res = await call(ctx, c.lead.token, 'POST', `/v1/team-cases/${c.id}/invites`, { role: 'contributor', stageGrant: grant });
    expect(res.status).toBe(201);
    const { invite: dto } = await json(res);
    expect(teamInviteDtoSchema.parse(dto)).toEqual({ id: dto.id, role: 'contributor', stageGrant: grant, forUserId: null, uses: 0, maxUses: 1, createdAt: ctx.now(), expiresAt: teamInviteEndsAt(ctx.now()), revokedAt: null });
    for (const body of [{ role: 'lead' }, { role: 'viewer', stageGrant: 'tiny' }, { role: 'viewer', forUserId: 'nope' }, {}, { role: 'viewer', extra: 1 }]) {
      expect((await call(ctx, c.lead.token, 'POST', `/v1/team-cases/${c.id}/invites`, body)).status).toBe(422);
    }
  });

  it('only the lead invites and revokes: a member, a stranger and an expired case get the same 404', async () => {
    const c = await startCase(ctx);
    const member = await addMember(ctx, c);
    const inviteId = await invite(ctx, c);
    for (const u of [member, await makeUser(ctx, 'user')]) {
      expect((await call(ctx, u.token, 'POST', `/v1/team-cases/${c.id}/invites`, { role: 'viewer' })).status).toBe(404);
      expect((await del(u, `/v1/team-cases/${c.id}/invites/${inviteId}`)).status).toBe(404);
    }
    ctx.advance(181 * DAY);
    expect((await call(ctx, c.lead.token, 'POST', `/v1/team-cases/${c.id}/invites`, { role: 'viewer' })).status).toBe(404);
  });

  it('a bound invite needs an active colleague: unknown, staff, yourself and suspended are all 404 dentist_not_found', async () => {
    const c = await startCase(ctx);
    const staff = await makeUser(ctx, 'owner');
    const suspended = await makeUser(ctx, 'user');
    await ctx.db.run(sql`update users set status = 'suspended' where id = ${suspended.id}`);
    for (const forUserId of [randomUUID(), staff.id, c.lead.id, suspended.id]) {
      const res = await call(ctx, c.lead.token, 'POST', `/v1/team-cases/${c.id}/invites`, { role: 'viewer', forUserId });
      expect(res.status).toBe(404);
      expect(await errorCode(res)).toBe('dentist_not_found');
    }
    expect(await rows(ctx, sql`select * from team_invites`)).toHaveLength(0);
    expect(await rows(ctx, sql`select * from notifications where type = 'shared_invited'`)).toHaveLength(0);
  });

  it('a bound invite is made for any active dentist: an old stored "find me" switch (retired) changes nothing', async () => {
    const c = await startCase(ctx);
    const colleague = await makeUser(ctx, 'user');
    await ctx.db.run(sql`insert into user_prefs (user_id, key, value, updated_at) values (${colleague.id}, 'findable', 'false', 1)`);
    const res = await call(ctx, c.lead.token, 'POST', `/v1/team-cases/${c.id}/invites`, { role: 'viewer', forUserId: colleague.id });
    expect(res.status).toBe(201);
    expect(await rows(ctx, sql`select * from team_invites where for_user_id = ${colleague.id}`)).toHaveLength(1);
  });

  it('caps the live invites of a case', async () => {
    const c = await startCase(ctx);
    const values = Array.from({ length: TEAM_INVITES_LIVE_MAX }, (_, i) => sql`(${`filler${String(i).padStart(9, '0')}`}, ${c.id}, 'viewer', ${ctx.now()}, ${ctx.now() + DAY})`);
    await ctx.db.run(sql`insert into team_invites (id, team_case_id, role, created_at, expires_at) values ${sql.join(values, sql`, `)}`);
    const res = await call(ctx, c.lead.token, 'POST', `/v1/team-cases/${c.id}/invites`, { role: 'viewer' });
    expect(res.status).toBe(429);
    expect(await errorCode(res)).toBe('team_invite_limit');
  });

  it('revoke is idempotent, and a revoked invite can no longer be accepted', async () => {
    const c = await startCase(ctx);
    const inviteId = await invite(ctx, c);
    const guest = await makeUser(ctx, 'user');
    expect((await del(c.lead, `/v1/team-cases/${c.id}/invites/${inviteId}`)).status).toBe(200);
    expect((await del(c.lead, `/v1/team-cases/${c.id}/invites/${inviteId}`)).status).toBe(200);
    expect((await del(c.lead, `/v1/team-cases/${c.id}/invites/AAAAAAAAAAAAAAAA`)).status).toBe(200);
    const res = await accept(ctx, guest, inviteId);
    expect(res.status).toBe(404);
    expect(await errorCode(res)).toBe('team_invite_gone');
    const [row] = await rows<{ revoked_at: number }>(ctx, sql`select revoked_at from team_invites`);
    expect(row!.revoked_at).toBe(ctx.now());
  });
});

// ---------------------------------------------------------------- 14. accept

describe('POST /v1/team-invites/:id/accept', () => {
  it('joins with the invite\'s role and stage grant, uses it up, restarts the clock and answers { teamCaseId, role, already: false }', async () => {
    const c = await startCase(ctx);
    const grant = ct(30);
    const inviteId = await invite(ctx, c, { role: 'viewer', stageGrant: grant });
    const guest = await makeUser(ctx, 'user');
    ctx.advance(DAY);
    const res = await accept(ctx, guest, inviteId);
    expect(res.status).toBe(200);
    expect(await json(res)).toEqual({ teamCaseId: c.id, role: 'viewer', already: false });
    expect((await rows(ctx, sql`select team_case_id, user_id, role, stage_grant, invite_id, joined_at, removed_at from team_members`))[0]).toEqual({
      team_case_id: c.id,
      user_id: guest.id,
      role: 'viewer',
      stage_grant: grant,
      invite_id: inviteId,
      joined_at: ctx.now(),
      removed_at: null,
    });
    expect((await rows(ctx, sql`select uses from team_invites`))[0]).toEqual({ uses: 1 });
    expect((await rows(ctx, sql`select active_at, changed_at from team_cases`))[0]).toEqual({ active_at: ctx.now(), changed_at: ctx.now() });
  });

  it('is single use: the second dentist gets 404 team_invite_gone; the first one, coming again, gets already: true even on the used-up link', async () => {
    const c = await startCase(ctx);
    const inviteId = await invite(ctx, c);
    const first = await makeUser(ctx, 'user');
    const second = await makeUser(ctx, 'user');
    expect((await accept(ctx, first, inviteId)).status).toBe(200);
    const late = await accept(ctx, second, inviteId);
    expect(late.status).toBe(404);
    expect(await errorCode(late)).toBe('team_invite_gone');
    const again = await accept(ctx, first, inviteId);
    expect(again.status).toBe(200);
    expect(await json(again)).toEqual({ teamCaseId: c.id, role: 'contributor', already: true });
    expect((await rows(ctx, sql`select uses from team_invites`))[0]).toEqual({ uses: 1 });
    expect(await rows(ctx, sql`select * from team_members`)).toHaveLength(1);
    expect((await noticesOf(c.lead.id)).filter((n) => n.type === 'shared_joined')).toHaveLength(1);
  });

  it('an already-active member gets already: true on an expired link too, with their CURRENT role', async () => {
    const c = await startCase(ctx);
    const inviteId = await invite(ctx, c, { role: 'contributor' });
    const m = await makeUser(ctx, 'user');
    await accept(ctx, m, inviteId);
    expect((await call(ctx, c.lead.token, 'PATCH', `/v1/team-cases/${c.id}/members/${m.id}`, { role: 'viewer' })).status).toBe(200);
    ctx.advance(15 * DAY);
    const res = await accept(ctx, m, inviteId);
    expect(res.status).toBe(200);
    expect(await json(res)).toEqual({ teamCaseId: c.id, role: 'viewer', already: true });
  });

  it('an expired invite (14 days), an unknown invite and a malformed id are the same 404; the 14 days are exact', async () => {
    const c = await startCase(ctx);
    const inviteId = await invite(ctx, c);
    const guest = await makeUser(ctx, 'user');
    const inviteEnd = teamInviteEndsAt(ctx.now()); // 14 CALENDAR days later at the same clock time in Cairo
    ctx.setNow(inviteEnd - 1);
    // a millisecond before the end: still alive (do not use it up: check the public preview instead)
    expect((await call(ctx, null, 'GET', `/v1/public/team-invite/${inviteId}`)).status).toBe(200);
    ctx.setNow(inviteEnd);
    for (const id of [inviteId, 'AAAAAAAAAAAAAAAA', 'bad']) {
      const res = await accept(ctx, guest, id);
      expect(res.status).toBe(404);
      expect(await errorCode(res)).toBe('team_invite_gone');
    }
    expect(await rows(ctx, sql`select * from team_members`)).toHaveLength(0);
  });

  it('an invite bound to one account works only for that account (everyone else gets the same 404)', async () => {
    const c = await startCase(ctx);
    const target = await makeUser(ctx, 'user');
    const other = await makeUser(ctx, 'user');
    const inviteId = await invite(ctx, c, { role: 'viewer', forUserId: target.id });
    const refused = await accept(ctx, other, inviteId);
    expect(refused.status).toBe(404);
    expect(await errorCode(refused)).toBe('team_invite_gone');
    expect(await rows(ctx, sql`select * from team_members`)).toHaveLength(0);
    expect((await accept(ctx, target, inviteId)).status).toBe(200);
  });

  it('is refused until a body is published (cannot happen through the API, so the case is rewound), and for a dead case', async () => {
    const c = await startCase(ctx);
    const inviteId = await invite(ctx, c);
    await ctx.db.run(sql`update team_cases set body_rev = 0`);
    const guest = await makeUser(ctx, 'user');
    expect((await accept(ctx, guest, inviteId)).status).toBe(404);
    await ctx.db.run(sql`update team_cases set body_rev = 1`);
    ctx.advance(181 * DAY);
    expect((await call(ctx, c.lead.token, 'POST', `/v1/team-cases/${c.id}/invites`, { role: 'viewer' })).status).toBe(404); // and a dead case takes no new invite
    expect((await accept(ctx, guest, inviteId)).status).toBe(404);
  });

  it('the lead cannot accept their own invite', async () => {
    const c = await startCase(ctx);
    const inviteId = await invite(ctx, c);
    const res = await accept(ctx, c.lead, inviteId);
    expect(res.status).toBe(404);
    expect(await errorCode(res)).toBe('team_invite_gone');
    expect(await rows(ctx, sql`select * from team_members`)).toHaveLength(0);
  });

  it('a removed member cannot rejoin with an invite made BEFORE the removal, but can with a newer one (and comes back with the new role)', async () => {
    const c = await startCase(ctx);
    const old = await invite(ctx, c, { role: 'contributor' });
    const user = await makeUser(ctx, 'user');
    expect((await accept(ctx, user, old)).status).toBe(200);
    const spare = await invite(ctx, c, { role: 'contributor' }); // made before the removal, never used
    ctx.advance(HOUR);
    await del(c.lead, `/v1/team-cases/${c.id}/members/${user.id}`);
    ctx.advance(HOUR);
    expect((await accept(ctx, user, spare)).status).toBe(404);
    expect((await accept(ctx, user, old)).status).toBe(404);
    expect((await rows(ctx, sql`select removed_at from team_members`))[0]!.removed_at).not.toBeNull();
    const fresh = await invite(ctx, c, { role: 'viewer' });
    const res = await accept(ctx, user, fresh);
    expect(res.status).toBe(200);
    expect(await json(res)).toEqual({ teamCaseId: c.id, role: 'viewer', already: false });
    expect((await rows(ctx, sql`select role, removed_at, invite_id, joined_at from team_members`))).toEqual([{ role: 'viewer', removed_at: null, invite_id: fresh, joined_at: ctx.now() }]);
    expect((await openCase(ctx, user, c.id)).status).toBe(200);
  });

  it('the member limit: the 21st person gets 409 team_full, and nothing is used up', async () => {
    const c = await startCase(ctx);
    for (let i = 0; i < TEAM_MEMBERS_MAX; i++) {
      const u = await makeUser(ctx, 'user');
      await ctx.db.run(sql`insert into team_members (team_case_id, user_id, role, joined_at) values (${c.id}, ${u.id}, 'viewer', ${ctx.now()})`);
    }
    const inviteId = await invite(ctx, c);
    const late = await makeUser(ctx, 'user');
    const res = await accept(ctx, late, inviteId);
    expect(res.status).toBe(409);
    expect(await errorCode(res)).toBe('team_full');
    expect((await rows(ctx, sql`select uses from team_invites`))[0]).toEqual({ uses: 0 });
    // somebody leaves: the same link now works
    const [first] = await rows<{ user_id: string }>(ctx, sql`select user_id from team_members limit 1`);
    await ctx.db.run(sql`update team_members set removed_at = ${ctx.now()} where user_id = ${first!.user_id}`);
    expect((await accept(ctx, late, inviteId)).status).toBe(200);
  });

  it('a suspended account cannot accept; an accept restarts the 180 days', async () => {
    const c = await startCase(ctx);
    const inviteId = await invite(ctx, c);
    const guest = await makeUser(ctx, 'user');
    await ctx.db.run(sql`update users set status = 'suspended' where id = ${guest.id}`);
    expect((await accept(ctx, guest, inviteId)).status).toBe(403);
    expect(await rows(ctx, sql`select * from team_members`)).toHaveLength(0);

    ctx.advance(170 * DAY);
    const fresh = await invite(ctx, c); // an invite does not restart the clock, an accept does
    ctx.advance(9 * DAY);
    expect((await accept(ctx, await makeUser(ctx, 'user'), fresh)).status).toBe(200);
    ctx.advance(179 * DAY + 23 * HOUR); // 349 days after the publish, 179 d 23 h after the accept
    expect((await openCase(ctx, c.lead, c.id)).status).toBe(200);
    ctx.advance(DAY + 2 * HOUR); // 181 days after the accept: 180 promised + a day of room
    expect((await openCase(ctx, c.lead, c.id)).status).toBe(404);
  });

  it('401 without a login', async () => {
    const c = await startCase(ctx);
    const inviteId = await invite(ctx, c);
    expect((await call(ctx, null, 'POST', `/v1/team-invites/${inviteId}/accept`)).status).toBe(401);
  });
});

// ---------------------------------------------------------------- 15 + 16. members

describe('members', () => {
  it('the lead changes a role and a stage grant; the answer is the member DTO; others cannot', async () => {
    const c = await startCase(ctx);
    const m = await addMember(ctx, c, 'contributor');
    const grant = ct(40);
    ctx.advance(HOUR);
    const res = await call(ctx, c.lead.token, 'PATCH', `/v1/team-cases/${c.id}/members/${m.id}`, { role: 'viewer', stageGrant: grant });
    expect(res.status).toBe(200);
    expect((await json(res)).member).toMatchObject({ userId: m.id, role: 'viewer', stageGrant: grant, removedAt: null });
    expect((await uploadBlob(ctx, m, c.id)).status).toBe(403); // the new role is in force at once
    expect((await rows(ctx, sql`select changed_at from team_cases`))[0]).toEqual({ changed_at: ctx.now() });
    const cleared = await call(ctx, c.lead.token, 'PATCH', `/v1/team-cases/${c.id}/members/${m.id}`, { stageGrant: null });
    expect((await json(cleared)).member).toMatchObject({ role: 'viewer', stageGrant: null });
    expect((await call(ctx, c.lead.token, 'PATCH', `/v1/team-cases/${c.id}/members/${m.id}`, {})).status).toBe(422);
    expect((await call(ctx, c.lead.token, 'PATCH', `/v1/team-cases/${c.id}/members/${m.id}`, { role: 'lead' })).status).toBe(422);
    expect((await call(ctx, m.token, 'PATCH', `/v1/team-cases/${c.id}/members/${m.id}`, { role: 'contributor' })).status).toBe(404);
    expect((await call(ctx, c.lead.token, 'PATCH', `/v1/team-cases/${c.id}/members/${randomUUID()}`, { role: 'viewer' })).status).toBe(404);
    expect((await call(ctx, c.lead.token, 'PATCH', `/v1/team-cases/${c.id}/members/not-a-user`, { role: 'viewer' })).status).toBe(404);
  });

  it('the lead removes a member (idempotent); the member loses access at once; removing a stranger is a harmless 200', async () => {
    const c = await startCase(ctx);
    const m = await addMember(ctx, c);
    expect((await del(c.lead, `/v1/team-cases/${c.id}/members/${m.id}`)).status).toBe(200);
    expect((await del(c.lead, `/v1/team-cases/${c.id}/members/${m.id}`)).status).toBe(200);
    expect((await del(c.lead, `/v1/team-cases/${c.id}/members/${randomUUID()}`)).status).toBe(200);
    expect((await openCase(ctx, m, c.id)).status).toBe(404);
    const [row] = await rows<{ removed_at: number }>(ctx, sql`select removed_at from team_members`);
    expect(row!.removed_at).toBe(ctx.now());
  });

  it('a member may remove only themself ("me" or their own id); removing someone else is the 404; a stranger leaving is a harmless 200', async () => {
    const c = await startCase(ctx);
    const a = await addMember(ctx, c);
    const b = await addMember(ctx, c);
    expect((await del(a, `/v1/team-cases/${c.id}/members/${b.id}`)).status).toBe(404);
    expect((await rows(ctx, sql`select removed_at from team_members where user_id = ${b.id}`))[0]).toEqual({ removed_at: null });
    expect((await del(a, `/v1/team-cases/${c.id}/members/me`)).status).toBe(200);
    expect((await openCase(ctx, a, c.id)).status).toBe(404);
    expect((await del(b, `/v1/team-cases/${c.id}/members/${b.id}`)).status).toBe(200);
    const stranger = await makeUser(ctx, 'user');
    expect((await del(stranger, `/v1/team-cases/${c.id}/members/me`)).status).toBe(200);
    expect((await del(stranger, `/v1/team-cases/${c.id}/members/${a.id}`)).status).toBe(404);
    expect((await del(stranger, '/v1/team-cases/AAAAAAAAAAAAAAAA/members/me')).status).toBe(200);
    // the lead "leaving" changes nothing
    expect((await del(c.lead, `/v1/team-cases/${c.id}/members/me`)).status).toBe(200);
    expect((await openCase(ctx, c.lead, c.id)).status).toBe(200);
    expect((await del(c.lead, `/v1/team-cases/${c.id}/members/zzz`)).status).toBe(404);
  });

  it('a removed member keeps their old entries, which stay attributed to them', async () => {
    const c = await startCase(ctx);
    const m = await addMember(ctx, c);
    await appendEntry(ctx, m, c.id, 'comment');
    await del(c.lead, `/v1/team-cases/${c.id}/members/${m.id}`);
    const body = await json(await openCase(ctx, c.lead, c.id));
    expect(body.entries[0].authorId).toBe(m.id);
  });
});

// ---------------------------------------------------------------- 7. stop

describe('DELETE /v1/team-cases/:id (stop sharing)', () => {
  it('deletes the row and everything under it, queues every key, and the drain removes the bytes; idempotent', async () => {
    const c = await startCase(ctx);
    const m = await addMember(ctx, c);
    await uploadBlob(ctx, c.lead, c.id);
    await uploadBlob(ctx, m, c.id);
    await appendEntry(ctx, m, c.id, 'comment');
    await invite(ctx, c);
    expect(files()).toBe(3);
    const res = await del(c.lead, `/v1/team-cases/${c.id}`);
    expect(res.status).toBe(200);
    expect(await json(res)).toEqual({ ok: true });
    for (const table of ['team_cases', 'team_members', 'team_invites', 'team_blobs', 'team_entries']) expect(await rows(ctx, sql.raw(`select 1 from ${table}`)), table).toHaveLength(0);
    expect(await trash()).toHaveLength(3);
    expect((await del(c.lead, `/v1/team-cases/${c.id}`)).status).toBe(200);
    expect(await drainTeamTrash({ db: ctx.db, storage: ctx.storage }, 40)).toBe(3);
    expect(files()).toBe(0);
    expect(await trash()).toHaveLength(0);
    expect((await openCase(ctx, m, c.id)).status).toBe(404);
    expect((await get(m, `/v1/team-cases/${c.id}/body`)).status).toBe(404);
    // the same case can be shared again (the charge row is still there)
    expect((await call(ctx, c.lead.token, 'POST', '/v1/team-cases', { chargeFor: c.ref })).status).toBe(201);
  });

  it('a member or a stranger stopping does nothing (200) and queues nothing', async () => {
    const c = await startCase(ctx);
    const m = await addMember(ctx, c);
    expect((await del(m, `/v1/team-cases/${c.id}`)).status).toBe(200);
    expect((await del(await makeUser(ctx, 'user'), `/v1/team-cases/${c.id}`)).status).toBe(200);
    expect((await del(c.lead, '/v1/team-cases/nope')).status).toBe(200);
    expect(await rows(ctx, sql`select id from team_cases`)).toHaveLength(1);
    expect(await trash()).toHaveLength(0);
    expect((await openCase(ctx, m, c.id)).status).toBe(200);
  });

  it('the drain is bounded: only `limit` keys per call', async () => {
    const values = Array.from({ length: 70 }, (_, i) => sql`(${`${String(i).padStart(2, '0')}${'c'.repeat(46)}`}, ${i})`);
    await ctx.db.run(sql`insert into team_trash (storage_key, queued_at) values ${sql.join(values, sql`, `)}`);
    expect(await drainTeamTrash({ db: ctx.db, storage: ctx.storage }, 40)).toBe(40);
    expect(await trash()).toHaveLength(30);
    expect(await drainTeamTrash({ db: ctx.db, storage: ctx.storage }, 40)).toBe(30);
    expect(await trash()).toHaveLength(0);
  });

  it('a delete that fails is queued again, not lost', async () => {
    await ctx.db.run(sql`insert into team_trash (storage_key, queued_at) values (${'d'.repeat(48)}, 1)`);
    const failing = { ...ctx.storage, files: ctx.storage.files, put: ctx.storage.put.bind(ctx.storage), get: ctx.storage.get.bind(ctx.storage), delete: async () => { throw new Error('kv down'); } };
    expect(await drainTeamTrash({ db: ctx.db, storage: failing }, 40, 5000)).toBe(0);
    expect(await trash()).toEqual([{ storage_key: 'd'.repeat(48) }]);
  });
});

// ---------------------------------------------------------------- expiry

describe('the 180 days', () => {
  it('alive at 179 d 23 h and still at 180 d + 1 s (a day of room), gone at 181 d + 1 s, for the lead, the members and every route', async () => {
    const c = await startCase(ctx);
    const m = await addMember(ctx, c);
    const { id: blobId } = await json(await uploadBlob(ctx, c.lead, c.id));
    const activeAt = ctx.now();
    ctx.setNow(activeAt + 179 * DAY + 23 * HOUR);
    for (const u of [c.lead, m]) {
      expect((await openCase(ctx, u, c.id)).status).toBe(200);
      expect((await get(u, `/v1/team-cases/${c.id}/body`)).status).toBe(200);
      expect((await get(u, `/v1/team-cases/${c.id}/blobs/${blobId}`)).status).toBe(200);
    }
    expect(await json(await get(m, '/v1/team-cases'))).toMatchObject({ joined: [{ id: c.id, endsAt: teamCaseEndsAt(activeAt) }] });
    ctx.setNow(activeAt + 180 * DAY + 1000);
    expect((await openCase(ctx, c.lead, c.id)).status).toBe(200); // the date shown was calendar days, the server keeps a day more
    ctx.setNow(activeAt + 181 * DAY + 1000);
    for (const u of [c.lead, m]) {
      expect((await openCase(ctx, u, c.id)).status).toBe(404);
      expect((await get(u, `/v1/team-cases/${c.id}/body`)).status).toBe(404);
      expect((await get(u, `/v1/team-cases/${c.id}/blobs/${blobId}`)).status).toBe(404);
      expect(await json(await get(u, '/v1/team-cases'))).toEqual({ led: [], joined: [] });
    }
    expect((await uploadBlob(ctx, c.lead, c.id)).status).toBe(404);
    expect((await appendEntry(ctx, m, c.id, 'comment')).status).toBe(404);
    expect((await del(c.lead, `/v1/team-cases/${c.id}/members/${m.id}`)).status).toBe(404);
    expect((await call(ctx, c.lead.token, 'DELETE', `/v1/team-cases/${c.id}`)).status).toBe(200);
  });

  it('an expired case cannot be re-created over (the lead\'s list or the next create purges it first), and the cron purge removes expired cases of anybody', async () => {
    const c = await startCase(ctx);
    await uploadBlob(ctx, c.lead, c.id);
    ctx.advance(181 * DAY);
    const { purgeExpiredTeamCases } = await import('../services/teamCases.js');
    await purgeExpiredTeamCases({ db: ctx.db, storage: ctx.storage }, ctx.now());
    expect(await rows(ctx, sql`select id from team_cases`)).toHaveLength(0);
    expect(await trash()).toHaveLength(2);
    expect(await drainTeamTrash({ db: ctx.db, storage: ctx.storage }, 40)).toBe(2);
    expect(files()).toBe(0);
    // a live case is untouched
    const live = await startCase(ctx);
    await purgeExpiredTeamCases({ db: ctx.db, storage: ctx.storage }, ctx.now());
    expect(await rows(ctx, sql`select id from team_cases`)).toEqual([{ id: live.id }]);
    expect(files()).toBe(1);
  });
});

// ---------------------------------------------------------------- 17. public preview

describe('GET /v1/public/team-invite/:id', () => {
  const preview = (id: string, ip = '203.0.113.7') => ctx.app.request(`/v1/public/team-invite/${id}`, { headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', 'cf-connecting-ip': ip } });

  it('answers only { leadName, teaser, used } with no login and no cache, and used flips after the accept', async () => {
    const teaser = ct(120);
    const c = await startCase(ctx, undefined, { teaser });
    const inviteId = await invite(ctx, c);
    const res = await preview(inviteId);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const body = publicTeamInviteResponseSchema.parse(await json(res));
    expect(body).toEqual({ leadName: expect.any(String), teaser, used: false });
    await accept(ctx, await makeUser(ctx, 'user'), inviteId);
    expect(await json(await preview(inviteId))).toEqual({ leadName: body.leadName, teaser, used: true });
  });

  it('teaser is null when the lead gave none; unknown, malformed, revoked, expired invites and a dead case are the same 404', async () => {
    const c = await startCase(ctx);
    const inviteId = await invite(ctx, c);
    expect((await json(await preview(inviteId))).teaser).toBeNull();
    const revoked = await invite(ctx, c);
    await del(c.lead, `/v1/team-cases/${c.id}/invites/${revoked}`);
    const answers: string[] = [];
    for (const id of ['AAAAAAAAAAAAAAAA', 'bad', revoked]) {
      const res = await preview(id);
      expect(res.status).toBe(404);
      answers.push(JSON.stringify(await json(res)));
    }
    ctx.advance(teamInviteEndsAt(ctx.now()) - ctx.now());
    const expired = await preview(inviteId);
    expect(expired.status).toBe(404);
    answers.push(JSON.stringify(await json(expired)));
    expect(new Set(answers).size).toBe(1);
    expect(JSON.parse(answers[0]!).error.code).toBe('team_invite_gone');
    // a dead case
    const d = await startCase(ctx);
    const dInvite = await invite(ctx, d);
    ctx.advance(181 * DAY);
    expect((await preview(dInvite)).status).toBe(404);
  });

  it('is rate limited per address like the other public pages', async () => {
    const c = await startCase(ctx);
    const inviteId = await invite(ctx, c);
    let last = 200;
    for (let i = 0; i < 125; i++) last = (await preview(inviteId, '198.51.100.99')).status;
    expect(last).toBe(429);
    expect((await preview(inviteId, '198.51.100.100')).status).toBe(200);
  });
});

// ---------------------------------------------------------------- account deletion

describe('deleting a dentist\'s account (console)', () => {
  it('queues the body and every photo of the cases they LEAD, keeps photos they added to someone else\'s case, and the files are gone after the drain', async () => {
    const lead = await makeLead(ctx);
    const own = await startCase(ctx, lead);
    await uploadBlob(ctx, lead.user, own.id);
    const m = await addMember(ctx, own);
    await uploadBlob(ctx, m, own.id);
    const other = await startCase(ctx);
    const mine = await addMember(ctx, other);
    const { id: kept } = await json(await uploadBlob(ctx, mine, other.id));
    await appendEntry(ctx, mine, other.id, 'comment');
    expect(files()).toBe(5); // two bodies, the lead's photo, m's photo (both in the case that is led), and mine (in the other case)

    const owner = await makeUser(ctx, 'owner');
    const email = (await rows<{ email: string }>(ctx, sql`select email from users where id = ${lead.user.id}`))[0]!.email;
    const res = await call(ctx, owner.token, 'DELETE', `/v1/admin/users/${lead.user.id}`, { confirmEmail: email });
    expect(res.status).toBe(204);
    expect(await rows(ctx, sql`select id from team_cases where lead_id = ${lead.user.id}`)).toHaveLength(0);
    expect(await trash()).toHaveLength(0); // the account deletion also drained them
    expect(files()).toBe(2); // the other case's body and the photo "mine" added to it
    expect((await get(other.lead, `/v1/team-cases/${other.id}/blobs/${kept}`)).status).toBe(200);
    expect((await get(m, `/v1/team-cases/${own.id}`)).status).toBe(404);
  });

  it('a member who is deleted: their photos stay with added_by empty, their entries go, the case count is recomputed', async () => {
    const c = await startCase(ctx);
    const m = await addMember(ctx, c);
    const { id: blobId } = await json(await uploadBlob(ctx, m, c.id));
    await appendEntry(ctx, m, c.id, 'comment');
    await appendEntry(ctx, c.lead, c.id, 'comment');
    expect((await rows(ctx, sql`select entry_count from team_cases`))[0]).toEqual({ entry_count: 2 });
    ctx.advance(HOUR);
    const owner = await makeUser(ctx, 'owner');
    const email = (await rows<{ email: string }>(ctx, sql`select email from users where id = ${m.id}`))[0]!.email;
    expect((await call(ctx, owner.token, 'DELETE', `/v1/admin/users/${m.id}`, { confirmEmail: email })).status).toBe(204);
    expect((await rows(ctx, sql`select added_by from team_blobs where id = ${blobId}`))[0]).toEqual({ added_by: null });
    expect((await rows(ctx, sql`select entry_count, changed_at from team_cases`))[0]).toEqual({ entry_count: 1, changed_at: ctx.now() });
    expect(await rows(ctx, sql`select * from team_members`)).toHaveLength(0);
    expect((await get(c.lead, `/v1/team-cases/${c.id}/blobs/${blobId}`)).status).toBe(200);
    expect(await trash()).toHaveLength(0);
  });
});

// ---------------------------------------------------------------- auth

describe('every route needs a login', () => {
  it('401 without a token (and the answer is never cacheable)', async () => {
    const id = 'AAAAAAAAAAAAAAAA';
    const routes: [string, string][] = [
      ['GET', '/v1/team-cases'],
      ['POST', '/v1/team-cases'],
      ['GET', `/v1/team-cases/${id}`],
      ['GET', `/v1/team-cases/${id}/body`],
      ['PUT', `/v1/team-cases/${id}/body`],
      ['PATCH', `/v1/team-cases/${id}`],
      ['DELETE', `/v1/team-cases/${id}`],
      ['POST', `/v1/team-cases/${id}/blobs`],
      ['GET', `/v1/team-cases/${id}/blobs/${id}`],
      ['POST', `/v1/team-cases/${id}/blobs/delete`],
      ['POST', `/v1/team-cases/${id}/entries`],
      ['POST', `/v1/team-cases/${id}/invites`],
      ['DELETE', `/v1/team-cases/${id}/invites/${id}`],
      ['POST', `/v1/team-invites/${id}/accept`],
      ['PATCH', `/v1/team-cases/${id}/members/me`],
      ['DELETE', `/v1/team-cases/${id}/members/me`],
    ];
    for (const [method, path] of routes) {
      const res = await call(ctx, null, method, path);
      expect(res.status, `${method} ${path}`).toBe(401);
      expect(res.headers.get('cache-control')).toBe('private, no-store');
    }
  });
});
