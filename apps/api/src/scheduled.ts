import { runWeeklyDigest, type DigestDeps } from './services/insightsDigest.js';

/**
 * What a Cloudflare cron firing does (the Worker's `scheduled` handler calls this; see `triggers` in wrangler.jsonc): try the weekly Insights
 * e-mail. It lives in its own file, away from the Worker's WebAssembly imports, so a test can run it.
 *
 * It runs under `waitUntil` and NEVER throws: a failing cron must not turn into a retry storm or an error page, so anything that goes wrong
 * (bad settings, the database, the mail service) is only logged. The way back is the next firing or the owner's "Send me this now" button.
 */
export function handleScheduled(getDeps: () => DigestDeps, ctx: { waitUntil(promise: Promise<unknown>): void }, now: number = Date.now(), d1Calls?: () => number): void {
  ctx.waitUntil(
    (async () => {
      try {
        const result = await runWeeklyDigest(getDeps(), now);
        console.log(`[digest] sent=${result.sent} skipped=${result.skipped ?? 'no'} delivered=${result.delivered}${d1Calls ? ` d1calls=${d1Calls()}` : ''}`);
      } catch (error) {
        console.error('[digest] the weekly e-mail failed:', error instanceof Error ? error.message : 'unknown error');
      }
    })(),
  );
}
