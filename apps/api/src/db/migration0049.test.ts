import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { errorText } from './atomic.js';
import * as schema from './schema.js';

const DRIZZLE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../drizzle');
const TAG = '0049_patient_retention';
type Db = ReturnType<typeof drizzle<typeof schema>>;
const journal = () => JSON.parse(readFileSync(path.join(DRIZZLE, 'meta', '_journal.json'), 'utf8')) as { entries: { idx: number; tag: string; when: number }[] };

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
const names = async (db: Db) => (await db.all<{ name: string }>(sql.raw("select name from sqlite_master where type = 'table' and name not like 'sqlite_%' order by name"))).map((t) => t.name);
const columns = async (db: Db, table: string) => (await db.all<{ name: string }>(sql.raw(`pragma table_info(${table})`))).map((c) => c.name);

describe('migration 0049 (the patient page that brings patients back)', () => {
  it('is in the journal (after 0047, `when` increasing) and its snapshot chains to the 0047 snapshot', () => {
    const entries = journal().entries;
    const entry = entries.find((e) => e.tag === TAG);
    expect(entry).toBeTruthy();
    const before = entries.filter((e) => e.idx < entry!.idx);
    expect(Math.max(...before.map((e) => e.when))).toBeLessThan(entry!.when);
    const read = (n: string) => JSON.parse(readFileSync(path.join(DRIZZLE, 'meta', `${n}_snapshot.json`), 'utf8')) as { id: string; prevId: string };
    const mine = read('0049');
    expect(mine.prevId).toBe(read('0047').id);
    expect(mine.id).not.toBe(read('0047').id);
  });

  it('only adds patient_page_answers, patient_page_push and patient_pages.notified_at / aftercare_from / aftercare_n; every older table keeps working', async () => {
    const { db, close } = await fresh(49);
    const had = new Set(await names(db));
    expect(had.has('patient_page_answers')).toBe(false);
    expect(await columns(db, 'patient_pages')).not.toContain('notified_at');
    await apply(db, (e) => e.tag === TAG);
    expect((await names(db)).filter((n) => !had.has(n))).toEqual(['patient_page_answers', 'patient_page_push']);
    expect(await columns(db, 'patient_pages')).toEqual(expect.arrayContaining(['notified_at', 'aftercare_from', 'aftercare_n']));
    close();
  });

  it('answers and phones die with their page; a phone may follow several pages but a page keeps a phone once; the box length is checked', async () => {
    const { db, close } = await fresh(50);
    await db.run(sql`insert into users (id, name, email, phone, password_hash, role) values ('u1', 'Dr', 'd@example.com', '+201000000001', 'x', 'user')`);
    for (const id of ['PAGEPAGEPAGEPAG1', 'PAGEPAGEPAGEPAG2'])
      await db.run(sql`insert into patient_pages (id, user_id, storage_key, size, created_at, updated_at) values (${id}, 'u1', ${'k-' + id}, 10, 1, 1)`);
    const box = 'A'.repeat(400);
    await db.run(sql`insert into patient_page_answers (id, page_id, owner_user_id, box, created_at) values ('a1', 'PAGEPAGEPAGEPAG1', 'u1', ${box}, 5)`);
    const row = (await db.all<Record<string, unknown>>(sql`select * from patient_page_answers`))[0]!;
    expect(row).toMatchObject({ urgent: 0, handled_at: null });
    // The box must be 400..3000 characters.
    await expect(db.run(sql`insert into patient_page_answers (id, page_id, owner_user_id, box, created_at) values ('a2', 'PAGEPAGEPAGEPAG1', 'u1', ${'A'.repeat(399)}, 5)`)).rejects.toThrow();
    await expect(db.run(sql`insert into patient_page_answers (id, page_id, owner_user_id, box, created_at) values ('a3', 'PAGEPAGEPAGEPAG1', 'u1', ${'A'.repeat(3001)}, 5)`)).rejects.toThrow();

    const push = (id: string, page: string, endpoint: string) =>
      db.run(sql`insert into patient_page_push (id, page_id, endpoint, p256dh, auth, lang, created_at, seen_at) values (${id}, ${page}, ${endpoint}, 'k', 'a', 'en', 1, 1)`);
    await push('p1', 'PAGEPAGEPAGEPAG1', 'https://push.example.net/x');
    await push('p2', 'PAGEPAGEPAGEPAG2', 'https://push.example.net/x');
    expect(await push('p3', 'PAGEPAGEPAGEPAG1', 'https://push.example.net/x').then(() => '', (e: unknown) => errorText(e))).toContain('UNIQUE constraint failed');
    await expect(db.run(sql`insert into patient_page_push (id, page_id, endpoint, p256dh, auth, lang, created_at, seen_at) values ('p4', 'PAGEPAGEPAGEPAG1', 'https://push.example.net/y', 'k', 'a', 'fr', 1, 1)`)).rejects.toThrow();

    await db.run(sql`delete from patient_pages where id = 'PAGEPAGEPAGEPAG1'`);
    expect(await db.all(sql`select * from patient_page_answers`)).toEqual([]);
    expect((await db.all<{ id: string }>(sql`select id from patient_page_push`)).map((r) => r.id)).toEqual(['p2']);
    close();
  });
});
