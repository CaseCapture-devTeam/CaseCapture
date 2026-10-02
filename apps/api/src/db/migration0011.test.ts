import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { OPPORTUNITY_IDS } from '@casecapture/shared';
import { errorText } from './atomic.js';
import * as schema from './schema.js';

const DRIZZLE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../drizzle');
const TAG = '0011_marketing_core';

type Db = ReturnType<typeof drizzle<typeof schema>>;

/** Apply the migration files with index below `upTo` (or just the one with tag `only`), statement by statement like `runMigrations`. */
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

async function freshAtVersion10(): Promise<{ db: Db; close: () => void }> {
  const client = createClient({ url: ':memory:' });
  await client.execute('PRAGMA foreign_keys = ON');
  const db = drizzle(client, { schema });
  await apply(db, (e) => e.idx < 11);
  return { db, close: () => client.close() };
}

/** The statement must fail, and the database error (drizzle wraps it) must match. */
const failsWith = async (statement: Promise<unknown>, pattern: RegExp): Promise<void> => {
  try {
    await statement;
  } catch (err) {
    expect(errorText(err)).toMatch(pattern);
    return;
  }
  throw new Error('the statement should have failed');
};

const one = async <T>(db: Db, query: ReturnType<typeof sql>): Promise<T> => ((await db.all<T>(query))[0] as T);

describe('migration 0011 (segments, campaigns, deliveries, automation rules, campaign gift index)', () => {
  it('comes right after the Drive-backup migration (0010) in the journal', () => {
    const journal = JSON.parse(readFileSync(path.join(DRIZZLE, 'meta', '_journal.json'), 'utf8')) as { entries: { idx: number; tag: string }[] };
    expect(journal.entries[10]).toMatchObject({ idx: 10, tag: '0010_drive_backup_default' });
    expect(journal.entries[11]).toMatchObject({ idx: 11, tag: TAG });
    expect(journal.entries.length).toBeGreaterThanOrEqual(12);
  });

  it('upgrades a database that already holds data: nothing existing changes, the six built-in segments appear, the new rules are enforced', async () => {
    const { db, close } = await freshAtVersion10();

    // The world before: two dentists, a wallet with every kind of bonus row, an audit row.
    await db.run(sql`insert into users (id, name, email, phone, password_hash, role, wallet_balance) values ('u1', 'Dr One', 'one@example.com', '+201000000001', 'x', 'user', 3000)`);
    await db.run(sql`insert into users (id, name, email, phone, password_hash, role) values ('u2', 'Dr Two', 'two@example.com', '+201000000002', 'x', 'user')`);
    await db.run(sql`insert into wallet_ledger (id, user_id, kind, amount, reason) values ('w1', 'u1', 'bonus', 1000, 'level:silver')`);
    await db.run(sql`insert into wallet_ledger (id, user_id, kind, amount, reason) values ('w2', 'u1', 'bonus', 1000, 'referral:inviter:u2')`);
    await db.run(sql`insert into wallet_ledger (id, user_id, kind, amount) values ('w3', 'u1', 'topup', 1000)`);
    await db.run(sql`insert into admin_audit_log (id, actor_id, action, target_type, target_id) values ('a1', null, 'x', 'user', 'u1')`);
    const before = await one<{ n: number }>(db, sql`select (select count(*) from users) + (select count(*) from wallet_ledger) + (select count(*) from admin_audit_log) as n`);

    await apply(db, (e) => e.tag === TAG);

    // existing data untouched
    expect(await one<{ n: number }>(db, sql`select (select count(*) from users) + (select count(*) from wallet_ledger) + (select count(*) from admin_audit_log) as n`)).toEqual(before);
    expect(await one<{ b: number }>(db, sql`select wallet_balance as b from users where id = 'u1'`)).toEqual({ b: 3000 });

    // the six built-in groups are there, with the Insights ids, and nothing else
    const builtin = await db.all<{ builtin_id: string; deleted_at: number | null; rule: string }>(sql`select builtin_id, deleted_at, rule from segments order by builtin_id`);
    expect(builtin.map((r) => r.builtin_id).sort()).toEqual([...OPPORTUNITY_IDS].sort());
    expect(builtin.every((r) => r.deleted_at === null)).toBe(true);
    expect(await one<{ n: number }>(db, sql`select count(*) as n from campaigns`)).toEqual({ n: 0 });
    expect(await one<{ n: number }>(db, sql`select count(*) as n from campaign_deliveries`)).toEqual({ n: 0 });
    expect(await one<{ n: number }>(db, sql`select count(*) as n from automation_rules`)).toEqual({ n: 0 });

    // a built-in id is unique; custom segments (no builtin id) can repeat
    await failsWith(db.run(sql`insert into segments (id, name, rule, builtin_id) values ('dup', 'x', '{}', 'quiet_14d')`), /UNIQUE/);
    await db.run(sql`insert into segments (id, name, rule) values ('c1', 'Custom', '{"all":[]}')`);
    await db.run(sql`insert into segments (id, name, rule) values ('c2', 'Custom', '{"all":[]}')`);

    // campaigns: the later channels are already allowed, nonsense is not
    const campaign = (id: string, kind: string, extra = '') =>
      sql.raw(`insert into campaigns (id, kind, name, status, content, gift_credits, starts_at ${extra ? ', ' + extra.split('=')[0] : ''}) values ('${id}', '${kind}', 'n', 'draft', '{}', ${kind === 'gift' ? 1 : 0}, 1000 ${extra ? ', ' + extra.split('=')[1] : ''})`);
    for (const kind of ['announcement', 'gift', 'email', 'whatsapp', 'autopilot']) await db.run(campaign(`k-${kind}`, kind));
    await failsWith(db.run(campaign('k-sms', 'sms')), /CHECK/);
    await failsWith(db.run(sql`insert into campaigns (id, kind, name, status, content, gift_credits, starts_at) values ('g0', 'gift', 'n', 'draft', '{}', 0, 1000)`), /CHECK/); // a gift gives something
    await failsWith(db.run(sql`insert into campaigns (id, kind, name, status, content, gift_credits, starts_at) values ('a1', 'announcement', 'n', 'draft', '{}', 3, 1000)`), /CHECK/); // an announcement gives nothing
    await failsWith(db.run(sql`insert into campaigns (id, kind, name, status, content, starts_at) values ('s1', 'announcement', 'n', 'live', '{}', 1000)`), /CHECK/);
    await failsWith(db.run(sql`insert into campaigns (id, kind, name, status, content, starts_at, ends_at) values ('e1', 'announcement', 'n', 'draft', '{}', 2000, 1000)`), /CHECK/);
    await failsWith(db.run(sql`insert into campaigns (id, kind, name, status, content, starts_at, max_recipients) values ('m1', 'announcement', 'n', 'draft', '{}', 1000, 0)`), /CHECK/);

    // deliveries: one per campaign and dentist
    await db.run(sql`insert into campaign_deliveries (id, campaign_id, user_id, delivered_at) values ('d1', 'k-announcement', 'u1', 1)`);
    await failsWith(db.run(sql`insert into campaign_deliveries (id, campaign_id, user_id, delivered_at) values ('d2', 'k-announcement', 'u1', 2)`), /UNIQUE/);
    await db.run(sql`insert into campaign_deliveries (id, campaign_id, user_id, delivered_at) values ('d3', 'k-announcement', 'u2', 2)`);

    // the campaign gift index: once per dentist and campaign, but level and referral rows (and plain bonuses) are not affected
    await db.run(sql`insert into wallet_ledger (id, user_id, kind, amount, reason) values ('c-a', 'u1', 'bonus', 1000, 'campaign:k-gift')`);
    await failsWith(db.run(sql`insert into wallet_ledger (id, user_id, kind, amount, reason) values ('c-b', 'u1', 'bonus', 1000, 'campaign:k-gift')`), /UNIQUE/);
    await db.run(sql`insert into wallet_ledger (id, user_id, kind, amount, reason) values ('c-c', 'u1', 'bonus', 1000, 'campaign:other')`);
    await db.run(sql`insert into wallet_ledger (id, user_id, kind, amount, reason) values ('c-d', 'u2', 'bonus', 1000, 'campaign:k-gift')`);
    await db.run(sql`insert into wallet_ledger (id, user_id, kind, amount, reason) values ('c-e', 'u1', 'adjustment', 500, 'campaign:k-gift')`); // not a bonus row
    await failsWith(db.run(sql`insert into wallet_ledger (id, user_id, kind, amount, reason) values ('l-b', 'u1', 'bonus', 1000, 'level:silver')`), /UNIQUE/); // the older indexes still hold

    // automation rules: one per key, the shape the Autopilot branch will use
    await db.run(sql`insert into automation_rules (id, key, content) values ('r1', 'trial_used_up_unpaid', '{}')`);
    await failsWith(db.run(sql`insert into automation_rules (id, key, content) values ('r2', 'trial_used_up_unpaid', '{}')`), /UNIQUE/);
    expect(await one<{ enabled: number; kind: string; cooldown_days: number }>(db, sql`select enabled, kind, cooldown_days from automation_rules where id = 'r1'`)).toEqual({ enabled: 0, kind: 'announcement', cooldown_days: 30 });

    // a campaign cannot be deleted from under its deliveries' segment, and a user's deliveries go with the user
    await db.run(sql`update campaigns set segment_id = 'c1' where id = 'k-announcement'`);
    await failsWith(db.run(sql`delete from segments where id = 'c1'`), /FOREIGN KEY/);
    await db.run(sql`delete from users where id = 'u2'`);
    expect(await one<{ n: number }>(db, sql`select count(*) as n from campaign_deliveries where user_id = 'u2'`)).toEqual({ n: 0 });
    close();
  });

  it('can run again without error (the built-in rows are inserted with INSERT OR IGNORE)', async () => {
    const { db, close } = await freshAtVersion10();
    await apply(db, (e) => e.tag === TAG);
    const statements = readFileSync(path.join(DRIZZLE, `${TAG}.sql`), 'utf8').split('--> statement-breakpoint').map((s) => s.trim());
    const seed = statements.find((s) => s.includes('INSERT OR IGNORE INTO `segments`'))!;
    await db.run(sql.raw(seed));
    expect(await one<{ n: number }>(db, sql`select count(*) as n from segments`)).toEqual({ n: 6 });
    close();
  });
});
