import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { TEAM_BLOBS_MAX, TEAM_ENTRIES_PER_DAY } from '@casecapture/shared';
import { createTestContext, type TestContext } from '../test/helpers.js';
import { json, makeUser } from '../test/adminHelpers.js';
import { HOUR, accept, addMember, appendEntry, call, ct, ctBytes, entryId, invite, makeLead, rows, seedEntries, startCase, uploadBlob } from '../test/teamHelpers.js';
import { drainTeamTrash } from '../services/teamCases.js';

/**
 * Race tests (see db/races.test.ts): libsql runs one statement at a time but interleaves requests between awaits, which is exactly how D1 behaves.
 * The requests are fired together with Promise.all and the guards inside the write batches must keep the data consistent.
 */

let ctx: TestContext;
beforeEach(async () => {
  ctx = await createTestContext({ simpleCatalogue: true });
});
afterEach(async () => {
  await ctx.close();
});

const statuses = async (...pending: Promise<Response>[]) => (await Promise.all(pending)).map((r) => r.status).sort();
const count = async (table: string, where = '1 = 1') => (await rows<{ n: number }>(ctx, sql.raw(`select count(*) as n from ${table} where ${where}`)))[0]!.n;

describe('team cases: races', () => {
  it('two different dentists accept one single-use invite at once: exactly one becomes a member, one notice, uses = 1', async () => {
    const c = await startCase(ctx);
    const inviteId = await invite(ctx, c);
    const a = await makeUser(ctx, 'user');
    const b = await makeUser(ctx, 'user');
    expect(await statuses(accept(ctx, a, inviteId), accept(ctx, b, inviteId))).toEqual([200, 404]);
    expect(await count('team_members')).toBe(1);
    expect(await count('team_invites', 'uses = 1')).toBe(1);
    expect(await count('notifications', "type = 'shared_joined'")).toBe(1);
  });

  it('five accepts of one invite at once: one member', async () => {
    const c = await startCase(ctx);
    const inviteId = await invite(ctx, c);
    const people = await Promise.all([1, 2, 3, 4, 5].map(() => makeUser(ctx, 'user')));
    const all = await statuses(...people.map((p) => accept(ctx, p, inviteId)));
    expect(all).toEqual([200, 404, 404, 404, 404]);
    expect(await count('team_members')).toBe(1);
    expect(await count('notifications', "type = 'shared_joined'")).toBe(1);
  });

  it('the same dentist accepting twice at once: one membership, one use, one notice (both answers are 200, one says already)', async () => {
    const c = await startCase(ctx);
    const inviteId = await invite(ctx, c);
    const a = await makeUser(ctx, 'user');
    const [x, y] = await Promise.all([accept(ctx, a, inviteId), accept(ctx, a, inviteId)]);
    expect([x.status, y.status]).toEqual([200, 200]);
    expect([(await json(x)).already, (await json(y)).already].sort()).toEqual([false, true]);
    expect(await count('team_members')).toBe(1);
    expect(await count('team_invites', 'uses = 1')).toBe(1);
    expect(await count('notifications', "type = 'shared_joined'")).toBe(1);
  });

  it('two publishes with the same revision: one 200, one 412; one body left in the store, revision 2', async () => {
    const c = await startCase(ctx);
    const first = ctBytes(40);
    const second = ctBytes(41);
    const results = await Promise.all([
      call(ctx, c.lead.token, 'PUT', `/v1/team-cases/${c.id}/body`, first, { 'If-Match': '"1"' }),
      call(ctx, c.lead.token, 'PUT', `/v1/team-cases/${c.id}/body`, second, { 'If-Match': '"1"' }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 412]);
    const loser = results.find((r) => r.status === 412)!;
    expect((await json(loser)).error.fields).toEqual([{ path: 'rev', code: '2' }]);
    expect(await count('team_cases', 'body_rev = 2')).toBe(1);
    expect(ctx.storage.files.size).toBe(1);
    const served = await call(ctx, c.lead.token, 'GET', `/v1/team-cases/${c.id}/body`);
    const winner = results.findIndex((r) => r.status === 200) === 0 ? first : second;
    expect([...new Uint8Array(await served.arrayBuffer())]).toEqual([...winner]);
  });

  it('ten publishes with the same revision: exactly one wins and the store holds exactly one body', async () => {
    const c = await startCase(ctx);
    const all = await statuses(...Array.from({ length: 10 }, () => call(ctx, c.lead.token, 'PUT', `/v1/team-cases/${c.id}/body`, ctBytes(40), { 'If-Match': '"1"' })));
    expect(all).toEqual([200, ...Array(9).fill(412)]);
    expect(ctx.storage.files.size).toBe(1);
  });

  it('two appends with the same entry id at once: one row, one 201 and one 200 duplicate, the count is 1, one notice', async () => {
    const c = await startCase(ctx);
    const m = await addMember(ctx, c);
    const eid = entryId();
    const [x, y] = await Promise.all([appendEntry(ctx, m, c.id, 'comment', ct(), eid), appendEntry(ctx, m, c.id, 'comment', ct(), eid)]);
    expect([x.status, y.status].sort()).toEqual([200, 201]);
    expect((await json(x)).seq).toBe((await json(y)).seq);
    expect(await count('team_entries')).toBe(1);
    expect((await rows(ctx, sql`select entry_count from team_cases`))[0]).toEqual({ entry_count: 1 });
    expect(await count('notifications', "type = 'shared_activity'")).toBe(1);
  });

  it('many appends at once get distinct, increasing seq numbers and the count matches the rows', async () => {
    const c = await startCase(ctx);
    const m = await addMember(ctx, c);
    const res = await Promise.all(Array.from({ length: 12 }, (_, i) => appendEntry(ctx, i % 2 ? m : c.lead, c.id, 'comment')));
    expect(res.every((r) => r.status === 201)).toBe(true);
    const seqs = (await Promise.all(res.map(async (r) => (await json(r)).seq as number))).sort((a, b) => a - b);
    expect(new Set(seqs).size).toBe(12);
    expect((await rows(ctx, sql`select entry_count from team_cases`))[0]).toEqual({ entry_count: 12 });
  });

  it('two appends racing the author\'s daily cap: only one gets in', async () => {
    const c = await startCase(ctx);
    const m = await addMember(ctx, c);
    await seedEntries(ctx, c.id, m.id, TEAM_ENTRIES_PER_DAY - 1, ctx.now() - HOUR);
    expect(await statuses(appendEntry(ctx, m, c.id, 'comment'), appendEntry(ctx, m, c.id, 'comment'))).toEqual([201, 429]);
    expect(await count('team_entries', `author_id = '${m.id}'`)).toBe(TEAM_ENTRIES_PER_DAY);
  });

  it('two uploads racing the last free photo slot: one is stored, the other leaves no bytes', async () => {
    const c = await startCase(ctx);
    const rowsSql = Array.from({ length: TEAM_BLOBS_MAX - 1 }, (_, i) => sql`(${c.id}, ${`filler${String(i).padStart(10, '0')}`}, ${`${'a'.repeat(40)}${String(i).padStart(8, '0')}`}, 10, ${c.lead.id}, ${ctx.now()})`);
    await ctx.db.run(sql`insert into team_blobs (team_case_id, id, storage_key, size, added_by, created_at) values ${sql.join(rowsSql, sql`, `)}`);
    expect(await statuses(uploadBlob(ctx, c.lead, c.id), uploadBlob(ctx, c.lead, c.id))).toEqual([201, 429]);
    expect(await count('team_blobs')).toBe(TEAM_BLOBS_MAX);
    expect(ctx.storage.files.size).toBe(2); // the body and the one photo
  });

  it('two creates for the same charge at once: one case, the other is told its id', async () => {
    const lead = await makeLead(ctx);
    const res = await Promise.all([call(ctx, lead.user.token, 'POST', '/v1/team-cases', { chargeFor: lead.ref }), call(ctx, lead.user.token, 'POST', '/v1/team-cases', { chargeFor: lead.ref })]);
    expect(res.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await count('team_cases')).toBe(1);
    const created = res.find((r) => r.status === 201)!;
    const refused = res.find((r) => r.status === 409)!;
    expect((await json(refused)).error.fields).toEqual([{ path: 'existingId', code: (await json(created)).case.id }]);
  });

  it('a member is removed while accepting another invite: the member ends removed, with one row, whatever the order', async () => {
    for (let round = 0; round < 3; round++) {
      const c = await startCase(ctx);
      const m = await addMember(ctx, c);
      const spare = await invite(ctx, c); // made before the removal
      const results = await Promise.all([call(ctx, c.lead.token, 'DELETE', `/v1/team-cases/${c.id}/members/${m.id}`), accept(ctx, m, spare)]);
      expect(results[0]!.status).toBe(200);
      expect([200, 404]).toContain(results[1]!.status);
      expect(await count('team_members', `team_case_id = '${c.id}'`)).toBe(1);
      expect(await count('team_members', `team_case_id = '${c.id}' and removed_at is null`)).toBe(0);
      expect((await call(ctx, m.token, 'GET', `/v1/team-cases/${c.id}`)).status).toBe(404);
    }
  });

  it('an accept racing the removal of the same person on a NEW invite: either order leaves a consistent roster (never two rows, never a member the lead removed after the invite)', async () => {
    const c = await startCase(ctx);
    const m = await addMember(ctx, c);
    await call(ctx, c.lead.token, 'DELETE', `/v1/team-cases/${c.id}/members/${m.id}`);
    ctx.advance(HOUR);
    const fresh = await invite(ctx, c);
    ctx.advance(HOUR);
    const [a] = await Promise.all([accept(ctx, m, fresh), call(ctx, c.lead.token, 'DELETE', `/v1/team-cases/${c.id}/members/${m.id}`)]);
    expect(a.status).toBe(200);
    expect(await count('team_members')).toBe(1);
    // accept ran first (joined, then removed) or the removal ran first (nothing to remove, then joined): both are valid, but the row count and uses agree
    expect(await count('team_invites', 'uses = 1')).toBe(2); // the first invite and the new one, each used once
    const [row] = await rows<{ removed_at: number | null }>(ctx, sql`select removed_at from team_members`);
    expect([null, ctx.now()]).toContain(row!.removed_at);
  });

  it('a member writes an entry while the lead removes them: the entry is stored or refused, and the case count always matches its rows', async () => {
    for (let round = 0; round < 4; round++) {
      const c = await startCase(ctx);
      const m = await addMember(ctx, c);
      const [removed, wrote] = await Promise.all([call(ctx, c.lead.token, 'DELETE', `/v1/team-cases/${c.id}/members/${m.id}`), appendEntry(ctx, m, c.id, 'comment')]);
      expect(removed.status).toBe(200);
      expect([201, 404]).toContain(wrote.status);
      const [{ n }] = await rows<{ n: number }>(ctx, sql`select count(*) as n from team_entries where team_case_id = ${c.id}`) as [{ n: number }];
      expect((await rows(ctx, sql`select entry_count from team_cases where id = ${c.id}`))[0]).toEqual({ entry_count: n });
      expect(n).toBe(wrote.status === 201 ? 1 : 0);
    }
  });

  it('stopping while a member uploads: no photo row and no bytes survive the drain', async () => {
    const c = await startCase(ctx);
    const m = await addMember(ctx, c);
    const [stopped, uploaded] = await Promise.all([call(ctx, c.lead.token, 'DELETE', `/v1/team-cases/${c.id}`), uploadBlob(ctx, m, c.id)]);
    expect(stopped.status).toBe(200);
    expect([201, 404]).toContain(uploaded.status);
    expect(await count('team_blobs')).toBe(0);
    await drainTeamTrash({ db: ctx.db, storage: ctx.storage }, 40);
    expect(ctx.storage.files.size).toBe(0);
  });

  it('stopping while the lead publishes: the case is gone and the store is empty after the drain', async () => {
    const c = await startCase(ctx);
    const [stopped, put] = await Promise.all([call(ctx, c.lead.token, 'DELETE', `/v1/team-cases/${c.id}`), call(ctx, c.lead.token, 'PUT', `/v1/team-cases/${c.id}/body`, ctBytes(60), { 'If-Match': '"1"' })]);
    expect(stopped.status).toBe(200);
    expect([200, 404]).toContain(put.status);
    expect(await count('team_cases')).toBe(0);
    await drainTeamTrash({ db: ctx.db, storage: ctx.storage }, 40);
    expect(ctx.storage.files.size).toBe(0);
  });
});
