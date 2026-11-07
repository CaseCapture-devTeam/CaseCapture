import { Hono } from 'hono';
import { postIssuesBodySchema, type PostIssuesAnswer } from '@casecapture/shared';
import type { AppDeps } from '../ports.js';
import { errorText } from '../db/atomic.js';
import { ApiError } from '../lib/errors.js';
import { getAuth, requireAuth } from '../lib/authMiddleware.js';
import { createRateLimiter, rateLimitMiddleware } from '../lib/rateLimit.js';
import { parseJsonBody } from '../lib/validate.js';
import { traceOp } from '../lib/tracing.js';
import { ingestIssues, networkFacts } from '../services/issues.js';

/** A body of up to 10 reports of at most 16 KB of facts each, plus the tallies (a little slack). */
export const ISSUES_BODY_MAX = 200 * 1024;
/** Sends per account per hour (a device normally sends a few times a day). */
export const ISSUES_SENDS_PER_HOUR = 30;

/**
 * `POST /v1/issues`: a device hands in its reports (a slow or failed sync, an app error, a video that could not be made, the dentist's own "Report a problem") and its daily request
 * tallies. See services/issues.ts for what is kept. The answer says how many were stored. The server adds Cloudflare's own request facts (country, region, internet provider, data
 * center); the IP address is never stored. Nothing here is ever read back by the dentist's other devices.
 */
export function createIssueRoutes(deps: AppDeps): Hono {
  const app = new Hono();
  const { db, config, now } = deps;
  const limiter = createRateLimiter({ windowMs: 60 * 60_000, max: ISSUES_SENDS_PER_HOUR });

  app.use('/issues', requireAuth(config));
  app.use('/issues', rateLimitMiddleware(limiter, now, (c) => `issues:${getAuth(c).userId}`));

  app.post('/issues', async (c) => {
    return traceOp(c, 'issues.ingest', async () => {
      const { userId } = getAuth(c);
      const body = await parseJsonBody(c, postIssuesBodySchema);
      try {
        const answer: PostIssuesAnswer = await ingestIssues(db, userId, body, networkFacts((c.get as (key: string) => unknown)('cf'), body.device.netType), now());
        c.set('reportsCount', body.reports.length);
        c.set('accepted', answer.accepted);
        c.set('dropped', answer.dropped);
        c.header('Cache-Control', 'no-store');
        return c.json(answer);
      } catch (err) {
        // The account was deleted while the device still held a pass: the same answer as any other call.
        if (errorText(err).includes('FOREIGN KEY')) {
          c.set('failureReason', 'account_deleted');
          throw new ApiError(401, 'unauthorized', 'Account no longer exists.');
        }
        throw err;
      }
    });
  });

  return app;
}
