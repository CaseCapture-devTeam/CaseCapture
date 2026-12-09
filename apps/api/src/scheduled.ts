import type { Config } from './config.js';
import { runExpiryNotices } from './services/expiryNotices.js';
import { enqueueMaintenanceJobs, runWalletReconciliation } from './services/maintenanceJobs.js';
import { runWeeklyDigest, type DigestDeps } from './services/insightsDigest.js';
import type { FileStorage } from './services/files.js';
import { TEAM_TRASH_DRAIN_CRON, drainTeamTrash, purgeExpiredTeamCases } from './services/teamCases.js';
import { pruneTeamNetwork } from './services/teamNetwork.js';
import { writeUsageStorage } from './services/usageStorage.js';
import { writeMeterServerCost } from './services/meterCost.js';
import { applyDueProposals } from './services/financeProposals.js';
import { pruneIssues } from './services/issues.js';
import { runSorterDaily } from './services/sorter.js';

/**
 * What a firing needs: the digest's dependencies, and (when given) the file store so team-case files that are no longer needed can be removed. The daily pass also
 * reads the two settings the phone notifications are signed with (`MAIL_FROM`, `ADMIN_EMAIL`); `fetch` and `allowPrivatePushEndpoints` are for tests (a fake push service).
 */
export type ScheduledDeps = DigestDeps & {
  storage?: FileStorage;
  config: DigestDeps['config'] & Partial<Pick<Config, 'MAIL_FROM' | 'ADMIN_EMAIL'>>;
  fetch?: typeof fetch;
  allowPrivatePushEndpoints?: boolean;
  queue?: { send: (msg: unknown) => Promise<void> };
  maintenanceDelivery?: 'inline' | 'queue';
};

/**
 * The daily firing (07:00 UTC, see `triggers` in wrangler.jsonc): the plan-ending notices and their phone notifications. The Sunday firings (05:00 and 06:00 UTC) are the
 * weekly digest and the team clean-up; a firing that does not name this cron keeps doing exactly that.
 */
export const DAILY_CRON = '0 7 * * *';

/**
 * What a Cloudflare cron firing does (the Worker's `scheduled` handler calls this; see `triggers` in wrangler.jsonc): try the weekly Insights
 * e-mail. It lives in its own file, away from the Worker's WebAssembly imports, so a test can run it.
 *
 * It runs under `waitUntil` and NEVER throws: a failing cron must not turn into a retry storm or an error page, so anything that goes wrong
 * (bad settings, the database, the mail service) is only logged. The way back is the next firing or the owner's "Send me this now" button.
 *
 * Every firing also tidies the team cases, in its OWN try/catch (a failure there never touches the digest, and the other way round): expired cases are
 * purged (a few at a time), a bounded number of queued file keys are removed from the store, the week-old "one e-mail per case per day" guard rows are deleted and
 * expired invitations by e-mail are revoked. No extra cron trigger: it rides on the existing ones.
 */
export function handleScheduled(
  getDeps: () => ScheduledDeps,
  ctx: { waitUntil(promise: Promise<unknown>): void },
  now: number = Date.now(),
  d1Calls?: () => number,
  /** The cron expression that fired (`event.cron`): `DAILY_CRON` runs the plan-ending pass instead of the weekly work. */
  cron?: string,
): void {
  let deps: ScheduledDeps | undefined;
  try { deps = getDeps(); } catch { deps = undefined; }
  if (deps?.maintenanceDelivery === 'queue' && deps.queue) {
    ctx.waitUntil(enqueueMaintenanceJobs(deps.db, now, cron, deps.queue).catch((error) => console.error('[maintenance] enqueue failed:', error instanceof Error ? error.message : 'unknown error')));
    return;
  }
  if (cron === DAILY_CRON) {
    ctx.waitUntil(runDaily(getDeps, now, d1Calls));
    return;
  }
  ctx.waitUntil(
    (async () => {
      try {
        const result = await runWeeklyDigest(getDeps(), now);
        console.log(`[digest] sent=${result.sent} skipped=${result.skipped ?? 'no'} delivered=${result.delivered}${d1Calls ? ` d1calls=${d1Calls()}` : ''}`);
      } catch (error) {
        console.error('[digest] the weekly e-mail failed:', error instanceof Error ? error.message : 'unknown error');
      }
      try {
        const deps = getDeps();
        if (deps.storage) {
          await purgeExpiredTeamCases({ db: deps.db, storage: deps.storage }, now);
          await drainTeamTrash({ db: deps.db, storage: deps.storage }, TEAM_TRASH_DRAIN_CRON, now);
        }
        // the e-mail guard rows older than a week go, and invitations by e-mail that ran out are revoked (it never throws)
        await pruneTeamNetwork(deps.db, now);
      } catch (error) {
        console.error('[team] the clean-up failed:', error instanceof Error ? error.message : 'unknown error');
      }
    })(),
  );
}

/** The daily pass, in its OWN try/catch like every other part of a firing: a failure is only logged, the next daily firing tries again (the SQL is idempotent). */
async function runDaily(getDeps: () => ScheduledDeps, now: number, d1Calls?: () => number): Promise<void> {
  try {
    const deps = getDeps();
    const rt = {
      db: deps.db,
      config: { MAIL_FROM: deps.config.MAIL_FROM ?? '', ADMIN_EMAIL: deps.config.ADMIN_EMAIL },
      fetch: (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => (deps.fetch ?? fetch)(input, init),
      now: () => now,
      allowPrivateEndpoints: deps.allowPrivatePushEndpoints,
    };
    const result = await runExpiryNotices(rt, now);
    console.log(`[expiry] written=${result.written} pushes=${result.pushRows}${d1Calls ? ` d1calls=${d1Calls()}` : ''}`);
  } catch (error) {
    console.error('[expiry] the plan-ending notices failed:', error instanceof Error ? error.name : 'unknown error');
  }
  // The usage meter's daily snapshot of what each dentist holds (bytes only), in its OWN try/catch: a failure here never touches the notices above, and the next daily firing writes it again.
  try {
    const result = await writeUsageStorage(getDeps().db, now);
    console.log(`[usage] storage dentists=${result.dentists} written=${result.written}${d1Calls ? ` d1calls=${d1Calls()}` : ''}`);
  } catch (error) {
    console.error('[usage] the storage snapshot failed:', error instanceof Error ? error.name : 'unknown error');
  }
  // The app's own problem reports: reports older than 30 days (a dentist's own 90) and old request tallies go, the groups' counts are worked out again. ONE database call, in its OWN try/catch;
  // idempotent, so the next daily firing simply runs it again.
  try {
    await pruneIssues(getDeps().db, now);
    console.log(`[issues] pruned${d1Calls ? ` d1calls=${d1Calls()}` : ''}`);
  } catch (error) {
    console.error('[issues] the clean-up failed:', error instanceof Error ? error.name : 'unknown error');
  }
  // The shared photo sorter: examples older than a year go, and the shared model is built again from the rest (k-means, a fixed seed). Two database calls, in its OWN try/catch;
  // idempotent, so the next daily firing simply runs it again.
  try {
    const r = await runSorterDaily(getDeps().db, now);
    console.log(`[sorter] version=${r.version} built=${r.built} examples=${r.examples}${d1Calls ? ` d1calls=${d1Calls()}` : ''}`);
  } catch (error) {
    console.error('[sorter] the daily model build failed:', error instanceof Error ? error.name : 'unknown error');
  }
  // Finance, in its OWN try/catch: this month's estimated server bill goes into the Finance tab (a real invoice the owner types still wins), then every price change the owner
  // approved whose day has come is made (through the same writers as Settings). Each is idempotent, so the next daily firing simply tries again.
  try {
    const result = await writeMeterServerCost(getDeps().db, now);
    console.log(`[finance] server cost month=${result.month} written=${result.written}${d1Calls ? ` d1calls=${d1Calls()}` : ''}`);
  } catch (error) {
    console.error('[finance] the server cost line failed:', error instanceof Error ? error.name : 'unknown error');
  }
  // The wallet check: every dentist's balance must equal their ledger sum. ONE database call, in its OWN try/catch; mismatches are logged only (the balance stays the source of truth until a human looks).
  try {
    const result = await runWalletReconciliation(getDeps().db, now);
    console.log(`[wallet-reconcile] mismatches=${result.mismatches}${d1Calls ? ` d1calls=${d1Calls()}` : ''}`);
  } catch (error) {
    console.error('[wallet-reconcile] the check failed:', error instanceof Error ? error.name : 'unknown error');
  }
  try {
    const deps = getDeps();
    // The file store is only touched when the payments QR changes, which a price change never does: a stand-in that refuses is enough when the Worker gave none.
    const storage: FileStorage = deps.storage ?? { put: async () => { throw new Error('no file store'); }, get: async () => null, delete: async () => undefined };
    const result = await applyDueProposals({ db: deps.db, storage }, now);
    console.log(`[finance] scheduled changes due=${result.due} started=${result.applied}${d1Calls ? ` d1calls=${d1Calls()}` : ''}`);
  } catch (error) {
    console.error('[finance] the scheduled changes failed:', error instanceof Error ? error.name : 'unknown error');
  }
}
