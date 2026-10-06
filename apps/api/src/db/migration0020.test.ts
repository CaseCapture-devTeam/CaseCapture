import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import * as schema from './schema.js';

const DRIZZLE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../drizzle');
const TAG = '0020_patient_pages';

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
const addPage = (db: Db, id: string, userId: string, storageKey: string, size = 100) =>
  db.run(sql`insert into patient_pages (id, user_id, storage_key, size, created_at, updated_at) values (${id}, ${userId}, ${storageKey}, ${size}, 1000, 1000)`);

describe('migration 0020 (patient pages)', () => {
  it('comes right after the share-visits migration (0019)', () => {
    expect(journal().entries[19]).toMatchObject({ idx: 19, tag: '0019_share_visits' });
    expect(journal().entries[20]).toMatchObject({ idx: 20, tag: TAG });
  });

  it('is one new table and its two indexes (no rebuild, no data step)', () => {
    const text = readFileSync(path.join(DRIZZLE, `${TAG}.sql`), 'utf8');
    const statements = text
      .split('--> statement-breakpoint')
      .map((s) => s.replace(/^\s*--.*$/gm, '').trim())
      .filter(Boolean);
    expect(statements).toHaveLength(3);
    expect(statements[0]).toMatch(/^CREATE TABLE `patient_pages`/);
    expect(statements[1]).toMatch(/^CREATE UNIQUE INDEX `patient_pages_storage_key_unique` ON `patient_pages` \(`storage_key`\);$/);
    expect(statements[2]).toMatch(/^CREATE INDEX `patient_pages_user_updated_idx` ON `patient_pages` \(`user_id`,`updated_at`\);$/);
    expect(statements.join('\n')).not.toMatch(/DROP TABLE|RENAME|INSERT INTO|UPDATE `|ALTER TABLE|PRAGMA/i);
  });

  it('applies on top of existing accounts without touching them', async () => {
    const { db, close } = await freshAtVersion(20);
    await addUser(db, 'u1');
    await apply(db, (e) => e.tag === TAG);
    expect(await db.all(sql`select id, email from users`)).toEqual([{ id: 'u1', email: 'u1@example.com' }]);
    close();
  });

  it('creates patient_pages with exactly the columns that can hold nothing about a patient', async () => {
    const { db, close } = await freshAtVersion(21);
    const columns = (await db.all<{ name: string }>(sql`select name from pragma_table_info('patient_pages') order by cid`)).map((c) => c.name);
    expect(columns).toEqual(['id', 'user_id', 'storage_key', 'size', 'created_at', 'updated_at', 'revoked_at', 'open_count', 'last_opened_at']);
    close();
  });

  it('refuses an empty or negative size, a repeated storage key and an unknown owner; defaults the open count to 0', async () => {
    const { db, close } = await freshAtVersion(21);
    await addUser(db, 'u1');
    await addPage(db, 'p1', 'u1', 'key1');
    await expect(addPage(db, 'p2', 'u1', 'key2', 0)).rejects.toThrow();
    await expect(addPage(db, 'p3', 'u1', 'key3', -5)).rejects.toThrow();
    await expect(addPage(db, 'p4', 'u1', 'key1')).rejects.toThrow(); // storage key is unique
    await expect(addPage(db, 'p1', 'u1', 'key9')).rejects.toThrow(); // id is the primary key
    await expect(addPage(db, 'p5', 'nobody', 'key5')).rejects.toThrow(); // foreign key
    await expect(db.run(sql`insert into patient_pages (id, user_id, storage_key, size, created_at) values ('p6', 'u1', 'key6', 5, 1)`)).rejects.toThrow(); // updated_at is required
    expect(await db.all(sql`select id, open_count, revoked_at, last_opened_at from patient_pages`)).toEqual([{ id: 'p1', open_count: 0, revoked_at: null, last_opened_at: null }]);
    close();
  });

  it('deleting a dentist deletes their pages rows (the bytes are removed by the store expiry)', async () => {
    const { db, close } = await freshAtVersion(21);
    await addUser(db, 'u1');
    await addUser(db, 'u2');
    await addPage(db, 'p1', 'u1', 'key1');
    await addPage(db, 'p2', 'u2', 'key2');
    await db.run(sql`delete from users where id = 'u1'`);
    expect((await db.all<{ id: string }>(sql`select id from patient_pages`)).map((r) => r.id)).toEqual(['p2']);
    close();
  });

  it('has the index the owner list and the alive count use', async () => {
    const { db, close } = await freshAtVersion(21);
    const columns = (await db.all<{ name: string }>(sql`select name from pragma_index_info('patient_pages_user_updated_idx') order by seqno`)).map((c) => c.name);
    expect(columns).toEqual(['user_id', 'updated_at']);
    close();
  });
});
