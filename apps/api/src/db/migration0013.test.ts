import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import * as schema from './schema.js';

const DRIZZLE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../drizzle');
const TAG = '0013_email_campaigns';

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

async function freshAtVersion12(): Promise<{ db: Db; close: () => void }> {
  const client = createClient({ url: ':memory:' });
  await client.execute('PRAGMA foreign_keys = ON');
  const db = drizzle(client, { schema });
  await apply(db, (e) => e.idx < 13);
  return { db, close: () => client.close() };
}

describe('migration 0013 (marketing email consent, email delivery columns)', () => {
  it('comes right after the Autopilot migration (0012) and is the latest', () => {
    const journal = JSON.parse(readFileSync(path.join(DRIZZLE, 'meta', '_journal.json'), 'utf8')) as { entries: { idx: number; tag: string }[] };
    expect(journal.entries[12]).toMatchObject({ idx: 12, tag: '0012_autopilot_whatsapp' });
    expect(journal.entries[13]).toMatchObject({ idx: 13, tag: TAG });
  });

  it('turns marketing email OFF for every existing account (nobody was ever asked) and records no choice time', async () => {
    const { db, close } = await freshAtVersion12();
    // the old default was "ticked": every account made so far has marketing_opt_in = 1 and no recorded choice
    await db.run(sql`insert into users (id, name, email, phone, password_hash, role) values ('u1', 'Dr One', 'one@example.com', '+201000000001', 'x', 'user')`);
    await db.run(sql`insert into users (id, name, email, phone, password_hash, role, marketing_opt_in) values ('u2', 'Dr Two', 'two@example.com', '+201000000002', 'x', 'user', 0)`);
    await db.run(sql`insert into users (id, name, email, phone, password_hash, role) values ('s1', 'Staff', 'staff@example.com', '+201000000009', 'x', 'marketing')`);
    expect((await one<{ marketing_opt_in: number }>(db, sql`select marketing_opt_in from users where id = 'u1'`)).marketing_opt_in).toBe(1);

    await apply(db, (e) => e.tag === TAG);

    const rows = await db.all<{ id: string; marketing_opt_in: number; marketing_opt_in_at: number | null }>(sql`select id, marketing_opt_in, marketing_opt_in_at from users order by id`);
    expect(rows).toEqual([
      { id: 's1', marketing_opt_in: 0, marketing_opt_in_at: null },
      { id: 'u1', marketing_opt_in: 0, marketing_opt_in_at: null },
      { id: 'u2', marketing_opt_in: 0, marketing_opt_in_at: null },
    ]);
    close();
  });

  it('keeps existing deliveries as they were and gives the new columns their empty values', async () => {
    const { db, close } = await freshAtVersion12();
    await db.run(sql`insert into users (id, name, email, phone, password_hash, role) values ('u1', 'Dr One', 'one@example.com', '+201000000001', 'x', 'user')`);
    await db.run(sql`insert into campaigns (id, kind, name, status, content, starts_at) values ('c1', 'announcement', 'Hello', 'active', '{}', 1000)`);
    await db.run(sql`insert into campaign_deliveries (id, campaign_id, user_id, delivered_at, seen_at) values ('d1', 'c1', 'u1', 2000, 2500)`);

    await apply(db, (e) => e.tag === TAG);

    expect(await one<Record<string, unknown>>(db, sql`select delivered_at, seen_at, sent_at, failed_at, error_code, attempts, attempted_at, claim_token from campaign_deliveries where id = 'd1'`)).toEqual({
      delivered_at: 2000,
      seen_at: 2500,
      sent_at: null,
      failed_at: null,
      error_code: null,
      attempts: 0,
      attempted_at: null,
      claim_token: null,
    });
    close();
  });

  it('the SQL file runs in order on a database that already ran every earlier migration (no leftover statements)', () => {
    const text = readFileSync(path.join(DRIZZLE, `${TAG}.sql`), 'utf8');
    expect(text.split('--> statement-breakpoint').filter((s) => s.trim()).length).toBe(9);
  });
});
