import { sql } from 'drizzle-orm';
import { maintenanceJobs } from '../db/schema.js';
import { eq } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { runAtomic } from '../db/atomic.js';
import { runWeeklyDigest } from './insightsDigest.js';
import { runExpiryNotices } from './expiryNotices.js';
import { purgeExpiredTeamCases, drainTeamTrash, TEAM_TRASH_DRAIN_CRON } from './teamCases.js';
import { pruneTeamNetwork } from './teamNetwork.js';
import { writeUsageStorage } from './usageStorage.js';
import { pruneIssues } from './issues.js';
import { runSorterDaily } from './sorter.js';
import { writeMeterServerCost } from './meterCost.js';
import { applyDueProposals } from './financeProposals.js';
import { randomUUID } from 'node:crypto';

export type MaintenanceJobKind =
  | 'weekly_digest'
  | 'expiry_notices'
  | 'team_cleanup'
  | 'usage_storage'
  | 'issues_prune'
  | 'sorter_daily'
  | 'finance_daily'
  | 'wallet_reconcile';

export interface MaintenanceJobDeps {
  db: Db;
  mailer: unknown;
  config: { MAIL_FROM?: string; ADMIN_EMAIL?: string; APP_URL?: string };
  storage?: { put: (k: string, b: Uint8Array, m: string, o?: { ttlSeconds?: number }) => Promise<void>; get: (k: string) => Promise<Uint8Array | null>; delete: (k: string) => Promise<void> };
  now: () => number;
  fetch?: typeof fetch;
}

async function enqueueMaintenanceJob(db: Db, kind: MaintenanceJobKind, dedupeKey: string, scheduledAt: number, now: number): Promise<{ id: string; status: string }> {
  const id = randomUUID();
  await db
    .insert(maintenanceJobs)
    .values({ id, kind, dedupeKey, status: 'queued', scheduledAt, createdAt: now, updatedAt: now })
    .onConflictDoNothing({ target: maintenanceJobs.dedupeKey });
  const rows = await db.select({ id: maintenanceJobs.id, status: maintenanceJobs.status }).from(maintenanceJobs).where(eq(maintenanceJobs.dedupeKey, dedupeKey)).limit(1);
  return { id: String(rows[0]?.id ?? id), status: String(rows[0]?.status ?? 'queued') };
}

export async function claimMaintenanceJob(db: Db, id: string, now: number): Promise<boolean> {
  const result = await db.update(maintenanceJobs).set({ status: 'running', startedAt: now, attempts: sql`${maintenanceJobs.attempts} + 1`, updatedAt: now }).where(sql`${maintenanceJobs.id} = ${id} and ${maintenanceJobs.status} in ('queued', 'failed')`).run();
  const r = result as { rowsAffected?: number; meta?: { changes?: number }; changes?: number };
  return Number(r.rowsAffected ?? r.meta?.changes ?? r.changes ?? 0) > 0;
}

export async function completeMaintenanceJob(db: Db, id: string, result: unknown, now: number): Promise<void> {
  await db.update(maintenanceJobs).set({ status: 'done', result: JSON.stringify(result ?? null), finishedAt: now, updatedAt: now }).where(eq(maintenanceJobs.id, id)).run();
}

export async function failMaintenanceJob(db: Db, id: string, error: string, now: number): Promise<void> {
  await db.update(maintenanceJobs).set({ status: 'failed', error, finishedAt: now, updatedAt: now }).where(eq(maintenanceJobs.id, id)).run();
}

export async function enqueueMaintenanceJobs(
  db: Db,
  now: number,
  cron: string | undefined,
  queue: { send: (msg: unknown) => Promise<void> },
): Promise<void> {
  const DAILY = '0 7 * * *';
  const kinds: MaintenanceJobKind[] = cron === DAILY
    ? ['expiry_notices', 'usage_storage', 'issues_prune', 'sorter_daily', 'finance_daily', 'wallet_reconcile', 'team_cleanup']
    : ['weekly_digest', 'team_cleanup'];
  const day = new Date(now).toISOString().slice(0, 10);
  const week = Math.floor(now / (7 * 24 * 60 * 60 * 1000));
  for (const kind of kinds) {
    const dedupeKey = kind === 'weekly_digest' ? 'weekly-digest:' + week : kind + ':' + day;
    const job = await enqueueMaintenanceJob(db, kind, dedupeKey, now, now);
    if (job.status !== 'queued') continue;
    await queue.send({ jobId: job.id, kind, dedupeKey, scheduledAt: now });
  }
}

export async function runMaintenanceJob(db: Db, kind: MaintenanceJobKind, now: number, deps: MaintenanceJobDeps): Promise<unknown> {
  switch (kind) {
    case 'weekly_digest':
      return runWeeklyDigest({ db, mailer: deps.mailer, config: deps.config } as never, now);
    case 'expiry_notices': {
      const rt = { db, config: { MAIL_FROM: deps.config.MAIL_FROM ?? '', ADMIN_EMAIL: deps.config.ADMIN_EMAIL ?? '' }, fetch: deps.fetch ?? fetch, now: () => now, allowPrivateEndpoints: false };
      return runExpiryNotices(rt as never, now);
    }
    case 'team_cleanup':
      if (deps.storage) {
        await purgeExpiredTeamCases({ db, storage: deps.storage }, now);
        await drainTeamTrash({ db, storage: deps.storage }, TEAM_TRASH_DRAIN_CRON, now);
      }
      await pruneTeamNetwork(db, now);
      return { ok: true };
    case 'usage_storage':
      return writeUsageStorage(db, now);
    case 'issues_prune':
      await pruneIssues(db, now);
      return { ok: true };
    case 'sorter_daily':
      return runSorterDaily(db, now);
    case 'finance_daily':
      await writeMeterServerCost(db, now);
      if (deps.storage) await applyDueProposals({ db, storage: deps.storage }, now);
      return { ok: true };
    case 'wallet_reconcile':
      return runWalletReconciliation(db, now);
    default:
      throw new Error('unknown maintenance job kind: ' + kind);
  }
}

export async function runWalletReconciliation(db: Db, now: number): Promise<{ mismatches: number }> {
  const rows = await db.all(sql`select u.id from users u left join (select user_id, sum(amount) as s from wallet_ledger group by user_id) l on l.user_id = u.id where coalesce(l.s, 0) <> u.wallet_balance`);
  const mismatches = (rows as Array<{ id: string }>).length;
  if (mismatches > 0) console.error('[wallet-reconcile] mismatches=' + mismatches + ' at ' + now);
  return { mismatches };
}
