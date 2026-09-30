import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createDb } from './node.js';
import type { Db } from './client.js';
import { errorText } from './atomic.js';

const FOLDER = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../drizzle');

async function apply(db: Db, tag: string): Promise<void> {
  const statements = readFileSync(path.join(FOLDER, `${tag}.sql`), 'utf8')
    .split('--> statement-breakpoint')
    .map((part) => part.trim())
    .filter(Boolean);
  const items = statements.map((s) => db.run(sql.raw(s)));
  // One batch, exactly like the Node migration runner (and like `wrangler d1 migrations apply`).
  await db.batch(items as [(typeof items)[number], ...(typeof items)[number][]]);
}

/**
 * Migration 0001 (wallet) rebuilds two tables, `payment_requests` and `quota_ledger`. The rebuild of payment_requests runs
 * DROP TABLE, which would set subscriptions.source_request_id to NULL through its ON DELETE SET NULL rule; the migration
 * saves and restores those links. This test runs it on a database that already holds data.
 */
describe('migration 0001_credits_wallet on existing data', () => {
  it('keeps every row, keeps the links from subscriptions to their payment requests and the new rules work', async () => {
    const handle = await createDb(':memory:');
    const db = handle.db;
    await apply(db, '0000_baseline');

    await db.run(sql`insert into users (id, name, email, phone, password_hash) values ('u1', 'Dr A', 'a@example.com', '+201000000001', 'x'), ('u2', 'Dr B', 'b@example.com', '+201000000002', 'x')`);
    await db.run(
      sql`insert into plans (id, code, name_en, name_ar, price_monthly, price_yearly, cases_per_month, features) values ('p1', 'basic', 'Basic', 'x', 30000, 300000, 20, '{}')`,
    );
    await db.run(sql`insert into packs (id, code, name_en, name_ar, cases, price) values ('k1', 'plus5', '+5', 'x', 5, 10000)`);
    await db.run(sql`insert into files (id, owner_user_id, purpose, mime, size, sha256, storage_key) values ('f1', 'u1', 'receipt', 'image/png', 12, 'h', 'k1'), ('f2', 'u1', 'receipt', 'image/png', 12, 'h', 'k2')`);
    await db.run(
      sql`insert into payment_requests (id, user_id, kind, plan_id, billing, pack_id, amount, method, reference_code, sender_phone, transaction_ref, receipt_file_id, status, current_plan_snapshot, preview)
        values ('r1', 'u1', 'plan', 'p1', 'monthly', null, 30000, 'instapay', 'CC-AAAA', '010', 'TX1', 'f1', 'approved', '{}', '{}'),
               ('r2', 'u1', 'pack', null, null, 'k1', 10000, 'instapay', 'CC-BBBB', '010', 'TX2', 'f2', 'pending', '{}', '{}')`,
    );
    await db.run(
      sql`insert into subscriptions (id, user_id, plan_id, billing, status, starts_at, ends_at, price_paid, source_request_id)
        values ('s1', 'u1', 'p1', 'monthly', 'active', 1000, 2000, 30000, 'r1'), ('s2', 'u2', 'p1', 'monthly', 'active', 1000, 2000, 0, null)`,
    );
    await db.run(
      sql`insert into quota_ledger (id, user_id, case_uuid, event_id, source, counted_at, overage)
        values ('q1', 'u1', 'case-1', 'e1', 'plan', 1500, 0), ('q2', 'u1', 'case-2', 'e2', 'bonus', 1600, 1)`,
    );

    await apply(db, '0001_credits_wallet');

    // Nothing was lost.
    const requests = await db.all<Record<string, unknown>>(sql`select id, kind, status, topup_amount, topup_bonus from payment_requests order by id`);
    expect(requests).toEqual([
      { id: 'r1', kind: 'plan', status: 'approved', topup_amount: null, topup_bonus: null },
      { id: 'r2', kind: 'pack', status: 'pending', topup_amount: null, topup_bonus: null },
    ]);
    const subs = await db.all<Record<string, unknown>>(sql`select id, source_request_id from subscriptions order by id`);
    expect(subs).toEqual([
      { id: 's1', source_request_id: 'r1' },
      { id: 's2', source_request_id: null },
    ]);
    const ledger = await db.all<Record<string, unknown>>(sql`select id, source, overage, cycle, reason, charged, event_at from quota_ledger order by id`);
    expect(ledger).toEqual([
      { id: 'q1', source: 'plan', overage: 0, cycle: 1, reason: null, charged: 0, event_at: null },
      { id: 'q2', source: 'bonus', overage: 1, cycle: 1, reason: null, charged: 0, event_at: null },
    ]);
    expect(await db.all(sql`select wallet_balance from users`)).toEqual([{ wallet_balance: 0 }, { wallet_balance: 0 }]);
    expect(await db.all(sql`pragma foreign_key_check`)).toEqual([]);
    expect(await db.all(sql`pragma integrity_check`)).toEqual([{ integrity_check: 'ok' }]);

    // The new rules.
    await db.run(
      sql`insert into payment_requests (id, user_id, kind, amount, topup_amount, method, reference_code, sender_phone, transaction_ref, receipt_file_id, current_plan_snapshot, preview)
        values ('r3', 'u1', 'topup', 25000, 25000, 'instapay', 'CC-CCCC', '010', 'TX3', 'f1', '{}', '{}')`,
    );
    await expect(
      db.run(sql`insert into payment_requests (id, user_id, kind, amount, method, reference_code, sender_phone, transaction_ref, receipt_file_id, current_plan_snapshot, preview) values ('r4', 'u1', 'topup', 1, 'instapay', 'CC-DDDD', '010', 'TX4', 'f1', '{}', '{}')`),
    ).rejects.toSatisfy((e: unknown) => errorText(e).includes('CHECK constraint'));
    await db.run(sql`insert into quota_ledger (id, user_id, case_uuid, event_id, source, counted_at, cycle, reason) values ('q3', 'u1', 'case-1', 'e3', 'wallet', 1700, 2, 'window_expired')`);
    await expect(db.run(sql`insert into quota_ledger (id, user_id, case_uuid, event_id, source, counted_at, cycle) values ('q4', 'u1', 'case-1', 'e4', 'plan', 1800, 2)`)).rejects.toSatisfy((e: unknown) => errorText(e).includes('UNIQUE constraint'));
    await db.run(sql`insert into wallet_ledger (id, user_id, kind, amount, payment_request_id) values ('w1', 'u1', 'topup', 25000, 'r3')`);
    await expect(db.run(sql`insert into wallet_ledger (id, user_id, kind, amount, payment_request_id) values ('w2', 'u1', 'topup', 25000, 'r3')`)).rejects.toSatisfy((e: unknown) => errorText(e).includes('UNIQUE constraint'));
    await expect(db.run(sql`insert into wallet_ledger (id, user_id, kind, amount) values ('w3', 'u1', 'charge', 500)`)).rejects.toSatisfy((e: unknown) => errorText(e).includes('CHECK constraint'));
    await expect(db.run(sql`insert into wallet_ledger (id, user_id, kind, amount, case_ref, cycle) values ('w4', 'u1', 'charge', -500, 'case-1', 2), ('w5', 'u1', 'charge', -500, 'case-1', 2)`)).rejects.toSatisfy((e: unknown) => errorText(e).includes('UNIQUE constraint'));
    await handle.close();
  });

  it('applies to an empty database too', async () => {
    const handle = await createDb(':memory:');
    await apply(handle.db, '0000_baseline');
    await apply(handle.db, '0001_credits_wallet');
    expect(await handle.db.all(sql`pragma foreign_key_check`)).toEqual([]);
    await handle.close();
  });
});
