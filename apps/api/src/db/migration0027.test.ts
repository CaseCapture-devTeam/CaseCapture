import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { NOTIFICATION_TYPES } from '@casecapture/shared';
import * as schema from './schema.js';

const DRIZZLE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../drizzle');
const TAG = '0027_team_network';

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
const addCase = (db: Db, id: string, leadId: string) =>
  db.run(sql`insert into team_cases (id, lead_id, charge_ref, created_at, active_at, changed_at) values (${id}, ${leadId}, ${'ref-' + id}, 1000, 1000, 1000)`);
const addSuggestion = (db: Db, id: string, caseId: string, by: string, target: { user?: string | null; email?: string | null }, status = 'open') =>
  db.run(
    sql`insert into team_suggestions (id, team_case_id, by_user_id, target_user_id, target_email, status, created_at) values (${id}, ${caseId}, ${by}, ${target.user ?? null}, ${target.email ?? null}, ${status}, 1000)`,
  );
const addEmailInvite = (db: Db, id: string, caseId: string, email: string, by: string, over: { role?: string; accepted?: boolean; revoked?: boolean } = {}) =>
  db.run(
    sql`insert into team_email_invites (id, team_case_id, email, role, by_user_id, created_at, expires_at, accepted_at, revoked_at)
      values (${id}, ${caseId}, ${email}, ${over.role ?? 'viewer'}, ${by}, 1000, 2000, ${over.accepted ? 1500 : null}, ${over.revoked ? 1500 : null})`,
  );

const count = async (db: Db, table: string) => (await db.all<{ n: number }>(sql.raw(`select count(*) as n from ${table}`)))[0]!.n;
const indexNames = async (db: Db, table: string) => (await db.all<{ name: string }>(sql.raw(`select name from pragma_index_list('${table}')`))).map((i) => i.name);

const NEW_TYPES = ['shared_turn', 'shared_mention', 'shared_suggested'];

describe('migration 0027 (the team as a network)', () => {
  it('comes right after the account lock migration (0026)', () => {
    expect(journal().entries[26]).toMatchObject({ idx: 26, tag: '0026_team_account_lock' });
    expect(journal().entries[27]).toMatchObject({ idx: 27, tag: TAG });
  });

  it('keeps every existing notice (read time, data, owner, actor) when notifications is rebuilt, and both indexes', async () => {
    const { db, close } = await freshAtVersion(27);
    await addUser(db, 'u1');
    await addUser(db, 'u2');
    await db.run(sql`insert into notifications (id, user_id, type, data, created_at) values ('n1', 'u1', 'payment_approved', '{"kind":"pack","cases":5}', 1000)`);
    await db.run(sql`insert into notifications (id, user_id, type, data, read_at, created_at, actor_id) values ('n2', 'u1', 'shared_activity', '{"teamCaseId":"AbCd_fGh-JkLmNoP","fromName":"Dr u2","kind":"comment"}', 5000, 2000, 'u2')`);
    await db.run(sql`insert into notifications (id, user_id, type, data, created_at) values ('n3', 'u2', 'team_promoted', '{"role":"support"}', 3000)`);
    await apply(db, (e) => e.tag === TAG);
    expect(await db.all(sql`select id, user_id, type, data, read_at, created_at, actor_id from notifications order by id`)).toEqual([
      { id: 'n1', user_id: 'u1', type: 'payment_approved', data: '{"kind":"pack","cases":5}', read_at: null, created_at: 1000, actor_id: null },
      { id: 'n2', user_id: 'u1', type: 'shared_activity', data: '{"teamCaseId":"AbCd_fGh-JkLmNoP","fromName":"Dr u2","kind":"comment"}', read_at: 5000, created_at: 2000, actor_id: 'u2' },
      { id: 'n3', user_id: 'u2', type: 'team_promoted', data: '{"role":"support"}', read_at: null, created_at: 3000, actor_id: null },
    ]);
    const names = await indexNames(db, 'notifications');
    expect(names).toContain('notifications_user_read_idx');
    expect(names).toContain('notifications_actor_idx');
    close();
  });

  it('accepts every notice type the shared list names (old and new), still refuses an unknown one, and the foreign keys still hold', async () => {
    const { db, close } = await freshAtVersion(28);
    await addUser(db, 'u1');
    await addUser(db, 'u2');
    expect(NOTIFICATION_TYPES).toEqual(expect.arrayContaining(NEW_TYPES));
    // `share_signup` (migration 0039) and the portfolio notice (migration 0040) came later; at this version they are still refused, which their own migration tests pin.
    const known = NOTIFICATION_TYPES.filter((type) => type !== 'share_signup' && type !== 'portfolio_taken_down' && type !== 'share_updated' && type !== 'share_ask' && type !== 'patient_low');
    for (const [i, type] of known.entries()) await addNotice(db, `n${i}`, 'u1', type, 'u2');
    await expect(addNotice(db, 'bad1', 'u1', 'shared_made_up')).rejects.toThrow();
    await expect(addNotice(db, 'bad2', 'nobody', 'shared_turn')).rejects.toThrow();
    await expect(addNotice(db, 'bad3', 'u1', 'shared_mention', 'nobody')).rejects.toThrow();
    // The sender's account going away empties the actor only; the recipient's account going away takes the notices.
    await db.run(sql`delete from users where id = 'u2'`);
    expect(await count(db, 'notifications')).toBe(known.length);
    expect(await db.all(sql`select count(*) as n from notifications where actor_id is not null`)).toEqual([{ n: 0 }]);
    await db.run(sql`delete from users where id = 'u1'`);
    expect(await count(db, 'notifications')).toBe(0);
    close();
  });

  it('before the migration the new types are refused (so the rebuild is what widens the check)', async () => {
    const { db, close } = await freshAtVersion(27);
    await addUser(db, 'u1');
    for (const type of NEW_TYPES) await expect(addNotice(db, 'x' + type, 'u1', type)).rejects.toThrow();
    close();
  });

  it('adds exactly the three tables, with the indexes the design lists', async () => {
    const { db, close } = await freshAtVersion(28);
    const tables = (await db.all<{ name: string }>(sql`select name from sqlite_master where type = 'table' and name in ('team_suggestions', 'team_email_invites', 'team_mail_log')`)).map((t) => t.name).sort();
    expect(tables).toEqual(['team_email_invites', 'team_mail_log', 'team_suggestions']);
    expect(await indexNames(db, 'team_suggestions')).toEqual(expect.arrayContaining(['team_suggestions_case_status_idx', 'team_suggestions_open_user_unique', 'team_suggestions_open_email_unique']));
    expect(await indexNames(db, 'team_email_invites')).toEqual(expect.arrayContaining(['team_email_invites_live_unique', 'team_email_invites_email_idx']));
    expect((await indexNames(db, 'team_mail_log')).some((n) => n.startsWith('sqlite_autoindex_team_mail_log'))).toBe(true);
    close();
  });

  it('team_suggestions: status default and check, exactly one target kind, one OPEN suggestion per (case, target user) and per (case, target e-mail)', async () => {
    const { db, close } = await freshAtVersion(28);
    for (const u of ['lead', 'm1', 'm2', 'dr']) await addUser(db, u);
    await addCase(db, 'c1', 'lead');
    await addCase(db, 'c2', 'lead');
    await addSuggestion(db, 's1', 'c1', 'm1', { user: 'dr' });
    expect(await db.all(sql`select status, decided_at from team_suggestions where id = 's1'`)).toEqual([{ status: 'open', decided_at: null }]);
    // the same colleague again, from anyone, while the first is open
    await expect(addSuggestion(db, 's2', 'c1', 'm2', { user: 'dr' })).rejects.toThrow();
    // another case: fine
    await addSuggestion(db, 's3', 'c2', 'm1', { user: 'dr' });
    // e-mail targets are unique among open ones too
    await addSuggestion(db, 's4', 'c1', 'm1', { email: 'sara@example.com' });
    await expect(addSuggestion(db, 's5', 'c1', 'm2', { email: 'sara@example.com' })).rejects.toThrow();
    await addSuggestion(db, 's6', 'c1', 'm2', { email: 'other@example.com' });
    // once decided, the same target may be suggested again
    await db.run(sql`update team_suggestions set status = 'declined', decided_at = 2000 where id = 's1'`);
    await addSuggestion(db, 's7', 'c1', 'm2', { user: 'dr' });
    await db.run(sql`update team_suggestions set status = 'approved', decided_at = 2500 where id = 's4'`);
    await addSuggestion(db, 's8', 'c1', 'm2', { email: 'sara@example.com' });
    // closed rows do not clash with each other
    await db.run(sql`update team_suggestions set status = 'declined' where id = 's7'`);
    await addSuggestion(db, 's9', 'c1', 'm1', { user: 'dr' }, 'declined');
    // exactly one target kind
    await expect(addSuggestion(db, 'b1', 'c2', 'm1', {})).rejects.toThrow();
    await expect(addSuggestion(db, 'b2', 'c2', 'm1', { user: 'dr', email: 'x@example.com' })).rejects.toThrow();
    // status check
    await expect(addSuggestion(db, 'b3', 'c2', 'm1', { email: 'y@example.com' }, 'waiting')).rejects.toThrow();
    // foreign keys
    await expect(addSuggestion(db, 'b4', 'nocase', 'm1', { user: 'dr' })).rejects.toThrow();
    await expect(addSuggestion(db, 'b5', 'c2', 'nobody', { email: 'z@example.com' })).rejects.toThrow();
    await expect(addSuggestion(db, 'b6', 'c2', 'm1', { user: 'nobody' })).rejects.toThrow();
    close();
  });

  it('team_email_invites: lower-case address and role stored as given, one LIVE invitation per (case, e-mail), a closed one frees the address', async () => {
    const { db, close } = await freshAtVersion(28);
    for (const u of ['lead', 'sara']) await addUser(db, u);
    await addCase(db, 'c1', 'lead');
    await addCase(db, 'c2', 'lead');
    await addEmailInvite(db, 'i1', 'c1', 'sara@example.com', 'lead', { role: 'contributor' });
    await db.run(sql`update team_email_invites set stage_grant = 'AAAA' where id = 'i1'`);
    expect(await db.all(sql`select email, role, stage_grant, accepted_user_id, accepted_at, revoked_at, expires_at from team_email_invites`)).toEqual([
      { email: 'sara@example.com', role: 'contributor', stage_grant: 'AAAA', accepted_user_id: null, accepted_at: null, revoked_at: null, expires_at: 2000 },
    ]);
    await expect(addEmailInvite(db, 'i2', 'c1', 'sara@example.com', 'lead')).rejects.toThrow(); // second live one
    await addEmailInvite(db, 'i3', 'c2', 'sara@example.com', 'lead'); // another case
    await addEmailInvite(db, 'i4', 'c1', 'other@example.com', 'lead'); // another address
    await db.run(sql`update team_email_invites set revoked_at = 3000 where id = 'i1'`);
    await addEmailInvite(db, 'i5', 'c1', 'sara@example.com', 'lead'); // revoked: the address is free
    await db.run(sql`update team_email_invites set accepted_user_id = 'sara', accepted_at = 3500 where id = 'i5'`);
    await addEmailInvite(db, 'i6', 'c1', 'sara@example.com', 'lead'); // accepted: free again
    // closed rows may pile up
    await addEmailInvite(db, 'i7', 'c1', 'sara@example.com', 'lead', { revoked: true });
    await addEmailInvite(db, 'i8', 'c1', 'sara@example.com', 'lead', { accepted: true });
    // role check, foreign keys
    await expect(addEmailInvite(db, 'b1', 'c2', 'x@example.com', 'lead', { role: 'lead' })).rejects.toThrow();
    await expect(addEmailInvite(db, 'b2', 'nocase', 'x@example.com', 'lead')).rejects.toThrow();
    await expect(addEmailInvite(db, 'b3', 'c2', 'x@example.com', 'nobody')).rejects.toThrow();
    // the look-up at registration is indexed by e-mail
    const plan = await db.all<{ detail: string }>(sql`explain query plan select id from team_email_invites where email = 'sara@example.com'`);
    expect(plan.map((p) => p.detail).join(' ')).toContain('team_email_invites_email_idx');
    close();
  });

  it('team_mail_log: one row per (user key, case, day), no foreign keys', async () => {
    const { db, close } = await freshAtVersion(28);
    const put = (key: string, caseId: string, day: string) => db.run(sql`insert or ignore into team_mail_log (user_key, team_case_id, day, created_at) values (${key}, ${caseId}, ${day}, 1000)`);
    expect((await put('u1', 'c1', '2026-10-08')).rowsAffected).toBe(1);
    expect((await put('u1', 'c1', '2026-10-08')).rowsAffected).toBe(0); // the guard: already mailed today
    expect((await put('u1', 'c1', '2026-10-09')).rowsAffected).toBe(1);
    expect((await put('u1', 'c2', '2026-10-08')).rowsAffected).toBe(1);
    expect((await put('u2', 'c1', '2026-10-08')).rowsAffected).toBe(1);
    expect((await put('email:sara@example.com', 'c1', '2026-10-08')).rowsAffected).toBe(1);
    await expect(db.run(sql`insert into team_mail_log (user_key, team_case_id, day, created_at) values ('u1', 'c1', '2026-10-08', 1)`)).rejects.toThrow();
    await expect(db.run(sql`insert into team_mail_log (user_key, team_case_id, day) values ('u9', 'c1', '2026-10-08')`)).rejects.toThrow(); // created_at is required
    // pruning by day
    await db.run(sql`delete from team_mail_log where day < '2026-10-09'`);
    expect(await count(db, 'team_mail_log')).toBe(1);
    close();
  });

  it('deleting a case takes its suggestions and e-mail invitations; deleting a person takes theirs; mail-log rows never block a deletion', async () => {
    const { db, close } = await freshAtVersion(28);
    for (const u of ['lead', 'm1', 'dr', 'sara']) await addUser(db, u);
    await addCase(db, 'c1', 'lead');
    await addCase(db, 'c2', 'lead');
    await addSuggestion(db, 's1', 'c1', 'm1', { user: 'dr' });
    await addSuggestion(db, 's2', 'c1', 'm1', { email: 'a@example.com' });
    await addSuggestion(db, 's3', 'c2', 'm1', { user: 'dr' });
    await addEmailInvite(db, 'i1', 'c1', 'a@example.com', 'lead');
    await addEmailInvite(db, 'i2', 'c2', 'a@example.com', 'lead');
    await db.run(sql`insert into team_mail_log (user_key, team_case_id, day, created_at) values ('dr', 'c1', '2026-10-08', 1)`);
    await db.run(sql`delete from team_cases where id = 'c1'`);
    expect(await db.all(sql`select id from team_suggestions order by id`)).toEqual([{ id: 's3' }]);
    expect(await db.all(sql`select id from team_email_invites order by id`)).toEqual([{ id: 'i2' }]);
    expect(await count(db, 'team_mail_log')).toBe(1);
    // a suggested dentist's account going away removes the suggestion; the suggester's too
    await db.run(sql`delete from users where id = 'dr'`);
    expect(await count(db, 'team_suggestions')).toBe(0);
    // the accepting account going away keeps the invitation (accepted_user_id is emptied)
    await db.run(sql`update team_email_invites set accepted_user_id = 'sara', accepted_at = 3000 where id = 'i2'`);
    await db.run(sql`delete from users where id = 'sara'`);
    expect(await db.all(sql`select id, accepted_user_id, accepted_at from team_email_invites`)).toEqual([{ id: 'i2', accepted_user_id: null, accepted_at: 3000 }]);
    // the lead's account going away takes the case and everything under it
    await db.run(sql`delete from users where id = 'lead'`);
    expect(await count(db, 'team_cases')).toBe(0);
    expect(await count(db, 'team_email_invites')).toBe(0);
    close();
  });
});
