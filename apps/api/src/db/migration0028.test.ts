import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import * as schema from './schema.js';

const DRIZZLE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../drizzle');
const TAG = '0028_push_subscriptions';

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
const addSub = (db: Db, id: string, userId: string, endpoint: string, over: { lang?: string; failedAt?: number | null } = {}) =>
  db.run(
    sql`insert into push_subscriptions (id, user_id, endpoint, p256dh, auth, lang, created_at, seen_at, failed_at) values (${id}, ${userId}, ${endpoint}, 'k', 'a', ${over.lang ?? 'en'}, 1000, 1000, ${over.failedAt ?? null})`,
  );
const count = async (db: Db, table: string) => (await db.all<{ n: number }>(sql.raw(`select count(*) as n from ${table}`)))[0]!.n;

describe('migration 0028 (phone notifications)', () => {
  it('comes right after the team network migration (0027) and is the newest', () => {
    expect(journal().entries[27]).toMatchObject({ idx: 27, tag: '0027_team_network' });
    expect(journal().entries[28]).toMatchObject({ idx: 28, tag: TAG });
  });

  it('only adds push_subscriptions: nothing else changes, and it is not there before', async () => {
    const before = await freshAtVersion(28);
    expect(await before.db.all(sql`select name from sqlite_master where name = 'push_subscriptions'`)).toEqual([]);
    const tablesBefore = (await before.db.all<{ name: string }>(sql`select name from sqlite_master where type = 'table' order by name`)).map((t) => t.name);
    await apply(before.db, (e) => e.tag === TAG);
    const tablesAfter = (await before.db.all<{ name: string }>(sql`select name from sqlite_master where type = 'table' order by name`)).map((t) => t.name);
    expect(tablesAfter.filter((n) => !tablesBefore.includes(n))).toEqual(['push_subscriptions']);
    expect(tablesBefore.filter((n) => !tablesAfter.includes(n))).toEqual([]);
    before.close();
  });

  it('has the columns of the design, with the user index, a unique endpoint and failed_at empty by default', async () => {
    const { db, close } = await freshAtVersion(29);
    const columns = await db.all<{ name: string; type: string; notnull: number }>(sql`select name, type, "notnull" from pragma_table_info('push_subscriptions')`);
    expect(columns.map((c) => [c.name, c.type.toLowerCase(), c.notnull])).toEqual([
      ['id', 'text', 1],
      ['user_id', 'text', 1],
      ['endpoint', 'text', 1],
      ['p256dh', 'text', 1],
      ['auth', 'text', 1],
      ['lang', 'text', 1],
      ['created_at', 'integer', 1],
      ['seen_at', 'integer', 1],
      ['failed_at', 'integer', 0],
    ]);
    const indexes = await db.all<{ name: string; unique: number }>(sql`select name, "unique" from pragma_index_list('push_subscriptions')`);
    expect(indexes.find((i) => i.name === 'push_subscriptions_endpoint_unique')?.unique).toBe(1);
    expect(indexes.map((i) => i.name)).toContain('push_subscriptions_user_idx');
    const plan = await db.all<{ detail: string }>(sql`explain query plan select id from push_subscriptions where user_id = 'u1'`);
    expect(plan.map((p) => p.detail).join(' ')).toContain('push_subscriptions_user_idx');
    await addUser(db, 'u1');
    await addSub(db, 's1', 'u1', 'https://push.example.net/1');
    expect(await db.all(sql`select failed_at from push_subscriptions`)).toEqual([{ failed_at: null }]);
    close();
  });

  it('refuses a second row for one endpoint (even for another account), an unknown language and an unknown account', async () => {
    const { db, close } = await freshAtVersion(29);
    await addUser(db, 'u1');
    await addUser(db, 'u2');
    await addSub(db, 's1', 'u1', 'https://push.example.net/1', { lang: 'ar' });
    await expect(addSub(db, 's2', 'u2', 'https://push.example.net/1')).rejects.toThrow();
    await expect(addSub(db, 's3', 'u1', 'https://push.example.net/1')).rejects.toThrow();
    await addSub(db, 's4', 'u1', 'https://push.example.net/2');
    await expect(addSub(db, 's5', 'u1', 'https://push.example.net/3', { lang: 'fr' })).rejects.toThrow();
    await expect(addSub(db, 's6', 'nobody', 'https://push.example.net/4')).rejects.toThrow();
    // moving an endpoint to another account is an upsert on the endpoint
    await db.run(sql`insert into push_subscriptions (id, user_id, endpoint, p256dh, auth, lang, created_at, seen_at) values ('new', 'u2', 'https://push.example.net/1', 'k2', 'a2', 'en', 2000, 2000)
      on conflict (endpoint) do update set user_id = excluded.user_id, p256dh = excluded.p256dh, seen_at = excluded.seen_at, failed_at = null`);
    expect(await db.all(sql`select id, user_id, p256dh, created_at, seen_at from push_subscriptions where endpoint = 'https://push.example.net/1'`)).toEqual([
      { id: 's1', user_id: 'u2', p256dh: 'k2', created_at: 1000, seen_at: 2000 },
    ]);
    close();
  });

  it('deleting an account takes its devices and only its devices', async () => {
    const { db, close } = await freshAtVersion(29);
    await addUser(db, 'u1');
    await addUser(db, 'u2');
    await addSub(db, 's1', 'u1', 'https://push.example.net/1');
    await addSub(db, 's2', 'u1', 'https://push.example.net/2');
    await addSub(db, 's3', 'u2', 'https://push.example.net/3');
    await db.run(sql`delete from users where id = 'u1'`);
    expect(await db.all(sql`select id from push_subscriptions`)).toEqual([{ id: 's3' }]);
    expect(await count(db, 'push_subscriptions')).toBe(1);
    close();
  });
});
