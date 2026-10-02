import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import * as schema from './schema.js';

const DRIZZLE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../drizzle');
const TAG = '0014_yearly_pool';

type Db = ReturnType<typeof drizzle<typeof schema>>;

async function apply(db: Db, filter: (entry: { idx: number; tag: string }) => boolean): Promise<void> {
  const journal = JSON.parse(readFileSync(path.join(DRIZZLE, 'meta', '_journal.json'), 'utf8')) as { entries: { idx: number; tag: string }[] };
  for (const entry of journal.entries.filter(filter).sort((a, b) => a.idx - b.idx)) {
    const statements = readFileSync(path.join(DRIZZLE, `${entry.tag}.sql`), 'utf8')
      .split('--> statement-breakpoint')
      .map((part) => part.trim())
      .filter(Boolean);
    const items = statements.map((statement) => db.run(sql.raw(statement)));
    await db.batch(items as [(typeof items)[number], ...(typeof items)[number][]]);
  }
}

const one = async <T>(db: Db, query: ReturnType<typeof sql>): Promise<T> => (await db.all<T>(query))[0] as T;

async function freshAtVersion13(): Promise<{ db: Db; close: () => void }> {
  const client = createClient({ url: ':memory:' });
  await client.execute('PRAGMA foreign_keys = ON');
  const db = drizzle(client, { schema });
  await apply(db, (e) => e.idx < 14);
  return { db, close: () => client.close() };
}

const FEATURES = JSON.stringify({ formats: ['pptx'], watermark: false, branding: true, driveBackup: true, templates: true, maxDevices: 1, prioritySupport: false });

describe('migration 0014 (yearly pool: plans.yearly_bonus_cases, subscriptions.pool_cases)', () => {
  it('comes right after the email-campaigns migration (0013)', () => {
    const journal = JSON.parse(readFileSync(path.join(DRIZZLE, 'meta', '_journal.json'), 'utf8')) as { entries: { idx: number; tag: string }[] };
    expect(journal.entries[13]).toMatchObject({ idx: 13, tag: '0013_email_campaigns' });
    expect(journal.entries[14]).toMatchObject({ idx: 14, tag: TAG });
  });

  it('is exactly two plain ADD COLUMN statements (no table rebuild, no data steps)', () => {
    const text = readFileSync(path.join(DRIZZLE, `${TAG}.sql`), 'utf8');
    const statements = text
      .split('--> statement-breakpoint')
      .map((s) => s.replace(/^\s*--.*$/gm, '').trim())
      .filter(Boolean);
    expect(statements).toEqual([
      'ALTER TABLE `plans` ADD `yearly_bonus_cases` integer DEFAULT 0 NOT NULL;',
      'ALTER TABLE `subscriptions` ADD `pool_cases` integer;',
    ]);
    expect(text).not.toMatch(/DROP TABLE|CREATE TABLE|RENAME|INSERT INTO|UPDATE `/i);
  });

  it('keeps every existing plan and subscription as it was: no yearly bonus, and no pool, so the monthly resets continue', async () => {
    const { db, close } = await freshAtVersion13();
    await db.run(sql.raw(`insert into plans (id, code, name_en, name_ar, price_monthly, price_yearly, cases_per_month, features) values ('p1', 'basic', 'Basic', 'ب', 10000, 100000, 15, '${FEATURES}')`));
    await db.run(sql`insert into users (id, name, email, phone, password_hash, role) values ('u1', 'Dr One', 'one@example.com', '+201000000001', 'x', 'user')`);
    await db.run(sql`insert into subscriptions (id, user_id, plan_id, billing, status, starts_at, ends_at, price_paid) values ('s1', 'u1', 'p1', 'yearly', 'active', 1000, 31537000000, 100000)`);
    await db.run(sql`insert into subscriptions (id, user_id, plan_id, billing, status, starts_at, ends_at, price_paid, extra_days) values ('s2', 'u1', 'p1', 'monthly', 'scheduled', 31537000000, 34129000000, 10000, 3)`);

    await apply(db, (e) => e.tag === TAG);

    expect(await one<Record<string, unknown>>(db, sql`select code, price_monthly, price_yearly, cases_per_month, yearly_bonus_cases from plans where id = 'p1'`)).toEqual({
      code: 'basic',
      price_monthly: 10000,
      price_yearly: 100000,
      cases_per_month: 15,
      yearly_bonus_cases: 0,
    });
    expect(await db.all(sql`select id, billing, status, starts_at, ends_at, price_paid, extra_days, pool_cases from subscriptions order by id`)).toEqual([
      { id: 's1', billing: 'yearly', status: 'active', starts_at: 1000, ends_at: 31537000000, price_paid: 100000, extra_days: 0, pool_cases: null },
      { id: 's2', billing: 'monthly', status: 'scheduled', starts_at: 31537000000, ends_at: 34129000000, price_paid: 10000, extra_days: 3, pool_cases: null },
    ]);
    close();
  });

  it('the new columns accept a bonus and a pool; the bonus can never be null (default 0), the pool can', async () => {
    const { db, close } = await freshAtVersion13();
    await apply(db, (e) => e.tag === TAG);
    await db.run(sql.raw(`insert into plans (id, code, name_en, name_ar, price_monthly, price_yearly, cases_per_month, features, yearly_bonus_cases) values ('p1', 'basic', 'Basic', 'ب', 10000, 100000, 15, '${FEATURES}', 20)`));
    await db.run(sql.raw(`insert into plans (id, code, name_en, name_ar, price_monthly, price_yearly, features) values ('p2', 'pro', 'Pro', 'ب', 10000, 100000, '${FEATURES}')`));
    await db.run(sql`insert into users (id, name, email, phone, password_hash, role) values ('u1', 'Dr One', 'one@example.com', '+201000000001', 'x', 'user')`);
    await db.run(sql`insert into subscriptions (id, user_id, plan_id, billing, status, starts_at, ends_at, price_paid, pool_cases) values ('s1', 'u1', 'p1', 'yearly', 'active', 1000, 2000, 100000, 200)`);
    expect((await db.all<{ yearly_bonus_cases: number }>(sql`select yearly_bonus_cases from plans order by id`)).map((r) => r.yearly_bonus_cases)).toEqual([20, 0]);
    expect((await one<{ pool_cases: number }>(db, sql`select pool_cases from subscriptions where id = 's1'`)).pool_cases).toBe(200);
    await expect(db.run(sql.raw(`insert into plans (id, code, name_en, name_ar, price_monthly, price_yearly, features, yearly_bonus_cases) values ('p3', 'x', 'X', 'x', 1, 0, '${FEATURES}', null)`))).rejects.toThrow();
    close();
  });

  it('the table checks the plans and subscriptions already had are all still there (the migration did not rebuild the tables)', async () => {
    const { db, close } = await freshAtVersion13();
    await apply(db, (e) => e.tag === TAG);
    const ddl = async (table: string) => (await one<{ sql: string }>(db, sql.raw(`select sql from sqlite_master where type = 'table' and name = '${table}'`))).sql;
    const plans = await ddl('plans');
    for (const name of ['plans_price_monthly_check', 'plans_price_yearly_check', 'plans_cases_per_month_check', 'plans_badge_check']) expect(plans).toContain(name);
    const subs = await ddl('subscriptions');
    for (const name of ['subscriptions_source_check', 'subscriptions_billing_check', 'subscriptions_status_check', 'subscriptions_price_paid_check', 'subscriptions_extra_days_check', 'subscriptions_dates_check']) {
      expect(subs).toContain(name);
    }
    close();
  });
});
