import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import * as schema from './schema.js';

const DRIZZLE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../drizzle');
const TAG = '0017_share_links';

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
const addShare = (db: Db, id: string, userId: string, storageKey: string, size = 100) =>
  db.run(sql`insert into share_links (id, user_id, storage_key, size, created_at) values (${id}, ${userId}, ${storageKey}, ${size}, 1000)`);

describe('migration 0017 (share links and the sign-up source)', () => {
  it('comes right after the reward-gifts migration (0016)', () => {
    expect(journal().entries[16]).toMatchObject({ idx: 16, tag: '0016_reward_gifts' });
    expect(journal().entries[17]).toMatchObject({ idx: 17, tag: TAG });
  });

  it('is one new table, its two indexes and one plain ADD COLUMN (no rebuild, no data step)', () => {
    const text = readFileSync(path.join(DRIZZLE, `${TAG}.sql`), 'utf8');
    const statements = text
      .split('--> statement-breakpoint')
      .map((s) => s.replace(/^\s*--.*$/gm, '').trim())
      .filter(Boolean);
    expect(statements).toHaveLength(4);
    expect(statements[0]).toMatch(/^CREATE TABLE `share_links`/);
    expect(statements[1]).toMatch(/^CREATE UNIQUE INDEX `share_links_storage_key_unique` ON `share_links` \(`storage_key`\);$/);
    expect(statements[2]).toMatch(/^CREATE INDEX `share_links_user_created_idx` ON `share_links` \(`user_id`,`created_at`\);$/);
    expect(statements[3]).toBe('ALTER TABLE `users` ADD `signup_source` text;');
    expect(statements.join('\n')).not.toMatch(/DROP TABLE|RENAME|INSERT INTO|UPDATE `|PRAGMA/i);
  });

  it('applies on top of existing accounts: they keep every column and get a NULL sign-up source', async () => {
    const { db, close } = await freshAtVersion(17);
    await addUser(db, 'u1');
    await db.run(sql`update users set referral_code = 'ABCDEFG' where id = 'u1'`);
    await apply(db, (e) => e.tag === TAG);
    expect(await db.all(sql`select id, email, referral_code, signup_source from users`)).toEqual([{ id: 'u1', email: 'u1@example.com', referral_code: 'ABCDEFG', signup_source: null }]);
    close();
  });

  it('creates share_links with exactly the columns that can hold nothing about a case', async () => {
    const { db, close } = await freshAtVersion(18);
    const columns = (await db.all<{ name: string }>(sql`select name from pragma_table_info('share_links') order by cid`)).map((c) => c.name);
    expect(columns).toEqual(['id', 'user_id', 'storage_key', 'size', 'created_at', 'first_opened_at', 'revoked_at', 'open_count', 'last_opened_at']);
    close();
  });

  it('refuses an empty or negative size, a repeated storage key and an unknown owner; defaults the open count to 0', async () => {
    const { db, close } = await freshAtVersion(18);
    await addUser(db, 'u1');
    await addShare(db, 's1', 'u1', 'key1');
    await expect(addShare(db, 's2', 'u1', 'key2', 0)).rejects.toThrow();
    await expect(addShare(db, 's3', 'u1', 'key3', -5)).rejects.toThrow();
    await expect(addShare(db, 's4', 'u1', 'key1')).rejects.toThrow(); // storage key is unique
    await expect(addShare(db, 's1', 'u1', 'key9')).rejects.toThrow(); // id is the primary key
    await expect(addShare(db, 's5', 'nobody', 'key5')).rejects.toThrow(); // foreign key
    expect(await db.all(sql`select id, open_count, first_opened_at, revoked_at, last_opened_at from share_links`)).toEqual([{ id: 's1', open_count: 0, first_opened_at: null, revoked_at: null, last_opened_at: null }]);
    close();
  });

  it("deleting a dentist deletes their links' rows (the bytes are removed by the lazy purge / the store's expiry)", async () => {
    const { db, close } = await freshAtVersion(18);
    await addUser(db, 'u1');
    await addUser(db, 'u2');
    await addShare(db, 's1', 'u1', 'key1');
    await addShare(db, 's2', 'u2', 'key2');
    await db.run(sql`delete from users where id = 'u1'`);
    expect((await db.all<{ id: string }>(sql`select id from share_links`)).map((r) => r.id)).toEqual(['s2']);
    close();
  });

  it('the sign-up source column accepts text and NULL (the allowed values are checked in code)', async () => {
    const { db, close } = await freshAtVersion(18);
    await addUser(db, 'u1');
    await db.run(sql`update users set signup_source = 'share' where id = 'u1'`);
    expect(await db.all(sql`select signup_source from users`)).toEqual([{ signup_source: 'share' }]);
    close();
  });
});
