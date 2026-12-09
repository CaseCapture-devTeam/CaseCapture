import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import * as schema from './schema.js';

const DRIZZLE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../drizzle');
const TAG = '0033_finance';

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

/** A database with every migration up to and including `upToAndIncluding` (all of them when omitted). */
async function fresh(upToAndIncluding?: string): Promise<{ db: Db; close: () => void }> {
  const client = createClient({ url: ':memory:' });
  await client.execute('PRAGMA foreign_keys = ON');
  const db = drizzle(client, { schema });
  const stop = upToAndIncluding ? journal().entries.find((e) => e.tag === upToAndIncluding)!.idx : Infinity;
  await apply(db, (e) => e.idx <= stop);
  return { db, close: () => client.close() };
}

const tableNames = async (db: Db, like?: string) =>
  (await db.all<{ name: string }>(sql.raw(`select name from sqlite_master where type = 'table' ${like ? `and name >= '${like}' and name < '${like}~'` : ''} order by name`))).map((t) => t.name);
const fails = (promise: Promise<unknown>) =>
  promise.then(
    () => false,
    () => true,
  );
const expense = (id: string, extra: Record<string, string | number | null> = {}) => {
  const v = { title: 'Hosting', category: 'server', kind: 'monthly', amount: 100, currency: 'USD', startsOn: '2026-10-01', source: 'owner', ...extra };
  return sql`insert into finance_expenses (id, title, category, kind, amount, currency, starts_on, source) values (${id}, ${v.title}, ${v.category}, ${v.kind}, ${v.amount}, ${v.currency}, ${v.startsOn}, ${v.source})`;
};

describe('migration 0033 (Finance: expenses, monthly rates, expense groups)', () => {
  it('is in the journal as number 33 (31 and 32 belong to other builds), after 0030', () => {
    const entries = journal().entries;
    expect(entries.find((e) => e.tag === TAG)?.idx).toBe(33);
    expect(entries.find((e) => e.idx === 30)?.tag).toBe('0030_patient_page_case');
  });

  it('only adds three tables and leaves every existing one alone', async () => {
    const { db, close } = await fresh('0030_patient_page_case');
    const before = await tableNames(db);
    expect(await tableNames(db, 'finance_')).toEqual([]);
    await apply(db, (e) => e.tag === TAG);
    const after = await tableNames(db);
    expect(after.filter((n) => !before.includes(n))).toEqual(['finance_categories', 'finance_expenses', 'finance_rates']);
    expect(before.filter((n) => !after.includes(n))).toEqual([]);
    close();
  });

  it('seeds the four ready-made groups, in English and Arabic', async () => {
    const { db, close } = await fresh(TAG);
    const rows = await db.all<{ id: string; name_en: string; name_ar: string; sort: number }>(sql`select * from finance_categories order by sort`);
    expect(rows.map((r) => [r.id, r.name_en])).toEqual([
      ['server', 'Server and tools'],
      ['marketing', 'Marketing'],
      ['people', 'People'],
      ['fees', 'Payment and bank fees'],
    ]);
    expect(rows.every((r) => /[؀-ۿ]/.test(r.name_ar))).toBe(true);
    close();
  });

  it('refuses a wrong kind, currency or source, an amount of zero or less, and a group that does not exist', async () => {
    const { db, close } = await fresh(TAG);
    await db.run(expense('ok'));
    expect(await fails(db.run(expense('k', { kind: 'weekly' })))).toBe(true);
    expect(await fails(db.run(expense('c', { currency: 'EUR' })))).toBe(true);
    expect(await fails(db.run(expense('s', { source: 'robot' })))).toBe(true);
    expect(await fails(db.run(expense('z', { amount: 0 })))).toBe(true);
    expect(await fails(db.run(expense('n', { amount: -5 })))).toBe(true);
    expect(await fails(db.run(expense('g', { category: 'nope' })))).toBe(true);
    expect((await db.all<{ n: number }>(sql`select count(*) as n from finance_expenses`))[0]!.n).toBe(1);
    close();
  });

  it('keeps one rate per month, only above zero, and keeps an expense when the person who typed it is deleted', async () => {
    const { db, close } = await fresh(TAG);
    await db.run(sql`insert into finance_rates (month, egp_per_usd) values ('2026-10', 5000)`);
    expect(await fails(db.run(sql`insert into finance_rates (month, egp_per_usd) values ('2026-10', 5100)`))).toBe(true);
    expect(await fails(db.run(sql`insert into finance_rates (month, egp_per_usd) values ('2026-11', 0)`))).toBe(true);

    await db.run(sql`insert into users (id, name, email, phone, password_hash, role) values ('o1', 'Owner', 'o1@example.com', '+201000000001', 'x', 'owner')`);
    await db.run(sql`insert into finance_expenses (id, title, category, kind, amount, currency, starts_on, created_by) values ('e1', 'Ads', 'marketing', 'once', 500, 'EGP', '2026-10-02', 'o1')`);
    await db.run(sql`delete from users where id = 'o1'`);
    expect(await db.all(sql`select id, created_by from finance_expenses`)).toEqual([{ id: 'e1', created_by: null }]);
    close();
  });
});
