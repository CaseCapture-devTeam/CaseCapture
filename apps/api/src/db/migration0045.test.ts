import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import * as schema from './schema.js';
import { errorText } from './atomic.js';

const DRIZZLE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../drizzle');
const TAG = '0045_share_living_follow';
type Db = ReturnType<typeof drizzle<typeof schema>>;
const journal = () => JSON.parse(readFileSync(path.join(DRIZZLE, 'meta', '_journal.json'), 'utf8')) as { entries: { idx: number; tag: string }[] };

async function apply(db: Db, filter: (e: { idx: number; tag: string }) => boolean): Promise<void> {
  for (const entry of journal().entries.filter(filter).sort((a, b) => a.idx - b.idx)) {
    const statements = readFileSync(path.join(DRIZZLE, `${entry.tag}.sql`), 'utf8').split('--> statement-breakpoint').map((s) => s.trim()).filter(Boolean);
    const items = statements.map((s) => db.run(sql.raw(s)));
    await db.batch(items as [(typeof items)[number], ...(typeof items)[number][]]);
  }
}
async function fresh(upTo: number): Promise<{ db: Db; close: () => void }> {
  const client = createClient({ url: ':memory:' });
  await client.execute('PRAGMA foreign_keys = ON');
  const db = drizzle(client, { schema });
  await apply(db, (e) => e.idx < upTo);
  return { db, close: () => client.close() };
}
const fails = async (p: PromiseLike<unknown>, re: RegExp) => {
  let text = '';
  try {
    await p;
  } catch (err) {
    text = errorText(err);
  }
  expect(text).toMatch(re);
};
const names = async (db: Db) => (await db.all<{ name: string }>(sql.raw("select name from sqlite_master where type = 'table' and name not like 'sqlite_%' order by name"))).map((t) => t.name);

describe('migration 0045 (living share links: update, follows, a new notice type)', () => {
  it('is in the journal, and its snapshot chains to the one before', () => {
    expect(journal().entries.some((e) => e.tag === TAG)).toBe(true);
    const read = (n: string) => JSON.parse(readFileSync(path.join(DRIZZLE, 'meta', `${n}_snapshot.json`), 'utf8')) as { id: string; prevId: string };
    expect(read('0045').prevId).toBe(read('0044').id);
    expect(read('0045').id).not.toBe(read('0044').id);
  });

  it('keeps every share link and notice, gives links updated_at / rev / renewed_at, adds share_follows, and accepts the new notice type', async () => {
    const { db, close } = await fresh(45);
    await db.run(sql`insert into users (id, name, email, phone, password_hash, role) values ('u1', 'Owner', 'o@example.com', '+201000000001', 'user', 'user')`);
    await db.run(sql`insert into users (id, name, email, phone, password_hash, role) values ('u2', 'Fan', 'f@example.com', '+201000000002', 'user', 'user')`);
    await db.run(sql`insert into share_links (id, user_id, storage_key, size, created_at, first_opened_at, last_opened_at, open_count) values ('AAAAAAAAAAAAAAAA', 'u1', ${'a'.repeat(48)}, 10, 1000, 2000, 3000, 2)`);
    await db.run(sql`insert into notifications (id, user_id, type, data, created_at) values ('n1', 'u1', 'shared_turn', '{}', 1)`);
    await fails(db.run(sql`insert into notifications (id, user_id, type, data, created_at) values ('n2', 'u1', 'share_updated', '{}', 1)`), /CHECK/);
    const had = new Set(await names(db));
    await apply(db, (e) => e.idx === 45);
    expect((await names(db)).filter((n) => !had.has(n))).toEqual(['share_follows']);

    const link = (await db.all<Record<string, unknown>>(sql`select * from share_links`))[0]!;
    expect(link).toMatchObject({ id: 'AAAAAAAAAAAAAAAA', created_at: 1000, first_opened_at: 2000, last_opened_at: 3000, open_count: 2, updated_at: null, rev: 0, renewed_at: null });

    await db.run(sql`insert into notifications (id, user_id, type, data, created_at) values ('n2', 'u1', 'share_updated', '{}', 2)`);
    await fails(db.run(sql`insert into notifications (id, user_id, type, data, created_at) values ('n3', 'u1', 'made_up', '{}', 2)`), /CHECK/);
    expect((await db.all<{ id: string }>(sql`select id from notifications order by id`)).map((r) => r.id)).toEqual(['n1', 'n2']);
    expect((await db.all<{ name: string }>(sql.raw("select name from pragma_index_list('notifications')"))).filter((i) => !i.name.startsWith('sqlite_')).map((i) => i.name).sort()).toEqual(['notifications_actor_idx', 'notifications_user_read_idx']);
    close();
  });

  it('share_follows: one row per follower and link; it goes away with the link, with the follower, and holds nothing else', async () => {
    const { db, close } = await fresh(46);
    await db.run(sql`insert into users (id, name, email, phone, password_hash, role) values ('u1', 'Owner', 'o@example.com', '+201000000001', 'x', 'user')`);
    await db.run(sql`insert into users (id, name, email, phone, password_hash, role) values ('u2', 'Fan', 'f@example.com', '+201000000002', 'x', 'user')`);
    await db.run(sql`insert into share_links (id, user_id, storage_key, size, created_at) values ('AAAAAAAAAAAAAAAA', 'u1', ${'a'.repeat(48)}, 10, 1000)`);
    await db.run(sql`insert into share_links (id, user_id, storage_key, size, created_at) values ('BBBBBBBBBBBBBBBB', 'u1', ${'b'.repeat(48)}, 10, 1000)`);
    await db.run(sql`insert into share_follows (share_id, user_id, created_at) values ('AAAAAAAAAAAAAAAA', 'u2', 5)`);
    await db.run(sql`insert into share_follows (share_id, user_id, created_at) values ('BBBBBBBBBBBBBBBB', 'u2', 6)`);
    await fails(db.run(sql`insert into share_follows (share_id, user_id, created_at) values ('AAAAAAAAAAAAAAAA', 'u2', 7)`), /UNIQUE|PRIMARY/);
    await fails(db.run(sql`insert into share_follows (share_id, user_id, created_at) values ('AAAAAAAAAAAAAAAA', 'nobody', 7)`), /FOREIGN KEY/);
    await fails(db.run(sql`insert into share_follows (share_id, user_id, created_at) values ('CCCCCCCCCCCCCCCC', 'u2', 7)`), /FOREIGN KEY/);
    expect((await db.all<{ name: string }>(sql.raw("select name from pragma_table_info('share_follows')"))).map((c) => c.name)).toEqual(['share_id', 'user_id', 'created_at']);
    await db.run(sql`delete from share_links where id = 'AAAAAAAAAAAAAAAA'`);
    expect((await db.all<{ share_id: string }>(sql`select share_id from share_follows`)).map((r) => r.share_id)).toEqual(['BBBBBBBBBBBBBBBB']);
    await db.run(sql`delete from users where id = 'u2'`);
    expect(await db.all(sql`select 1 from share_follows`)).toHaveLength(0);
    close();
  });
});
