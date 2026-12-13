import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import * as schema from './schema.js';

const DRIZZLE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../drizzle');
const TAG = '0023_team_cases';

type Db = ReturnType<typeof drizzle<typeof schema>>;

const journal = () => JSON.parse(readFileSync(path.join(DRIZZLE, 'meta', '_journal.json'), 'utf8')) as { entries: { idx: number; tag: string }[] };

async function apply(db: Db, filter: (entry: { idx: number; tag: string }) => boolean): Promise<void> {
  for (const entry of journal().entries.filter(filter).sort((a, b) => a.idx - b.idx)) {
    const statements = readFileSync(path.join(DRIZZLE, `${entry.tag}.sql`), 'utf8')
      .split('--> statement-breakpoint')
      .map((part) => part.trim())
      .filter(Boolean);
    const items = statements.map((statement) => db.run(sql.raw(statement)));
    await db.batch(items as [(typeof items)[number], ...(typeof items)[number][]]);
  }
}

async function freshAtVersion(maxIdxExclusive: number): Promise<{ db: Db; close: () => void }> {
  const client = createClient({ url: ':memory:' });
  await client.execute('PRAGMA foreign_keys = ON');
  const db = drizzle(client, { schema });
  await apply(db, (e) => e.idx < maxIdxExclusive);
  return { db, close: () => client.close() };
}

const addUser = (db: Db, id: string) =>
  db.run(sql`insert into users (id, name, email, phone, password_hash, role) values (${id}, 'Dr ' || ${id}, ${id + '@example.com'}, ${'+2010000' + [...id].map((ch) => ch.charCodeAt(0)).join('')}, 'x', 'user')`);
const addNotice = (db: Db, id: string, userId: string, type: string, actorId: string | null = null) =>
  db.run(sql`insert into notifications (id, user_id, type, data, created_at, actor_id) values (${id}, ${userId}, ${type}, '{}', 1000, ${actorId})`);
const addCase = (db: Db, id: string, leadId: string, chargeRef = 'ref-' + id, bodyKey: string | null = null) =>
  db.run(sql`insert into team_cases (id, lead_id, charge_ref, body_key, created_at, active_at, changed_at) values (${id}, ${leadId}, ${chargeRef}, ${bodyKey}, 1000, 1000, 1000)`);
const addMember = (db: Db, caseId: string, userId: string, role = 'viewer') =>
  db.run(sql`insert into team_members (team_case_id, user_id, role, joined_at) values (${caseId}, ${userId}, ${role}, 1000)`);
const addInvite = (db: Db, id: string, caseId: string, role = 'viewer', maxUses = 1) =>
  db.run(sql`insert into team_invites (id, team_case_id, role, max_uses, created_at, expires_at) values (${id}, ${caseId}, ${role}, ${maxUses}, 1000, 2000)`);
const addBlob = (db: Db, caseId: string, id: string, key: string, size = 10, addedBy: string | null = null) =>
  db.run(sql`insert into team_blobs (team_case_id, id, storage_key, size, added_by, created_at) values (${caseId}, ${id}, ${key}, ${size}, ${addedBy}, 1000)`);
const addEntry = (db: Db, caseId: string, id: string, authorId: string, kind = 'comment') =>
  db.run(sql`insert into team_entries (team_case_id, id, author_id, kind, data, created_at) values (${caseId}, ${id}, ${authorId}, ${kind}, 'AAAA', 1000)`);

const count = async (db: Db, table: string) => (await db.all<{ n: number }>(sql.raw(`select count(*) as n from ${table}`)))[0]!.n;
const indexNames = async (db: Db, table: string) => (await db.all<{ name: string }>(sql.raw(`select name from pragma_index_list('${table}')`))).map((i) => i.name);

describe('migration 0023 (team cases)', () => {
  it('comes right after the patient page charge migration (0022)', () => {
    expect(journal().entries[22]).toMatchObject({ idx: 22, tag: '0022_patient_page_charge' });
    expect(journal().entries[23]).toMatchObject({ idx: 23, tag: TAG });
  });

  it('keeps every existing notice (read time, data, owner, actor) when notifications is rebuilt, and both indexes', async () => {
    const { db, close } = await freshAtVersion(23);
    await addUser(db, 'u1');
    await addUser(db, 'u2');
    await db.run(sql`insert into notifications (id, user_id, type, data, created_at) values ('n1', 'u1', 'payment_approved', '{"kind":"pack","cases":5}', 1000)`);
    await db.run(sql`insert into notifications (id, user_id, type, data, read_at, created_at, actor_id) values ('n2', 'u1', 'stage_specialist', '{"fromName":"Dr u2","stageTitle":"Endo"}', 5000, 2000, 'u2')`);
    await db.run(sql`insert into notifications (id, user_id, type, data, created_at) values ('n3', 'u2', 'team_promoted', '{"role":"support"}', 3000)`);
    await apply(db, (e) => e.tag === TAG);
    expect(await db.all(sql`select id, user_id, type, data, read_at, created_at, actor_id from notifications order by id`)).toEqual([
      { id: 'n1', user_id: 'u1', type: 'payment_approved', data: '{"kind":"pack","cases":5}', read_at: null, created_at: 1000, actor_id: null },
      { id: 'n2', user_id: 'u1', type: 'stage_specialist', data: '{"fromName":"Dr u2","stageTitle":"Endo"}', read_at: 5000, created_at: 2000, actor_id: 'u2' },
      { id: 'n3', user_id: 'u2', type: 'team_promoted', data: '{"role":"support"}', read_at: null, created_at: 3000, actor_id: null },
    ]);
    const names = await indexNames(db, 'notifications');
    expect(names).toContain('notifications_user_read_idx');
    expect(names).toContain('notifications_actor_idx');
    close();
  });

  it('accepts the four new notice types, still refuses an unknown one, and the foreign keys still hold', async () => {
    const { db, close } = await freshAtVersion(24);
    await addUser(db, 'u1');
    await addUser(db, 'u2');
    for (const [i, type] of ['shared_joined', 'shared_activity', 'shared_removed', 'shared_invited'].entries()) await addNotice(db, `n${i}`, 'u1', type, 'u2');
    await addNotice(db, 'old1', 'u1', 'stage_specialist', 'u2');
    await addNotice(db, 'old2', 'u1', 'level_reached');
    await expect(addNotice(db, 'bad1', 'u1', 'shared_made_up')).rejects.toThrow();
    await expect(addNotice(db, 'bad2', 'nobody', 'shared_joined')).rejects.toThrow();
    await expect(addNotice(db, 'bad3', 'u1', 'shared_joined', 'nobody')).rejects.toThrow();
    // The sender's account going away empties the actor only; the recipient's account going away takes the notices.
    await db.run(sql`delete from users where id = 'u2'`);
    expect(await count(db, 'notifications')).toBe(6);
    expect(await db.all(sql`select count(*) as n from notifications where actor_id is not null`)).toEqual([{ n: 0 }]);
    await db.run(sql`delete from users where id = 'u1'`);
    expect(await count(db, 'notifications')).toBe(0);
    close();
  });

  it('creates the six tables with every index the design lists', async () => {
    const { db, close } = await freshAtVersion(24);
    const tables = (await db.all<{ name: string }>(sql`select name from sqlite_master where type = 'table' and substr(name, 1, 5) = 'team_'`)).map((t) => t.name).sort();
    expect(tables).toEqual(['team_blobs', 'team_cases', 'team_entries', 'team_invites', 'team_members', 'team_trash']);
    expect(await indexNames(db, 'team_cases')).toEqual(expect.arrayContaining(['team_cases_lead_charge_unique', 'team_cases_body_key_unique', 'team_cases_active_idx']));
    expect(await indexNames(db, 'team_members')).toEqual(expect.arrayContaining(['team_members_user_idx']));
    expect(await indexNames(db, 'team_invites')).toEqual(expect.arrayContaining(['team_invites_case_idx']));
    expect(await indexNames(db, 'team_blobs')).toEqual(expect.arrayContaining(['team_blobs_storage_key_unique']));
    expect(await indexNames(db, 'team_entries')).toEqual(expect.arrayContaining(['team_entries_case_id_unique', 'team_entries_case_seq_idx']));
    // The composite primary keys are indexes too.
    expect((await indexNames(db, 'team_members')).some((n) => n.startsWith('sqlite_autoindex_team_members'))).toBe(true);
    expect((await indexNames(db, 'team_blobs')).some((n) => n.startsWith('sqlite_autoindex_team_blobs'))).toBe(true);
    close();
  });

  it('team_cases: one case per (lead, charge_ref), one case per body key (null keys do not clash), defaults as designed', async () => {
    const { db, close } = await freshAtVersion(24);
    await addUser(db, 'u1');
    await addUser(db, 'u2');
    await addCase(db, 'c1', 'u1', 'ref-a');
    await expect(addCase(db, 'c2', 'u1', 'ref-a')).rejects.toThrow();
    await addCase(db, 'c3', 'u2', 'ref-a'); // another dentist, same case reference: fine
    await addCase(db, 'c4', 'u1', 'ref-b'); // a second case with a NULL body key: fine
    await db.run(sql`update team_cases set body_key = 'k1' where id = 'c1'`);
    await expect(db.run(sql`update team_cases set body_key = 'k1' where id = 'c4'`)).rejects.toThrow();
    await expect(addCase(db, 'c5', 'nobody')).rejects.toThrow();
    expect(await db.all(sql`select body_size, body_rev, allow_export, entry_count, teaser from team_cases where id = 'c3'`)).toEqual([{ body_size: 0, body_rev: 0, allow_export: 1, entry_count: 0, teaser: null }]);
    close();
  });

  it('team_members: roles are contributor or viewer, one row per (case, member), both parents must exist', async () => {
    const { db, close } = await freshAtVersion(24);
    await addUser(db, 'u1');
    await addUser(db, 'u2');
    await addCase(db, 'c1', 'u1');
    await addMember(db, 'c1', 'u2', 'contributor');
    await expect(addMember(db, 'c1', 'u2', 'viewer')).rejects.toThrow();
    await addUser(db, 'u3');
    await expect(addMember(db, 'c1', 'u3', 'lead')).rejects.toThrow();
    await expect(addMember(db, 'c1', 'u3', 'admin')).rejects.toThrow();
    await expect(addMember(db, 'nope', 'u3')).rejects.toThrow();
    await expect(addMember(db, 'c1', 'nobody')).rejects.toThrow();
    close();
  });

  it('team_invites: a role of contributor or viewer, 1 to 20 uses, an account that exists', async () => {
    const { db, close } = await freshAtVersion(24);
    await addUser(db, 'u1');
    await addCase(db, 'c1', 'u1');
    await addInvite(db, 'i1', 'c1', 'viewer', 1);
    await addInvite(db, 'i2', 'c1', 'contributor', 20);
    await expect(addInvite(db, 'i3', 'c1', 'lead')).rejects.toThrow();
    await expect(addInvite(db, 'i4', 'c1', 'viewer', 0)).rejects.toThrow();
    await expect(addInvite(db, 'i5', 'c1', 'viewer', 21)).rejects.toThrow();
    await expect(db.run(sql`insert into team_invites (id, team_case_id, role, for_user_id, created_at, expires_at) values ('i6', 'c1', 'viewer', 'nobody', 1, 2)`)).rejects.toThrow();
    expect(await db.all(sql`select uses, max_uses, for_user_id, revoked_at from team_invites where id = 'i1'`)).toEqual([{ uses: 0, max_uses: 1, for_user_id: null, revoked_at: null }]);
    close();
  });

  it('team_blobs: a positive size, one unique storage key, the same blob id may exist in two cases', async () => {
    const { db, close } = await freshAtVersion(24);
    await addUser(db, 'u1');
    await addCase(db, 'c1', 'u1');
    await addCase(db, 'c2', 'u1', 'ref-2');
    await addBlob(db, 'c1', 'b1', 'key-1');
    await addBlob(db, 'c2', 'b1', 'key-2');
    await expect(addBlob(db, 'c1', 'b1', 'key-3')).rejects.toThrow();
    await expect(addBlob(db, 'c1', 'b2', 'key-1')).rejects.toThrow();
    await expect(addBlob(db, 'c1', 'b3', 'key-4', 0)).rejects.toThrow();
    await expect(addBlob(db, 'c1', 'b4', 'key-5', -1)).rejects.toThrow();
    close();
  });

  it('team_entries: seq counts up on its own and is never reused, (case, id) is unique, kind is one of five words', async () => {
    const { db, close } = await freshAtVersion(24);
    await addUser(db, 'u1');
    await addCase(db, 'c1', 'u1');
    await addCase(db, 'c2', 'u1', 'ref-2');
    await addEntry(db, 'c1', 'e1', 'u1');
    await addEntry(db, 'c1', 'e2', 'u1', 'step');
    await addEntry(db, 'c2', 'e1', 'u1', 'photo'); // the same writer id in another case is fine
    expect(await db.all(sql`select seq, team_case_id, id from team_entries order by seq`)).toEqual([
      { seq: 1, team_case_id: 'c1', id: 'e1' },
      { seq: 2, team_case_id: 'c1', id: 'e2' },
      { seq: 3, team_case_id: 'c2', id: 'e1' },
    ]);
    await expect(addEntry(db, 'c1', 'e1', 'u1')).rejects.toThrow();
    for (const kind of ['proposal', 'decision']) await addEntry(db, 'c1', 'k-' + kind, 'u1', kind);
    await expect(addEntry(db, 'c1', 'e9', 'u1', 'journal')).rejects.toThrow();
    // AUTOINCREMENT: deleting the newest row never lets its number come back.
    await db.run(sql`delete from team_entries where seq = (select max(seq) from team_entries)`);
    await addEntry(db, 'c1', 'e10', 'u1');
    expect((await db.all<{ seq: number }>(sql`select max(seq) as seq from team_entries`))[0]!.seq).toBe(6);
    close();
  });

  it('stopping a case (deleting its row) takes members, invites, blobs and entries with it, but not the trash', async () => {
    const { db, close } = await freshAtVersion(24);
    await addUser(db, 'u1');
    await addUser(db, 'u2');
    await addCase(db, 'c1', 'u1', 'ref-1', 'body-1');
    await addCase(db, 'c2', 'u1', 'ref-2', 'body-2');
    for (const c of ['c1', 'c2']) {
      await addMember(db, c, 'u2');
      await addInvite(db, 'i-' + c, c);
      await addBlob(db, c, 'b-' + c, 'blob-' + c, 10, 'u2');
      await addEntry(db, c, 'e-' + c, 'u2');
    }
    await db.run(sql`insert into team_trash (storage_key, queued_at) select body_key, 5 from team_cases where id = 'c1' union all select storage_key, 5 from team_blobs where team_case_id = 'c1'`);
    await db.run(sql`delete from team_cases where id = 'c1'`);
    for (const t of ['team_members', 'team_invites', 'team_blobs', 'team_entries']) expect(await count(db, t), t).toBe(1);
    expect((await db.all<{ storage_key: string }>(sql`select storage_key from team_trash order by storage_key`)).map((r) => r.storage_key)).toEqual(['blob-c1', 'body-1']);
    close();
  });

  it('team_trash has no foreign keys at all (its rows must survive every cascade); no other team table lacks one', async () => {
    const { db, close } = await freshAtVersion(24);
    expect(await db.all(sql`select * from pragma_foreign_key_list('team_trash')`)).toEqual([]);
    for (const t of ['team_cases', 'team_members', 'team_invites', 'team_blobs', 'team_entries']) {
      expect((await db.all(sql.raw(`select * from pragma_foreign_key_list('${t}')`))).length, t).toBeGreaterThan(0);
    }
    await db.run(sql`insert into team_trash (storage_key, queued_at) values ('k1', 1)`);
    await expect(db.run(sql`insert into team_trash (storage_key, queued_at) values ('k1', 2)`)).rejects.toThrow();
    close();
  });

  it('deleting the lead takes the whole case; deleting a member takes their seat and entries; deleting a photo adder keeps the photo', async () => {
    const { db, close } = await freshAtVersion(24);
    await addUser(db, 'lead');
    await addUser(db, 'm1');
    await addUser(db, 'm2');
    await addCase(db, 'c1', 'lead');
    await addMember(db, 'c1', 'm1', 'contributor');
    await addMember(db, 'c1', 'm2');
    await addInvite(db, 'i1', 'c1');
    await addBlob(db, 'c1', 'b1', 'k1', 10, 'm1');
    await addEntry(db, 'c1', 'e1', 'm1');
    await addEntry(db, 'c1', 'e2', 'lead');
    await db.run(sql`delete from users where id = 'm1'`);
    expect(await db.all(sql`select user_id from team_members`)).toEqual([{ user_id: 'm2' }]);
    expect(await db.all(sql`select id from team_entries`)).toEqual([{ id: 'e2' }]);
    expect(await db.all(sql`select id, added_by from team_blobs`)).toEqual([{ id: 'b1', added_by: null }]);
    await db.run(sql`delete from users where id = 'lead'`);
    for (const t of ['team_cases', 'team_members', 'team_invites', 'team_blobs', 'team_entries']) expect(await count(db, t), t).toBe(0);
    close();
  });

  it('is safe for the older Worker that keeps using the database: its notice and charge statements still work, and nothing it writes is refused', async () => {
    const { db, close } = await freshAtVersion(24);
    await addUser(db, 'u1');
    await addUser(db, 'u2');
    // The statements of the code that shipped before team cases: every old notice type, with and without an actor.
    for (const [i, type] of ['payment_request_submitted', 'payment_approved', 'payment_rejected', 'subscription_expiring', 'level_reached', 'referral_reward', 'team_promoted'].entries()) {
      await db.run(sql`insert into notifications (id, user_id, type, data) values (${'o' + i}, 'u1', ${type}, '{}')`);
    }
    await addNotice(db, 'o-stage', 'u1', 'stage_specialist', 'u2');
    // The old export / page charge statements, with their conflict target.
    await db.run(sql`insert into quota_ledger (id, user_id, case_uuid, event_id, source, counted_at, overage, cycle, reason, charged, event_at) values ('q1', 'u1', 'case-a', 'e1', 'plan', 5, 0, 1, 'first', 0, 4)
      on conflict (user_id, case_uuid, kind, cycle) do nothing`);
    await db.run(sql`insert into quota_ledger (id, user_id, case_uuid, event_id, source, counted_at, overage, cycle, reason, charged, event_at, kind) values ('q2', 'u1', 'case-a', 'e2', 'free_page', 5, 0, 1, 'first', 0, 4, 'patient_page')
      on conflict (user_id, case_uuid, kind, cycle) do nothing`);
    expect(await count(db, 'notifications')).toBe(8);
    expect(await count(db, 'quota_ledger')).toBe(2);
    close();
  });
});
