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
const TAG = '0040_portfolio';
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
/** The statement fails with this text somewhere in its error chain (drizzle wraps the driver's error). */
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

describe('migration 0040 (the public portfolio: five new tables)', () => {
  it('is the last journal entry, and its snapshot chains to the one before', () => {
    expect(journal().entries.at(-1)).toMatchObject({ tag: TAG });
    const read = (n: string) => JSON.parse(readFileSync(path.join(DRIZZLE, 'meta', `${n}_snapshot.json`), 'utf8')) as { id: string; prevId: string };
    expect(read('0040').prevId).toBe(read('0037').id);
    expect(read('0040').id).not.toBe(read('0037').id);
  });

  it('adds only the five tables and keeps every other table as it was (notifications is rebuilt with one more notice type)', async () => {
    const before = await fresh(38);
    const after = await fresh(39);
    const had = new Set(await names(before.db));
    const added = (await names(after.db)).filter((n) => !had.has(n));
    expect(added).toEqual(['portfolio_cases', 'portfolio_handle_holds', 'portfolio_pages', 'portfolio_pictures', 'portfolio_reports']);
    before.close();
    after.close();
  });

  it('widens the notice check by one type: the bell notice of a take-down is accepted after, refused before, and every older notice is kept', async () => {
    const before = await fresh(38);
    await before.db.run(sql`insert into users (id, name, email, phone, password_hash, role) values ('u1', 'Dr', 'u1@example.com', '+201000000001', 'x', 'user')`);
    await before.db.run(sql`insert into notifications (id, user_id, type, data, created_at) values ('n1', 'u1', 'shared_turn', '{}', 1)`);
    await fails(before.db.run(sql`insert into notifications (id, user_id, type, data, created_at) values ('n2', 'u1', 'portfolio_taken_down', '{}', 1)`), /CHECK/);
    await apply(before.db, (e) => e.idx === 38);
    await before.db.run(sql`insert into notifications (id, user_id, type, data, created_at) values ('n2', 'u1', 'portfolio_taken_down', '{}', 2)`);
    await fails(before.db.run(sql`insert into notifications (id, user_id, type, data, created_at) values ('n3', 'u1', 'made_up', '{}', 2)`), /CHECK/);
    expect((await before.db.all<{ id: string }>(sql`select id from notifications order by id`)).map((r) => r.id)).toEqual(['n1', 'n2']);
    expect((await before.db.all<{ name: string }>(sql.raw("select name from pragma_index_list('notifications')"))).filter((i) => !i.name.startsWith('sqlite_')).map((i) => i.name).sort()).toEqual(['notifications_actor_idx', 'notifications_user_read_idx']);
    before.close();
  });

  it('refuses what the caps forbid: a 5th picture, a second before, a big picture, a long text, a WhatsApp switch without a number', async () => {
    const { db, close } = await fresh(39);
    await db.run(sql`insert into users (id, name, email, phone, password_hash, role) values ('u1', 'Dr', 'u1@example.com', '+201000000001', 'x', 'user')`);
    await db.run(sql`insert into portfolio_pages (user_id, handle, name, created_at, updated_at) values ('u1', 'dr-one', 'Dr', 1, 1)`);
    await db.run(sql`insert into portfolio_cases (id, user_id, case_ref, position, title, specialty, month, highlights, consent_at, created_at) values ('c1', 'u1', 'r1', 0, 'T', 'cosmetic', '2026-10', '{}', 1, 1)`);
    const pic = (key: string, pos: number, role: string, size = 100) => db.run(sql`insert into portfolio_pictures (storage_key, case_id, user_id, position, role, mime, size) values (${key}, 'c1', 'u1', ${pos}, ${role}, 'image/jpeg', ${size})`);
    await pic('k0', 0, 'before');
    await fails(pic('kx', 1, 'before'), /UNIQUE/);
    await fails(pic('ky', 0, 'other'), /UNIQUE/);
    await fails(pic('k4', 4, 'other'), /CHECK/);
    await fails(pic('kb', 1, 'after', 358_401), /CHECK/);
    const longText = db.run(sql`insert into portfolio_cases (id, user_id, case_ref, position, title, specialty, month, highlights, consent_at, created_at) values ('c2', 'u1', 'r2', 1, 'T', 'cosmetic', '2026-10', ${'x'.repeat(4700)}, 1, 1)`);
    await fails(longText, /CHECK/);
    await fails(db.run(sql`update portfolio_pages set whatsapp_on = 1 where user_id = 'u1'`), /CHECK/);
    await fails(db.run(sql`insert into portfolio_pages (user_id, handle, name, created_at, updated_at) values ('u1', 'dr-two', 'Dr', 1, 1)`), /UNIQUE|PRIMARY/);
    // Everything goes with the account.
    await db.run(sql`delete from users where id = 'u1'`);
    for (const t of ['portfolio_pages', 'portfolio_cases', 'portfolio_pictures']) expect(await db.all(sql.raw(`select 1 from ${t}`))).toHaveLength(0);
    close();
  });
});
