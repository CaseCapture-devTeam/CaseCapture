import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import * as schema from './schema.js';

const DRIZZLE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../drizzle');
const TAG = '0016_reward_gifts';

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

async function freshAtVersion(maxIdxExclusive: number): Promise<{ db: Db; close: () => void }> {
  const client = createClient({ url: ':memory:' });
  await client.execute('PRAGMA foreign_keys = ON');
  const db = drizzle(client, { schema });
  await apply(db, (e) => e.idx < maxIdxExclusive);
  return { db, close: () => client.close() };
}

const addUsers = async (db: Db): Promise<void> => {
  await db.run(sql`insert into users (id, name, email, phone, password_hash, role) values ('u1', 'Dr One', 'one@example.com', '+201000000001', 'x', 'user')`);
  await db.run(sql`insert into users (id, name, email, phone, password_hash, role) values ('u2', 'Dr Two', 'two@example.com', '+201000000002', 'x', 'user')`);
};
const ledgerRow = (db: Db, id: string, userId: string, reason: string | null, kind = 'bonus') =>
  db.run(sql`insert into wallet_ledger (id, user_id, kind, amount, reason) values (${id}, ${userId}, ${kind}, 500, ${reason})`);

describe('migration 0016 (reward gifts: one streak gift and one weekly gift per dentist and week)', () => {
  it('comes right after the account-mirror migration (0015)', () => {
    expect(journal().entries[15]).toMatchObject({ idx: 15, tag: '0015_account_mirror' });
    expect(journal().entries[16]).toMatchObject({ idx: 16, tag: TAG });
  });

  it('is exactly two CREATE UNIQUE INDEX statements (no columns, no table rebuild, no data step)', () => {
    const text = readFileSync(path.join(DRIZZLE, `${TAG}.sql`), 'utf8');
    const statements = text
      .split('--> statement-breakpoint')
      .map((s) => s.replace(/^\s*--.*$/gm, '').trim())
      .filter(Boolean);
    expect(statements).toHaveLength(2);
    expect(statements[0]).toMatch(/^CREATE UNIQUE INDEX `wallet_ledger_streak_gift_unique` ON `wallet_ledger` \(`user_id`,`reason`\) WHERE .*LIKE 'streak:%';$/);
    expect(statements[1]).toMatch(/^CREATE UNIQUE INDEX `wallet_ledger_weekly_gift_unique` ON `wallet_ledger` \(`user_id`,`reason`\) WHERE .*LIKE 'weekly:%';$/);
    expect(statements.join('\n')).not.toMatch(/DROP TABLE|CREATE TABLE|RENAME|INSERT INTO|UPDATE `|ALTER TABLE|PRAGMA/i);
  });

  it('applies on top of 0014/0015 data without touching the existing ledger rows', async () => {
    const { db, close } = await freshAtVersion(16);
    await addUsers(db);
    await ledgerRow(db, 'a', 'u1', 'level:silver');
    await ledgerRow(db, 'b', 'u1', 'campaign:c1');
    await ledgerRow(db, 'c', 'u1', 'referral:inviter:u2');
    await ledgerRow(db, 'd', 'u1', null);
    await ledgerRow(db, 'e', 'u1', 'streak:2026-01-03', 'refund');
    await apply(db, (e) => e.tag === TAG);
    expect(await db.all(sql`select id, kind, amount, reason from wallet_ledger order by id`)).toEqual([
      { id: 'a', kind: 'bonus', amount: 500, reason: 'level:silver' },
      { id: 'b', kind: 'bonus', amount: 500, reason: 'campaign:c1' },
      { id: 'c', kind: 'bonus', amount: 500, reason: 'referral:inviter:u2' },
      { id: 'd', kind: 'bonus', amount: 500, reason: null },
      { id: 'e', kind: 'refund', amount: 500, reason: 'streak:2026-01-03' },
    ]);
    close();
  });

  it('applies on a fresh database and creates both indexes next to the older gift indexes', async () => {
    const { db, close } = await freshAtVersion(17);
    const names = (await db.all<{ name: string }>(sql`select name from sqlite_master where type = 'index' and tbl_name = 'wallet_ledger' order by name`)).map((r) => r.name);
    expect(names).toEqual(expect.arrayContaining(['wallet_ledger_streak_gift_unique', 'wallet_ledger_weekly_gift_unique', 'wallet_ledger_level_gift_unique']));
    close();
  });

  it('rejects a second streak gift or weekly gift for the same dentist and week, but allows other dentists, other weeks and other reasons', async () => {
    const { db, close } = await freshAtVersion(17);
    await addUsers(db);
    await ledgerRow(db, 's1', 'u1', 'streak:2026-10-03');
    await expect(ledgerRow(db, 's2', 'u1', 'streak:2026-10-03')).rejects.toThrow();
    await ledgerRow(db, 's3', 'u2', 'streak:2026-10-03');
    await ledgerRow(db, 's4', 'u1', 'streak:2026-10-10');
    await ledgerRow(db, 'w1', 'u1', 'weekly:2026-10-03');
    await expect(ledgerRow(db, 'w2', 'u1', 'weekly:2026-10-03')).rejects.toThrow();
    await ledgerRow(db, 'w3', 'u2', 'weekly:2026-10-03');
    await ledgerRow(db, 'w4', 'u1', 'weekly:2026-10-10');
    // The streak gift and the weekly gift of the same week do not collide with each other.
    expect((await db.all(sql`select id from wallet_ledger where user_id = 'u1' and reason like '%2026-10-03'`)).length).toBe(2);
    // Other reasons keep working as before: the level gift index still holds, and rows that are not 'bonus' are not constrained.
    await ledgerRow(db, 'l1', 'u1', 'level:silver');
    await expect(ledgerRow(db, 'l2', 'u1', 'level:silver')).rejects.toThrow();
    await ledgerRow(db, 'x1', 'u1', 'streakish');
    await ledgerRow(db, 'x2', 'u1', 'streakish');
    await ledgerRow(db, 'a1', 'u1', 'streak:2026-10-03', 'refund');
    await ledgerRow(db, 'a2', 'u1', 'streak:2026-10-03', 'refund');
    close();
  });

  it('a rejected duplicate inside a batch rolls the whole batch back (the gift is paid once)', async () => {
    const { db, close } = await freshAtVersion(17);
    await addUsers(db);
    await ledgerRow(db, 's1', 'u1', 'weekly:2026-10-03');
    await expect(db.batch([ledgerRow(db, 't1', 'u1', 'streak:2026-10-03'), ledgerRow(db, 't2', 'u1', 'weekly:2026-10-03')])).rejects.toThrow();
    expect((await db.all<{ id: string }>(sql`select id from wallet_ledger order by id`)).map((r) => r.id)).toEqual(['s1']);
    close();
  });
});
