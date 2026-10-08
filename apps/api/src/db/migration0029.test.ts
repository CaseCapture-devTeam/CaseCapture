import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { TEAM_ENTRY_KINDS } from '@casecapture/shared';
import * as schema from './schema.js';

const DRIZZLE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../drizzle');
const TAG = '0029_team_chart_entries';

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
const addCase = (db: Db, id: string, leadId: string) =>
  db.run(sql`insert into team_cases (id, lead_id, charge_ref, created_at, active_at, changed_at) values (${id}, ${leadId}, ${'ref-' + id}, 1000, 1000, 1000)`);
const addEntry = (db: Db, caseId: string, id: string, authorId: string, kind = 'comment', data = 'AAAA') =>
  db.run(sql`insert into team_entries (team_case_id, id, author_id, kind, data, created_at) values (${caseId}, ${id}, ${authorId}, ${kind}, ${data}, 1000)`);

const indexNames = async (db: Db, table: string) => (await db.all<{ name: string }>(sql.raw(`select name from pragma_index_list('${table}')`))).map((i) => i.name);
const counter = async (db: Db) => (await db.all<{ seq: number }>(sql`select seq from sqlite_sequence where name = 'team_entries'`))[0]?.seq;

describe('migration 0029 (colleagues edit the tooth charts: the sixth entry kind)', () => {
  it('comes right after the push subscriptions migration (0028) and is the newest', () => {
    expect(journal().entries[28]).toMatchObject({ idx: 28, tag: '0028_push_subscriptions' });
    expect(journal().entries[29]).toMatchObject({ idx: 29, tag: TAG });
    expect(journal().entries.length).toBe(30);
  });

  it('keeps every entry with every column and its seq, and the indexes, when team_entries is rebuilt', async () => {
    const { db, close } = await freshAtVersion(29);
    await addUser(db, 'u1');
    await addUser(db, 'u2');
    await addCase(db, 'c1', 'u1');
    await addCase(db, 'c2', 'u1');
    await addEntry(db, 'c1', 'e1', 'u1', 'comment', 'CIPHER-ONE');
    await addEntry(db, 'c2', 'e1', 'u2', 'step', 'CIPHER-TWO');
    await addEntry(db, 'c1', 'e2', 'u2', 'photo', 'CIPHER-THREE');
    await db.run(sql`update team_entries set created_at = 7000 where team_case_id = 'c1' and id = 'e2'`);
    const before = await db.all(sql`select seq, team_case_id, id, author_id, kind, data, created_at from team_entries order by seq`);
    expect(before).toHaveLength(3);
    await apply(db, (e) => e.tag === TAG);
    expect(await db.all(sql`select seq, team_case_id, id, author_id, kind, data, created_at from team_entries order by seq`)).toEqual(before);
    const names = await indexNames(db, 'team_entries');
    expect(names).toContain('team_entries_case_id_unique');
    expect(names).toContain('team_entries_case_seq_idx');
    // the unique (case, id) still holds
    await expect(addEntry(db, 'c1', 'e1', 'u1')).rejects.toThrow();
    await addEntry(db, 'c2', 'e2', 'u1'); // the same writer id in another case is fine
    // the read the app makes is still indexed
    const plan = await db.all<{ detail: string }>(sql`explain query plan select seq from team_entries where team_case_id = 'c1' and seq > 0 order by seq`);
    expect(plan.map((p) => p.detail).join(' ')).toContain('team_entries_case_seq_idx');
    close();
  });

  it('keeps the AUTOINCREMENT counter: a number that was handed out is never handed out again, even when its row is gone', async () => {
    const { db, close } = await freshAtVersion(29);
    await addUser(db, 'u1');
    await addCase(db, 'c1', 'u1');
    await addCase(db, 'c2', 'u1');
    await addEntry(db, 'c1', 'e1', 'u1');
    await addEntry(db, 'c1', 'e2', 'u1');
    await addEntry(db, 'c2', 'e3', 'u1');
    await addEntry(db, 'c2', 'e4', 'u1');
    // A stopped case takes its entries with it: the counter stays at 4 although the highest row left is 2.
    await db.run(sql`delete from team_cases where id = 'c2'`);
    expect((await db.all<{ seq: number }>(sql`select max(seq) as seq from team_entries`))[0]!.seq).toBe(2);
    expect(await counter(db)).toBe(4);
    await apply(db, (e) => e.tag === TAG);
    expect(await counter(db)).toBe(4);
    await addCase(db, 'c3', 'u1');
    await addEntry(db, 'c3', 'e5', 'u1', 'chart');
    expect(await db.all(sql`select seq, id from team_entries where id = 'e5'`)).toEqual([{ seq: 5, id: 'e5' }]);
    // the old counter row is gone with the old table: exactly one row for the name
    expect(await db.all(sql`select count(*) as n from sqlite_sequence where name in ('team_entries', '__new_team_entries')`)).toEqual([{ n: 1 }]);
    close();
  });

  it('an empty table still gets a working counter, and a table that never had a row starts at 1', async () => {
    const empty = await freshAtVersion(29);
    await addUser(empty.db, 'u1');
    await addCase(empty.db, 'c1', 'u1');
    await apply(empty.db, (e) => e.tag === TAG);
    await addEntry(empty.db, 'c1', 'e1', 'u1', 'chart');
    expect(await empty.db.all(sql`select seq from team_entries`)).toEqual([{ seq: 1 }]);
    empty.close();

    const used = await freshAtVersion(29);
    await addUser(used.db, 'u1');
    await addCase(used.db, 'c1', 'u1');
    await addEntry(used.db, 'c1', 'e1', 'u1');
    await used.db.run(sql`delete from team_cases where id = 'c1'`);
    expect(await counter(used.db)).toBe(1);
    await apply(used.db, (e) => e.tag === TAG);
    expect(await counter(used.db)).toBe(1);
    await addCase(used.db, 'c2', 'u1');
    await addEntry(used.db, 'c2', 'e2', 'u1');
    expect(await used.db.all(sql`select seq from team_entries`)).toEqual([{ seq: 2 }]);
    used.close();
  });

  it('accepts the new word `chart` and every other kind the shared list names, still refuses an unknown word, and the foreign keys still hold', async () => {
    const { db, close } = await freshAtVersion(30);
    await addUser(db, 'u1');
    await addUser(db, 'u2');
    await addCase(db, 'c1', 'u1');
    expect([...TEAM_ENTRY_KINDS]).toEqual(['step', 'comment', 'proposal', 'decision', 'photo', 'chart']);
    for (const [i, kind] of TEAM_ENTRY_KINDS.entries()) await addEntry(db, 'c1', `k${i}`, 'u2', kind);
    await expect(addEntry(db, 'c1', 'bad1', 'u2', 'journal')).rejects.toThrow();
    await expect(addEntry(db, 'c1', 'bad2', 'u2', 'Chart')).rejects.toThrow();
    await expect(addEntry(db, 'c1', 'bad3', 'u2', '')).rejects.toThrow();
    await expect(addEntry(db, 'nocase', 'bad4', 'u2', 'chart')).rejects.toThrow();
    await expect(addEntry(db, 'c1', 'bad5', 'nobody', 'chart')).rejects.toThrow();
    // a deleted author / case takes the entries (the cascade the old table had)
    await db.run(sql`delete from users where id = 'u2'`);
    expect(await db.all(sql`select count(*) as n from team_entries`)).toEqual([{ n: 0 }]);
    close();
  });

  it('before the migration the word is refused (so the rebuild is what widens the check)', async () => {
    const { db, close } = await freshAtVersion(29);
    await addUser(db, 'u1');
    await addCase(db, 'c1', 'u1');
    await expect(addEntry(db, 'c1', 'e1', 'u1', 'chart')).rejects.toThrow();
    close();
  });

  it('a stopped case still takes its entries, and no other table changed', async () => {
    const { db, close } = await freshAtVersion(30);
    await addUser(db, 'u1');
    await addCase(db, 'c1', 'u1');
    await addEntry(db, 'c1', 'e1', 'u1', 'chart');
    await db.run(sql`delete from team_cases where id = 'c1'`);
    expect(await db.all(sql`select count(*) as n from team_entries`)).toEqual([{ n: 0 }]);
    const tables = (await db.all<{ name: string }>(sql`select name from sqlite_master where type = 'table' and name like '\\_\\_new%' escape '\\'`)).map((t) => t.name);
    expect(tables).toEqual([]);
    close();
  });
});
