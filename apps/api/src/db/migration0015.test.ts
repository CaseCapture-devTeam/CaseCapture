import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import * as schema from './schema.js';

const DRIZZLE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../drizzle');
const TAG = '0015_account_mirror';

type Db = ReturnType<typeof drizzle<typeof schema>>;

const journal = () => JSON.parse(readFileSync(path.join(DRIZZLE, 'meta', '_journal.json'), 'utf8')) as { entries: { idx: number; tag: string }[] };

/** The statements of one migration file, with the comment lines taken out. */
const statementsOf = (tag: string): string[] =>
  readFileSync(path.join(DRIZZLE, `${tag}.sql`), 'utf8')
    .split('--> statement-breakpoint')
    .map((s) => s.replace(/^\s*--.*$/gm, '').trim())
    .filter(Boolean);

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

const one = async <T>(db: Db, query: ReturnType<typeof sql>): Promise<T> => (await db.all<T>(query))[0] as T;

async function freshAtVersion(maxIdxExclusive: number): Promise<{ db: Db; close: () => void }> {
  const client = createClient({ url: ':memory:' });
  await client.execute('PRAGMA foreign_keys = ON');
  const db = drizzle(client, { schema });
  await apply(db, (e) => e.idx < maxIdxExclusive);
  return { db, close: () => client.close() };
}

describe('migration 0015 (account mirror: users.drive_connected_at / drive_account_hint, user_prefs)', () => {
  it('comes right after the yearly-pool migration (0014)', () => {
    expect(journal().entries[14]).toMatchObject({ idx: 14, tag: '0014_yearly_pool' });
    expect(journal().entries[15]).toMatchObject({ idx: 15, tag: TAG });
  });

  it('is one CREATE TABLE and two plain ADD COLUMN statements (no table rebuild, no data steps)', () => {
    const statements = statementsOf(TAG);
    expect(statements).toHaveLength(3);
    expect(statements[0]).toMatch(/^CREATE TABLE `user_prefs`/);
    expect(statements.slice(1)).toEqual(['ALTER TABLE `users` ADD `drive_connected_at` integer;', 'ALTER TABLE `users` ADD `drive_account_hint` text;']);
    expect(statements.join('\n')).not.toMatch(/DROP TABLE|RENAME|INSERT INTO|UPDATE `|PRAGMA/i);
  });

  it('applies on top of 0014 data: every existing dentist gets null Drive columns and nothing else changes', async () => {
    const { db, close } = await freshAtVersion(15);
    await db.run(sql`insert into users (id, name, email, phone, password_hash, role, wallet_balance) values ('u1', 'Dr One', 'one@example.com', '+201000000001', 'x', 'user', 500)`);
    await db.run(sql`insert into users (id, name, email, phone, password_hash, role) values ('u2', 'Dr Two', 'two@example.com', '+201000000002', 'x', 'user')`);
    await apply(db, (e) => e.tag === TAG);
    expect(await db.all(sql`select id, name, wallet_balance, drive_connected_at, drive_account_hint from users order by id`)).toEqual([
      { id: 'u1', name: 'Dr One', wallet_balance: 500, drive_connected_at: null, drive_account_hint: null },
      { id: 'u2', name: 'Dr Two', wallet_balance: 0, drive_connected_at: null, drive_account_hint: null },
    ]);
    expect(await one<{ n: number }>(db, sql`select count(*) as n from user_prefs`)).toEqual({ n: 0 });
    close();
  });

  it('applies on a fresh database and keeps the users table checks (not rebuilt)', async () => {
    const { db, close } = await freshAtVersion(16);
    const ddl = (await one<{ sql: string }>(db, sql`select sql from sqlite_master where type = 'table' and name = 'users'`)).sql;
    for (const name of ['users_role_check', 'users_status_check', 'users_governorate_check', 'users_clinic_type_check', 'users_trial_limit_override_check', 'users_city_check']) {
      expect(ddl).toContain(name);
    }
    close();
  });

  it('the Drive columns hold a time and a hint', async () => {
    const { db, close } = await freshAtVersion(16);
    await db.run(sql`insert into users (id, name, email, phone, password_hash, role, drive_connected_at, drive_account_hint) values ('u1', 'Dr One', 'one@example.com', '+201000000001', 'x', 'user', 1790000000000, 'd***@gmail.com')`);
    expect(await one(db, sql`select drive_connected_at, drive_account_hint from users where id = 'u1'`)).toEqual({ drive_connected_at: 1790000000000, drive_account_hint: 'd***@gmail.com' });
    close();
  });

  it('user_prefs: one row per (dentist, key); an upsert replaces the value; any key is accepted by the table', async () => {
    const { db, close } = await freshAtVersion(16);
    await db.run(sql`insert into users (id, name, email, phone, password_hash, role) values ('u1', 'Dr One', 'one@example.com', '+201000000001', 'x', 'user')`);
    await db.run(sql`insert into users (id, name, email, phone, password_hash, role) values ('u2', 'Dr Two', 'two@example.com', '+201000000002', 'x', 'user')`);
    await db.run(sql`insert into user_prefs (user_id, key, value, updated_at) values ('u1', 'lang', '"en"', 1000)`);
    await expect(db.run(sql`insert into user_prefs (user_id, key, value, updated_at) values ('u1', 'lang', '"ar"', 2000)`)).rejects.toThrow();
    await db.run(
      sql`insert into user_prefs (user_id, key, value, updated_at) values ('u1', 'lang', '"ar"', 2000) on conflict (user_id, key) do update set value = excluded.value, updated_at = excluded.updated_at`,
    );
    await db.run(sql`insert into user_prefs (user_id, key, value, updated_at) values ('u2', 'lang', '"en"', 3000)`);
    await db.run(sql`insert into user_prefs (user_id, key, value, updated_at) values ('u1', 'somethingNew', 'true', 4000)`);
    expect(await db.all(sql`select user_id, key, value, updated_at from user_prefs order by user_id, key`)).toEqual([
      { user_id: 'u1', key: 'lang', value: '"ar"', updated_at: 2000 },
      { user_id: 'u1', key: 'somethingNew', value: 'true', updated_at: 4000 },
      { user_id: 'u2', key: 'lang', value: '"en"', updated_at: 3000 },
    ]);
    close();
  });

  it('user_prefs rows need a real dentist and disappear with the account', async () => {
    const { db, close } = await freshAtVersion(16);
    await expect(db.run(sql`insert into user_prefs (user_id, key, value, updated_at) values ('nobody', 'lang', '"en"', 1)`)).rejects.toThrow();
    await db.run(sql`insert into users (id, name, email, phone, password_hash, role) values ('u1', 'Dr One', 'one@example.com', '+201000000001', 'x', 'user')`);
    await db.run(sql`insert into user_prefs (user_id, key, value, updated_at) values ('u1', 'lang', '"en"', 1)`);
    await expect(db.run(sql`insert into user_prefs (user_id, key, value, updated_at) values ('u1', 'doctor', null, 1)`)).rejects.toThrow();
    await db.run(sql`delete from users where id = 'u1'`);
    expect(await one<{ n: number }>(db, sql`select count(*) as n from user_prefs`)).toEqual({ n: 0 });
    close();
  });
});
