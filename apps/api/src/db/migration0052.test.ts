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
const TAG = '0052_patient_page_insights';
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
const visit = (id: string, over: { visitor?: string; page?: string; scroll?: string; device?: string; taps?: string } = {}) =>
  sql.raw(
    `insert into patient_page_visits (id, page_id, visitor, opened_at, last_seen_at, scroll_pct, device, taps) values ('${id}', '${over.page ?? 'p1'}', '${over.visitor ?? 'visitor0000000001'}', 1, 1, ${over.scroll ?? 'null'}, ${over.device ?? 'null'}, ${over.taps ?? '0'})`,
  );

describe('migration 0052 (patient-page insights)', () => {
  it('is in the journal as idx 52 after 0051 (0050 is reserved for another branch), and its snapshot chains to the 0051 snapshot', () => {
    const entries = journal().entries;
    const i = entries.findIndex((e) => e.tag === TAG);
    expect(entries[i]).toMatchObject({ idx: 52, tag: TAG });
    expect(entries[i - 1]!.idx).toBe(51);
    expect(entries[i]!.when).toBeGreaterThan(entries[i - 1]!.when);
    const read = (n: string) => JSON.parse(readFileSync(path.join(DRIZZLE, 'meta', `${n}_snapshot.json`), 'utf8')) as { id: string; prevId: string; tables: Record<string, unknown> };
    expect(read('0052').prevId).toBe(read('0051').id);
    expect(read('0052').id).not.toBe(read('0051').id);
    expect(Object.keys(read('0052').tables)).toContain('patient_page_visits');
  });

  it('only adds one table and keeps every existing row', async () => {
    const { db, close } = await fresh(52);
    await db.run(sql`insert into users (id, name, email, phone, password_hash, role) values ('u1', 'Dr', 'u1@example.com', '+201000000001', 'x', 'user')`);
    const had = new Set(await names(db));
    await apply(db, (e) => e.idx === 52);
    expect((await names(db)).filter((n) => !had.has(n))).toEqual(['patient_page_visits']);
    expect(await db.all(sql`select id from users`)).toHaveLength(1);
    close();
  });

  it('one row per page + browser; scroll, device and taps are checked; rows die with their page; no column could hold a word of a patient or an address', async () => {
    const { db, close } = await fresh(53);
    await db.run(sql`insert into users (id, name, email, phone, password_hash, role) values ('u1', 'Dr', 'u1@example.com', '+201000000001', 'x', 'user')`);
    await db.run(sql`insert into patient_pages (id, user_id, storage_key, size, created_at, updated_at) values ('p1', 'u1', 'k1', 10, 1, 1)`);
    await db.run(visit('v1'));
    await db.run(visit('v2', { visitor: 'visitor0000000002', scroll: '100', device: "'phone'", taps: '511' }));
    await fails(db.run(visit('v3')), /UNIQUE/);
    await fails(db.run(visit('v4', { visitor: 'visitor0000000004', scroll: '101' })), /CHECK/);
    await fails(db.run(visit('v5', { visitor: 'visitor0000000005', device: "'watch'" })), /CHECK/);
    await fails(db.run(visit('v6', { visitor: 'visitor0000000006', taps: '512' })), /CHECK/);
    await fails(db.run(visit('v7', { visitor: 'visitor0000000007', page: 'nobody' })), /FOREIGN KEY/);
    const cols = (await db.all<{ name: string }>(sql.raw("select name from pragma_table_info('patient_page_visits')"))).map((c) => c.name).sort();
    expect(cols).toEqual(['country', 'device', 'id', 'last_seen_at', 'opened_at', 'page_id', 'region', 'scroll_pct', 'seconds', 'taps', 'visitor']);
    await db.run(sql`delete from patient_pages where id = 'p1'`);
    expect(await db.all(sql`select id from patient_page_visits`)).toEqual([]);
    close();
  });
});
