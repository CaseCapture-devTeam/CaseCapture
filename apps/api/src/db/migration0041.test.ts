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
const TAG = '0041_finance_smart';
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

describe('migration 0041 (Finance proposals, scenarios and goals: three new tables)', () => {
  it('is the last journal entry, and its snapshot chains to the one before', () => {
    const last = journal().entries.at(-1)!;
    expect(last.tag).toBe(TAG);
    const read = (n: string) => JSON.parse(readFileSync(path.join(DRIZZLE, 'meta', `${n}_snapshot.json`), 'utf8')) as { id: string; prevId: string };
    expect(read('0041').prevId).toBe(read('0040').id);
    expect(read('0041').id).not.toBe(read('0040').id);
  });

  it('adds only the three tables and changes no table that existed (a database from before it still has every row)', async () => {
    const before = await fresh(41);
    await before.db.run(sql`insert into users (id, name, email, phone, password_hash, role) values ('u1', 'Owner', 'o@example.com', '+201000000001', 'x', 'owner')`);
    await before.db.run(sql`insert into finance_expenses (id, title, category, kind, amount, currency, starts_on, source) values ('e1', 'Ads', 'marketing', 'once', 100, 'EGP', '2026-10-01', 'owner')`);
    const had = new Set(await names(before.db));
    await apply(before.db, (e) => e.idx === 41);
    const added = (await names(before.db)).filter((n) => !had.has(n));
    expect(added).toEqual(['finance_goals', 'finance_proposals', 'finance_scenarios']);
    expect((await before.db.all<{ n: number }>(sql`select count(*) as n from finance_expenses`))[0]!.n).toBe(1);
    expect((await before.db.all<{ n: number }>(sql`select count(*) as n from users`))[0]!.n).toBe(1);
    before.close();
  });

  it('refuses what the checks forbid: a made-up kind, status, direction or way of applying; and keeps one goal per owner and kind', async () => {
    const { db, close } = await fresh(42);
    await db.run(sql`insert into users (id, name, email, phone, password_hash, role) values ('u1', 'Owner', 'o@example.com', '+201000000001', 'x', 'owner')`);
    const insert = (kind: string, status: string, direction: string, via: string | null = null) =>
      db.run(sql`insert into finance_proposals (id, kind, status, direction, before_json, after_json, proposed_at, applied_via) values (${kind + status + direction + via}, ${kind}, ${status}, ${direction}, '{}', '{}', 1, ${via})`);
    await insert('price_per_case', 'proposed', 'rise');
    await insert('plan', 'scheduled', 'cut');
    await insert('trial_cases', 'applied', 'rise', 'job');
    await fails(insert('made_up', 'proposed', 'rise'), /CHECK/);
    await fails(insert('plan', 'made_up', 'rise'), /CHECK/);
    await fails(insert('plan', 'proposed', 'sideways'), /CHECK/);
    await fails(insert('plan', 'applied', 'rise', 'somebody'), /CHECK/);

    await db.run(sql`insert into finance_goals (id, owner_id, kind, target) values ('g1', 'u1', 'paying_dentists', 250)`);
    await fails(db.run(sql`insert into finance_goals (id, owner_id, kind, target) values ('g2', 'u1', 'paying_dentists', 300)`), /UNIQUE/);
    await fails(db.run(sql`insert into finance_goals (id, owner_id, kind, target) values ('g3', 'u1', 'made_up', 1)`), /CHECK/);
    await fails(db.run(sql`insert into finance_goals (id, owner_id, kind, target, currency) values ('g4', 'u1', 'profit_month', 1, 'EUR')`), /CHECK/);
    await fails(db.run(sql`insert into finance_scenarios (id, owner_id, name, inputs_json) values ('s1', 'u1', '', '{}')`), /CHECK/);
    await fails(db.run(sql`insert into finance_scenarios (id, owner_id, name, inputs_json) values ('s2', 'nobody', 'x', '{}')`), /FOREIGN KEY/);
    close();
  });

  it('scenarios and goals go with their owner; a proposal outlives the staff account that made it', async () => {
    const { db, close } = await fresh(42);
    await db.run(sql`insert into users (id, name, email, phone, password_hash, role) values ('u1', 'Owner', 'o@example.com', '+201000000001', 'x', 'owner')`);
    await db.run(sql`insert into finance_goals (id, owner_id, kind, target) values ('g1', 'u1', 'keep_per_100', 40)`);
    await db.run(sql`insert into finance_scenarios (id, owner_id, name, inputs_json) values ('s1', 'u1', 'Price 6', '{}')`);
    await db.run(sql`insert into finance_proposals (id, kind, status, direction, before_json, after_json, proposed_at, proposed_by) values ('p1', 'price_per_case', 'proposed', 'rise', '{}', '{}', 1, 'u1')`);
    await db.run(sql`delete from users where id = 'u1'`);
    expect((await db.all<{ n: number }>(sql`select count(*) as n from finance_goals`))[0]!.n).toBe(0);
    expect((await db.all<{ n: number }>(sql`select count(*) as n from finance_scenarios`))[0]!.n).toBe(0);
    expect((await db.all<{ proposed_by: string | null }>(sql`select proposed_by from finance_proposals`))[0]!.proposed_by).toBeNull();
    close();
  });
});
