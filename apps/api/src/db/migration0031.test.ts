import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { isUniqueViolation } from './atomic.js';
import * as schema from './schema.js';

const DRIZZLE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../drizzle');
const TAG = '0031_email_changes';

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
const indexNames = async (db: Db, table: string) => (await db.all<{ name: string }>(sql.raw(`select name from pragma_index_list('${table}')`))).map((i) => i.name);

describe('migration 0031 (change my e-mail: the email_changes table)', () => {
  it('comes right after the patient page case migration (0030)', () => {
    expect(journal().entries[30]).toMatchObject({ idx: 30, tag: '0030_patient_page_case' });
    expect(journal().entries[31]).toMatchObject({ idx: 31, tag: TAG });
  });

  it('only adds the table and its two indexes, and leaves every account as it was', async () => {
    const { db, close } = await freshAtVersion(31);
    await addUser(db, 'u1');
    const before = await db.all(sql`select * from users`);
    await apply(db, (e) => e.tag === TAG);
    expect(await db.all(sql`select * from users`)).toEqual(before);
    const cols = await db.all<{ name: string; type: string; notnull: number }>(sql`select name, type, "notnull" from pragma_table_info('email_changes') order by cid`);
    expect(cols.map((c) => [c.name, c.type.toLowerCase(), c.notnull])).toEqual([
      ['id', 'text', 1],
      ['user_id', 'text', 1],
      ['new_email', 'text', 1],
      ['token_hash', 'text', 1],
      ['created_at', 'integer', 1],
      ['expires_at', 'integer', 1],
      ['used_at', 'integer', 0],
    ]);
    expect(await indexNames(db, 'email_changes')).toEqual(expect.arrayContaining(['email_changes_token_hash_unique', 'email_changes_user_id_idx']));
    close();
  });

  it('keeps a token only once, and a request dies with its account', async () => {
    const { db, close } = await freshAtVersion(32);
    await addUser(db, 'u1');
    const add = (id: string, hash: string) => db.run(sql`insert into email_changes (id, user_id, new_email, token_hash, expires_at) values (${id}, 'u1', 'new@example.com', ${hash}, 5000)`);
    await add('c1', 'hash-a');
    const twice = await add('c2', 'hash-a').then(
      () => null,
      (err: unknown) => err,
    );
    expect(isUniqueViolation(twice, 'email_changes.token_hash')).toBe(true);
    await add('c3', 'hash-b');
    // The creation time fills itself in; a request is unused until it is confirmed.
    const [row] = await db.all<{ created_at: number; used_at: number | null }>(sql`select created_at, used_at from email_changes where id = 'c3'`);
    expect(row!.created_at).toBeGreaterThan(0);
    expect(row!.used_at).toBeNull();
    await db.run(sql`delete from users where id = 'u1'`);
    expect((await db.all<{ n: number }>(sql`select count(*) as n from email_changes`))[0]!.n).toBe(0);
    close();
  });
});
