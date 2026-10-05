import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import * as schema from './schema.js';

const DRIZZLE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../drizzle');
const TAG = '0018_team_promoted_notice';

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
const addNotice = (db: Db, id: string, userId: string, type: string) =>
  db.run(sql`insert into notifications (id, user_id, type, data, created_at) values (${id}, ${userId}, ${type}, '{}', 1000)`);

describe('migration 0018 (the team_promoted notice type)', () => {
  it('comes right after the share-links migration (0017)', () => {
    expect(journal().entries[17]).toMatchObject({ idx: 17, tag: '0017_share_links' });
    expect(journal().entries[18]).toMatchObject({ idx: 18, tag: TAG });
  });

  it('keeps every existing notice (and its read time) when the table is rebuilt', async () => {
    const { db, close } = await freshAtVersion(18);
    await addUser(db, 'u1');
    await addNotice(db, 'n1', 'u1', 'payment_approved');
    await addNotice(db, 'n2', 'u1', 'referral_reward');
    await db.run(sql`update notifications set read_at = 5000 where id = 'n2'`);
    await apply(db, (e) => e.tag === TAG);
    expect(await db.all(sql`select id, user_id, type, read_at, created_at from notifications order by id`)).toEqual([
      { id: 'n1', user_id: 'u1', type: 'payment_approved', read_at: null, created_at: 1000 },
      { id: 'n2', user_id: 'u1', type: 'referral_reward', read_at: 5000, created_at: 1000 },
    ]);
    close();
  });

  it('accepts the new type, still refuses an unknown one, and still deletes a dentist\'s notices with the account', async () => {
    const { db, close } = await freshAtVersion(19);
    await addUser(db, 'u1');
    await addNotice(db, 'n1', 'u1', 'team_promoted');
    await expect(addNotice(db, 'n2', 'u1', 'made_up')).rejects.toThrow();
    await expect(addNotice(db, 'n3', 'nobody', 'team_promoted')).rejects.toThrow();
    await db.run(sql`delete from users where id = 'u1'`);
    expect(await db.all(sql`select id from notifications`)).toEqual([]);
    close();
  });

  it('keeps the index the bell uses to find unread notices', async () => {
    const { db, close } = await freshAtVersion(19);
    expect((await db.all<{ name: string }>(sql`select name from pragma_index_list('notifications')`)).map((i) => i.name)).toContain('notifications_user_read_idx');
    close();
  });
});
