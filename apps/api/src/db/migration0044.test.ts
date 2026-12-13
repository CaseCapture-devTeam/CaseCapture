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
const TAG = '0044_marketing_tab';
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

describe('migration 0044 (Marketing: an expense channel and two small tables)', () => {
  it('is in the journal, and its snapshot chains to the one before', () => {
    expect(journal().entries.some((e) => e.tag === TAG)).toBe(true);
    const read = (n: string) => JSON.parse(readFileSync(path.join(DRIZZLE, 'meta', `${n}_snapshot.json`), 'utf8')) as { id: string; prevId: string };
    expect(read('0044').prevId).toBe(read('0043').id);
    expect(read('0044').id).not.toBe(read('0043').id);
  });

  it('adds two tables and one column; a database from before it keeps every expense, with no channel', async () => {
    const { db, close } = await fresh(44);
    await db.run(sql`insert into users (id, name, email, phone, password_hash, role) values ('u1', 'Owner', 'o@example.com', '+201000000001', 'x', 'owner')`);
    await db.run(sql`insert into finance_expenses (id, title, category, kind, amount, currency, starts_on, source) values ('e1', 'Ads', 'marketing', 'once', 100, 'EGP', '2026-10-01', 'owner')`);
    const had = new Set(await names(db));
    await apply(db, (e) => e.idx === 44);
    expect((await names(db)).filter((n) => !had.has(n))).toEqual(['marketing_settings', 'marketing_tasks']);
    const rows = await db.all<{ id: string; title: string; channel: string | null }>(sql`select id, title, channel from finance_expenses`);
    expect(rows).toEqual([{ id: 'e1', title: 'Ads', channel: null }]);
    close();
  });

  it('accepts the six known channels and nothing else; keeps one tick per owner and task and one settings row per owner', async () => {
    const { db, close } = await fresh(45);
    await db.run(sql`insert into users (id, name, email, phone, password_hash, role) values ('u1', 'Owner', 'o@example.com', '+201000000001', 'x', 'owner')`);
    const expense = (id: string, channel: string | null) =>
      db.run(sql`insert into finance_expenses (id, title, category, kind, amount, currency, starts_on, source, channel) values (${id}, 'Ads', 'marketing', 'once', 100, 'EGP', '2026-10-01', 'owner', ${channel})`);
    for (const c of ['share', 'file', 'invite', 'team', 'portfolio', 'direct', null]) await expense(`e-${c}`, c);
    await fails(expense('bad', 'instagram'), /CHECK/);

    await db.run(sql`insert into marketing_tasks (owner_id, task_id, done_at) values ('u1', 'journeys_tested', 1)`);
    await fails(db.run(sql`insert into marketing_tasks (owner_id, task_id, done_at) values ('u1', 'journeys_tested', 2)`), /UNIQUE|PRIMARY/);
    await fails(db.run(sql`insert into marketing_tasks (owner_id, task_id, done_at) values ('nobody', 'x', 2)`), /FOREIGN KEY/);
    await fails(db.run(sql`insert into marketing_tasks (owner_id, task_id, done_at) values ('u1', '', 2)`), /CHECK/);
    await db.run(sql`insert into marketing_settings (owner_id, beta_start, weekly_export_target, updated_at) values ('u1', '2026-10-20', 50, 1)`);
    await fails(db.run(sql`insert into marketing_settings (owner_id, updated_at, weekly_export_target) values ('u1', 2, 5)`), /UNIQUE|PRIMARY/);
    await db.run(sql`delete from users where id = 'u1'`);
    expect((await db.all<{ n: number }>(sql`select (select count(*) from marketing_tasks) + (select count(*) from marketing_settings) as n`))[0]!.n).toBe(0);
    close();
  });
});
