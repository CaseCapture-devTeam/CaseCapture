import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { NOTIFICATION_TYPES } from '@casecapture/shared';
import * as schema from './schema.js';
import { errorText } from './atomic.js';

const DRIZZLE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../drizzle');
const TAG = '0053_patient_feedback';

type Db = ReturnType<typeof drizzle<typeof schema>>;
type Entry = { idx: number; tag: string; when: number };

const journal = () => JSON.parse(readFileSync(path.join(DRIZZLE, 'meta', '_journal.json'), 'utf8')) as { entries: Entry[] };
const idxOf = (tag: string) => journal().entries.find((e) => e.tag === tag)!.idx;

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

async function fresh(which: 'before' | 'after'): Promise<{ db: Db; close: () => void }> {
  const client = createClient({ url: ':memory:' });
  await client.execute('PRAGMA foreign_keys = ON');
  const db = drizzle(client, { schema });
  const at = idxOf(TAG);
  await apply(db, (e) => (which === 'before' ? e.idx < at : e.idx <= at));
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
const addUser = (db: Db, id: string) =>
  db.run(sql`insert into users (id, name, email, phone, password_hash, role) values (${id}, 'Dr ' || ${id}, ${id + '@example.com'}, ${'+2010000' + [...id].map((ch) => ch.charCodeAt(0)).join('')}, 'x', 'user')`);
const addPage = (db: Db, userId: string, handle: string) =>
  db.run(sql`insert into portfolio_pages (user_id, handle, name, created_at, updated_at) values (${userId}, ${handle}, 'Dr Sara', 1, 1)`);
const addNote = (db: Db, id: string, userId: string, source: string, text: string, position = 0) =>
  db.run(sql`insert into portfolio_testimonials (id, user_id, source_id, text, month, position, created_at) values (${id}, ${userId}, ${source}, ${text}, '2026-10', ${position}, 5)`);

describe('migration 0053 (patient feedback: the bell row, the rating badge and the comments patients allowed)', () => {
  it('is in the journal as idx 53 after 0052, later in time, and its snapshot chains to the 0052 snapshot', () => {
    const entries = journal().entries;
    const i = entries.findIndex((e) => e.tag === TAG);
    expect(entries[i]).toMatchObject({ idx: 53, tag: TAG });
    expect(entries[i - 1]).toMatchObject({ idx: 52, tag: '0052_patient_page_insights' });
    expect(entries[i]!.when).toBeGreaterThan(entries[i - 1]!.when);
    const read = (n: string) => JSON.parse(readFileSync(path.join(DRIZZLE, 'meta', `${n}_snapshot.json`), 'utf8')) as { id: string; prevId: string; tables: Record<string, unknown> };
    expect(read('0053').prevId).toBe(read('0052').id);
    expect(read('0053').id).not.toBe(read('0052').id);
    expect(Object.keys(read('0053').tables)).toContain('portfolio_testimonials');
  });

  it('keeps every existing notice, page and case unchanged, and both indexes of notifications', async () => {
    const { db, close } = await fresh('before');
    await addUser(db, 'u1');
    await addUser(db, 'u2');
    await db.run(sql`insert into notifications (id, user_id, type, data, created_at, read_at, actor_id) values ('n1', 'u1', 'share_updated', '{"a":1}', 7, 9, 'u2')`);
    await db.run(sql`insert into notifications (id, user_id, type, data, created_at) values ('n2', 'u1', 'share_ask', '{}', 8)`);
    await addPage(db, 'u1', 'dr-sara');
    await db.run(sql`update portfolio_pages set whatsapp_on = 1, whatsapp = '+201000000000', open_count = 4 where user_id = 'u1'`);
    await apply(db, (e) => e.tag === TAG);
    expect(await db.all(sql`select id, user_id, type, data, created_at, read_at, actor_id from notifications order by id`)).toEqual([
      { id: 'n1', user_id: 'u1', type: 'share_updated', data: '{"a":1}', created_at: 7, read_at: 9, actor_id: 'u2' },
      { id: 'n2', user_id: 'u1', type: 'share_ask', data: '{}', created_at: 8, read_at: null, actor_id: null },
    ]);
    const have = (await db.all<{ name: string }>(sql.raw("select name from pragma_index_list('notifications')"))).map((i) => i.name);
    expect(have).toEqual(expect.arrayContaining(['notifications_user_read_idx', 'notifications_actor_idx']));
    // the page keeps its fields; the three new ones start empty (switch OFF, no rating)
    expect(await db.all(sql`select handle, whatsapp_on, whatsapp, open_count, rating_on, rating_avg10, rating_count from portfolio_pages`)).toEqual([
      { handle: 'dr-sara', whatsapp_on: 1, whatsapp: '+201000000000', open_count: 4, rating_on: 0, rating_avg10: null, rating_count: null },
    ]);
    close();
  });

  it('refuses the bell row before it, accepts it after, still refuses an unknown type, and keeps the foreign keys', async () => {
    const before = await fresh('before');
    await addUser(before.db, 'u1');
    await expect(before.db.run(sql`insert into notifications (id, user_id, type, data) values ('n', 'u1', 'patient_low', '{}')`)).rejects.toThrow();
    before.close();

    const { db, close } = await fresh('after');
    await addUser(db, 'u1');
    expect(NOTIFICATION_TYPES).toContain('patient_low');
    for (const [i, type] of NOTIFICATION_TYPES.entries()) await db.run(sql`insert into notifications (id, user_id, type, data) values (${'ok' + i}, 'u1', ${type}, '{}')`);
    await expect(db.run(sql`insert into notifications (id, user_id, type, data) values ('bad', 'u1', 'patient_lows', '{}')`)).rejects.toThrow();
    await expect(db.run(sql`insert into notifications (id, user_id, type, data) values ('bad2', 'nobody', 'patient_low', '{}')`)).rejects.toThrow();
    await db.run(sql`delete from users where id = 'u1'`);
    expect(await db.all(sql`select id from notifications`)).toEqual([]);
    close();
  });

  it('a comment is 1 to 280 characters, one per answer, at most six places, and goes with its page, the dentist and the account', async () => {
    const { db, close } = await fresh('after');
    await addUser(db, 'u1');
    await fails(addNote(db, 'x0', 'u1', 'a0', 'No page yet'), /FOREIGN KEY/);
    await addPage(db, 'u1', 'dr-sara');
    await addNote(db, 't1', 'u1', 'a1', 'Gentle and kind. Thank you!');
    await addNote(db, 't2', 'u1', 'a2', 'x'.repeat(280), 1);
    await fails(addNote(db, 't3', 'u1', 'a1', 'The same answer twice', 2), /UNIQUE/);
    await fails(addNote(db, 't4', 'u1', 'a4', '', 2), /CHECK/);
    await fails(addNote(db, 't5', 'u1', 'a5', 'x'.repeat(281), 2), /CHECK/);
    await fails(addNote(db, 't6', 'u1', 'a6', 'A seventh place', 6), /CHECK/);
    // no column could hold a patient's name, a day or an address: text, a month, a place and the random id of the answer it came from
    const cols = (await db.all<{ name: string }>(sql.raw("select name from pragma_table_info('portfolio_testimonials')"))).map((c) => c.name).sort();
    expect(cols).toEqual(['created_at', 'id', 'month', 'position', 'source_id', 'text', 'user_id']);
    await db.run(sql`delete from portfolio_pages where user_id = 'u1'`);
    expect(await db.all(sql`select id from portfolio_testimonials`)).toEqual([]);
    await addPage(db, 'u1', 'dr-sara');
    await addNote(db, 't7', 'u1', 'a7', 'Back again');
    await db.run(sql`delete from users where id = 'u1'`);
    expect(await db.all(sql`select id from portfolio_testimonials`)).toEqual([]);
    close();
  });
});
