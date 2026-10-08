import { runWeeklyDigest, type DigestDeps } from './services/insightsDigest.js';
import type { FileStorage } from './services/files.js';
import { TEAM_TRASH_DRAIN_CRON, drainTeamTrash, purgeExpiredTeamCases } from './services/teamCases.js';
import { pruneTeamNetwork } from './services/teamNetwork.js';

/** What a firing needs: the digest's dependencies, and (when given) the file store so team-case files that are no longer needed can be removed. */
export type ScheduledDeps = DigestDeps & { storage?: FileStorage };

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
export function handleScheduled(getDeps: () => ScheduledDeps, ctx: { waitUntil(promise: Promise<unknown>): void }, now: number = Date.now(), d1Calls?: () => number): void {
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
