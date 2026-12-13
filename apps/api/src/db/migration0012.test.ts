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
const TAG = '0012_autopilot_whatsapp';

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

const failsWith = async (statement: Promise<unknown>, pattern: RegExp): Promise<void> => {
  try {
    await statement;
  } catch (err) {
    expect(errorText(err)).toMatch(pattern);
    return;
  }
  throw new Error('the statement should have failed');
};
const one = async <T>(db: Db, query: ReturnType<typeof sql>): Promise<T> => (await db.all<T>(query))[0] as T;

async function freshAtVersion11(): Promise<{ db: Db; close: () => void }> {
  const client = createClient({ url: ':memory:' });
  await client.execute('PRAGMA foreign_keys = ON');
  const db = drizzle(client, { schema });
  await apply(db, (e) => e.idx < 12);
  return { db, close: () => client.close() };
}

describe('migration 0012 (Autopilot windows, WhatsApp contact marks, do-not-contact flag)', () => {
  it('comes right after the marketing migration (0011) and is the latest', () => {
    const journal = JSON.parse(readFileSync(path.join(DRIZZLE, 'meta', '_journal.json'), 'utf8')) as { entries: { idx: number; tag: string }[] };
    expect(journal.entries[11]).toMatchObject({ idx: 11, tag: '0011_marketing_core' });
    expect(journal.entries[12]).toMatchObject({ idx: 12, tag: TAG });
  });

  it('upgrades a database that holds campaigns, deliveries and dentists without changing any of them', async () => {
    const { db, close } = await freshAtVersion11();
    await db.run(sql`insert into users (id, name, email, phone, password_hash, role) values ('u1', 'Dr One', 'one@example.com', '+201000000001', 'x', 'user')`);
    await db.run(sql`insert into users (id, name, email, phone, password_hash, role) values ('s1', 'Staff', 'staff@example.com', '+201000000009', 'x', 'marketing')`);
    await db.run(sql`insert into campaigns (id, kind, name, status, content, starts_at) values ('c1', 'announcement', 'Hello', 'active', '{}', 1000)`);
    await db.run(sql`insert into campaign_deliveries (id, campaign_id, user_id, delivered_at, seen_at, gift_amount) values ('d1', 'c1', 'u1', 2000, 2500, 0)`);
    await db.run(sql`insert into automation_rules (id, key, content) values ('r1', 'trial_finished', '{}')`);

    await apply(db, (e) => e.tag === TAG);

    // everything that was there is as it was; the new columns start empty (or "not blocked")
    expect(await one<Record<string, unknown>>(db, sql`select campaign_id, user_id, delivered_at, seen_at, gift_amount, window_start, contacted_at, contacted_by from campaign_deliveries where id = 'd1'`)).toEqual({
      campaign_id: 'c1',
      user_id: 'u1',
      delivered_at: 2000,
      seen_at: 2500,
      gift_amount: 0,
      window_start: 0,
      contacted_at: null,
      contacted_by: null,
    });
    expect(await one<Record<string, unknown>>(db, sql`select no_whatsapp from users where id = 'u1'`)).toEqual({ no_whatsapp: 0 });
    expect(await one<Record<string, unknown>>(db, sql`select audience_rule, monthly_gift_cap, campaign_id, cooldown_days, enabled from automation_rules where id = 'r1'`)).toEqual({ audience_rule: null, monthly_gift_cap: null, campaign_id: null, cooldown_days: 30, enabled: 0 });
    expect(await one<{ n: number }>(db, sql`select count(*) as n from segments`)).toEqual({ n: 6 }); // the seeds of 0011 are still there
    close();
  });

  it('a dentist can have several deliveries of one campaign, one per window; the same window twice is refused; a campaign (window 0) stays once per dentist', async () => {
    const { db, close } = await freshAtVersion11();
    await apply(db, (e) => e.tag === TAG);
    await db.run(sql`insert into users (id, name, email, phone, password_hash, role) values ('u1', 'Dr One', 'one@example.com', '+201000000001', 'x', 'user')`);
    await db.run(sql`insert into campaigns (id, kind, name, status, content, starts_at) values ('rule', 'autopilot', 'rule', 'active', '{}', 1000)`);
    await db.run(sql`insert into campaigns (id, kind, name, status, content, starts_at) values ('camp', 'announcement', 'x', 'active', '{}', 1000)`);
    await db.run(sql`insert into campaign_deliveries (id, campaign_id, user_id, delivered_at, window_start) values ('w1', 'rule', 'u1', 10, 0)`);
    await db.run(sql`insert into campaign_deliveries (id, campaign_id, user_id, delivered_at, window_start) values ('w2', 'rule', 'u1', 900000, 604800000)`);
    await failsWith(db.run(sql`insert into campaign_deliveries (id, campaign_id, user_id, delivered_at, window_start) values ('w3', 'rule', 'u1', 900001, 604800000)`), /UNIQUE/);
    await db.run(sql`insert into campaign_deliveries (id, campaign_id, user_id, delivered_at) values ('k1', 'camp', 'u1', 10)`);
    await failsWith(db.run(sql`insert into campaign_deliveries (id, campaign_id, user_id, delivered_at) values ('k2', 'camp', 'u1', 11)`), /UNIQUE/);
    close();
  });

  it('keeps at most one WhatsApp list per segment, and contact marks and rule links let go cleanly when a staff member or campaign is deleted', async () => {
    const { db, close } = await freshAtVersion11();
    await apply(db, (e) => e.tag === TAG);
    await db.run(sql`insert into users (id, name, email, phone, password_hash, role) values ('u1', 'Dr One', 'one@example.com', '+201000000001', 'x', 'user')`);
    await db.run(sql`insert into users (id, name, email, phone, password_hash, role) values ('s1', 'Staff', 'staff@example.com', '+201000000009', 'x', 'marketing')`);
    await db.run(sql`insert into segments (id, name, rule) values ('seg', 'Cairo', '{"all":[]}')`);
    await db.run(sql`insert into campaigns (id, kind, name, status, segment_id, content, starts_at) values ('wa1', 'whatsapp', 'Cairo', 'active', 'seg', '{}', 1000)`);
    await failsWith(db.run(sql`insert into campaigns (id, kind, name, status, segment_id, content, starts_at) values ('wa2', 'whatsapp', 'Cairo again', 'active', 'seg', '{}', 1000)`), /UNIQUE/);
    // ...but other kinds may share a segment, and a campaign for another segment is fine
    await db.run(sql`insert into campaigns (id, kind, name, status, segment_id, content, starts_at) values ('an1', 'announcement', 'x', 'draft', 'seg', '{}', 1000)`);
    await db.run(sql`insert into campaign_deliveries (id, campaign_id, user_id, delivered_at, contacted_at, contacted_by) values ('d1', 'wa1', 'u1', 5, 5, 's1')`);
    await db.run(sql`insert into automation_rules (id, key, content, campaign_id) values ('r1', 'trial_finished', '{}', 'an1')`);
    await db.run(sql`delete from users where id = 's1'`);
    expect(await one<Record<string, unknown>>(db, sql`select contacted_by, contacted_at from campaign_deliveries where id = 'd1'`)).toEqual({ contacted_by: null, contacted_at: 5 });
    await db.run(sql`delete from campaign_deliveries`);
    await db.run(sql`delete from campaigns where id = 'an1'`);
    expect(await one<Record<string, unknown>>(db, sql`select campaign_id from automation_rules where id = 'r1'`)).toEqual({ campaign_id: null });
    close();
  });

  it('the SQL file runs in order on a database that already ran every earlier migration (no leftover statements)', () => {
    const text = readFileSync(path.join(DRIZZLE, `${TAG}.sql`), 'utf8');
    expect(text.split('--> statement-breakpoint').filter((s) => s.trim()).length).toBe(10);
  });
});
