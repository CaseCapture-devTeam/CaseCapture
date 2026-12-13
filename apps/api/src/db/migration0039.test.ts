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
const TAG = '0039_share_medal';

type Db = ReturnType<typeof drizzle<typeof schema>>;
type Entry = { idx: number; tag: string };

const journal = () => JSON.parse(readFileSync(path.join(DRIZZLE, 'meta', '_journal.json'), 'utf8')) as { entries: Entry[] };

async function apply(db: Db, filter: (entry: Entry) => boolean): Promise<void> {
  for (const entry of journal().entries.filter(filter).sort((a, b) => a.idx - b.idx)) {
    const statements = readFileSync(path.join(DRIZZLE, `${entry.tag}.sql`), 'utf8')
      .split('--> statement-breakpoint')
      .map((part) => part.trim())
      .filter(Boolean);
    const items = statements.map((statement) => db.run(sql.raw(statement)));
    await db.batch(items as [(typeof items)[number], ...(typeof items)[number][]]);
  }
}

/** Every migration before this one (a later migration, like 0040, is not part of this database). */
async function before(): Promise<{ db: Db; close: () => void }> {
  const client = createClient({ url: ':memory:' });
  await client.execute('PRAGMA foreign_keys = ON');
  const db = drizzle(client, { schema });
  const mine = journal().entries.find((e) => e.tag === TAG)!.idx;
  await apply(db, (e) => e.idx < mine);
  return { db, close: () => client.close() };
}

const addUser = (db: Db, id: string) =>
  db.run(sql`insert into users (id, name, email, phone, password_hash, role) values (${id}, 'Dr ' || ${id}, ${id + '@example.com'}, ${'+2010000' + [...id].map((ch) => ch.charCodeAt(0)).join('')}, 'x', 'user')`);
const addNotice = (db: Db, id: string, userId: string, type: string, extra: { readAt?: number | null; actor?: string | null; at?: number } = {}) =>
  db.run(sql`insert into notifications (id, user_id, type, data, read_at, created_at, actor_id) values (${id}, ${userId}, ${type}, '{}', ${extra.readAt ?? null}, ${extra.at ?? 1000}, ${extra.actor ?? null})`);
const indexNames = async (db: Db, table: string) => (await db.all<{ name: string }>(sql.raw(`select name from pragma_index_list('${table}')`))).map((i) => i.name);
const NOTICES = sql`select id, user_id, type, data, read_at, created_at, actor_id from notifications order by id`;

describe('migration 0039 (share counter and medal: users.signup_share_owner and the share_signup notice)', () => {
  it('is in the journal and its snapshot chains to the snapshot before it', () => {
    const entries = journal().entries;
    expect(entries.some((e) => e.tag === TAG)).toBe(true);
    const read = (n: string) => JSON.parse(readFileSync(path.join(DRIZZLE, 'meta', `${n}_snapshot.json`), 'utf8')) as { id: string; prevId: string };
    const mine = read('0039');
    const previous = entries[entries.findIndex((e) => e.tag === TAG) - 1]!.tag.slice(0, 4);
    expect(mine.prevId).toBe(read(previous).id);
    expect(mine.id).not.toBe(read(previous).id);
  });

  it('adds one nullable, indexed column to users and leaves every existing account as it was', async () => {
    const { db, close } = await before();
    await addUser(db, 'u1');
    const rowsBefore = await db.all(sql`select * from users order by id`);
    await apply(db, (e) => e.tag === TAG);
    const columns = await db.all<{ name: string; notnull: number; dflt_value: unknown }>(sql`select name, "notnull", dflt_value from pragma_table_info('users') where name = 'signup_share_owner'`);
    expect(columns).toEqual([{ name: 'signup_share_owner', notnull: 0, dflt_value: null }]);
    expect(await db.all(sql`select * from users order by id`)).toEqual(rowsBefore.map((r) => ({ ...(r as object), signup_share_owner: null })));
    expect(await indexNames(db, 'users')).toContain('users_signup_share_owner_idx');
    const plan = await db.all<{ detail: string }>(sql`explain query plan select count(*) from users where signup_share_owner = 'u1' and email_verified_at is not null`);
    expect(plan.map((p) => p.detail).join(' ')).toContain('users_signup_share_owner_idx');
    close();
  });

  it('keeps every notice with every column (read time, data, owner, actor) and both indexes', async () => {
    const { db, close } = await before();
    await addUser(db, 'u1');
    await addUser(db, 'u2');
    await addNotice(db, 'n1', 'u1', 'payment_approved', { at: 1000 });
    await addNotice(db, 'n2', 'u1', 'shared_activity', { readAt: 5000, actor: 'u2', at: 2000 });
    await addNotice(db, 'n3', 'u2', 'team_promoted', { at: 3000 });
    const rowsBefore = await db.all(NOTICES);
    expect(rowsBefore).toHaveLength(3);
    await apply(db, (e) => e.tag === TAG);
    expect(await db.all(NOTICES)).toEqual(rowsBefore);
    const names = await indexNames(db, 'notifications');
    expect(names).toContain('notifications_user_read_idx');
    expect(names).toContain('notifications_actor_idx');
    // the owner's and the actor's foreign keys still behave: a deleted dentist takes their notices along, and is only forgotten as an actor
    await db.run(sql`delete from users where id = 'u2'`);
    expect(await db.all(sql`select id, actor_id from notifications order by id`)).toEqual([
      { id: 'n1', actor_id: null },
      { id: 'n2', actor_id: null },
    ]);
    close();
  });

  it('refuses the new notice type before it, accepts it after, and still refuses an unknown one (every shared type is in the check)', async () => {
    const { db, close } = await before();
    await addUser(db, 'u1');
    await expect(addNotice(db, 'a', 'u1', 'share_signup')).rejects.toThrow();
    await apply(db, (e) => e.tag === TAG);
    // The portfolio notice came with migration 0040: at this version it is still refused (migration0040.test.ts pins it).
    for (const [i, type] of NOTIFICATION_TYPES.filter((t) => t !== 'portfolio_taken_down' && t !== 'share_updated' && t !== 'share_ask' && t !== 'patient_low').entries()) await addNotice(db, `ok${i}`, 'u1', type);
    expect(NOTIFICATION_TYPES).toContain('share_signup');
    await expect(addNotice(db, 'bad', 'u1', 'share_signups')).rejects.toThrow();
    await expect(addNotice(db, 'bad2', 'u1', '')).rejects.toThrow();
    close();
  });

  it('leaves no leftover table of the rebuild', async () => {
    const { db, close } = await before();
    await apply(db, (e) => e.tag === TAG);
    const leftovers = (await db.all<{ name: string }>(sql`select name from sqlite_master where name like '\\_\\_new%' escape '\\'`)).map((t) => t.name);
    expect(leftovers).toEqual([]);
    close();
  });
});
