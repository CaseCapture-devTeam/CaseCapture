import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sql } from 'drizzle-orm';
import { createTestContext, type TestContext } from '../test/helpers.js';
import { makeUser } from '../test/adminHelpers.js';
import { claimMaintenanceJob, completeMaintenanceJob, enqueueMaintenanceJobs, failMaintenanceJob, runWalletReconciliation } from './maintenanceJobs.js';

const NOW = Date.UTC(2026, 9, 12, 7, 0, 0);

describe('maintenance jobs', () => {
  let ctx: TestContext;
  beforeEach(async () => {
    ctx = await createTestContext({ simpleCatalogue: true });
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await ctx.close();
  });

  it('enqueues one row per kind for the day, and never re-sends a job that is already done', async () => {
    const send = vi.fn(async () => {});
    await enqueueMaintenanceJobs(ctx.db, NOW, '0 7 * * *', { send });
    const rows = await ctx.db.all<{ id: string; kind: string; status: string }>(sql`select id, kind, status from maintenance_jobs order by kind`);
    expect(rows.map((r) => r.status)).toEqual(rows.map(() => 'queued'));
    expect(send).toHaveBeenCalledTimes(7);

    // the same cron firing again: queued jobs may be re-sent (at-least-once), but a DONE job never is
    await completeMaintenanceJob(ctx.db, rows[0]!.id, null, NOW);
    await enqueueMaintenanceJobs(ctx.db, NOW + 60_000, '0 7 * * *', { send });
    expect(send).toHaveBeenCalledTimes(13);
    expect((await ctx.db.all(sql`select id from maintenance_jobs`)).length).toBe(7);
  });

  it('claims only queued or failed jobs, and a done job cannot be claimed again', async () => {
    const send = vi.fn(async () => {});
    await enqueueMaintenanceJobs(ctx.db, NOW, '0 7 * * *', { send });
    const [job] = await ctx.db.all<{ id: string }>(sql`select id from maintenance_jobs order by kind limit 1`);

    expect(await claimMaintenanceJob(ctx.db, job.id, NOW)).toBe(true);
    expect(await claimMaintenanceJob(ctx.db, job.id, NOW)).toBe(false);
    await completeMaintenanceJob(ctx.db, job.id, { ok: 1 }, NOW);
    expect(await claimMaintenanceJob(ctx.db, job.id, NOW)).toBe(false);

    await failMaintenanceJob(ctx.db, job.id, 'boom', NOW);
    expect(await claimMaintenanceJob(ctx.db, job.id, NOW)).toBe(true);
  });

  it('reconciles the wallet: a dentist whose balance does not match their ledger is counted', async () => {
    const a = await makeUser(ctx);
    const b = await makeUser(ctx);
    await ctx.db.run(sql`insert into wallet_ledger (id, user_id, kind, amount, case_ref, cycle, created_at) values ('l1', ${a.id}, 'topup', 250, NULL, NULL, ${NOW})`);
    await ctx.db.run(sql`update users set wallet_balance = 250 where id = ${a.id}`);
    // b has a stale balance: ledger empty but balance says 500
    await ctx.db.run(sql`update users set wallet_balance = 500 where id = ${b.id}`);

    const result = await runWalletReconciliation(ctx.db, NOW);
    expect(result).toEqual({ mismatches: 1 });
    const again = await runWalletReconciliation(ctx.db, NOW);
    expect(again).toEqual({ mismatches: 1 });
  });
});
