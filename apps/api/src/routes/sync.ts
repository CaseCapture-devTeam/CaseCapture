import { Hono } from 'hono';
import { syncRequestSchema, type SyncResponse } from '@casecapture/shared';
import type { AppDeps } from '../ports.js';
import { ApiError, sendError } from '../lib/errors.js';
import { requireAuth, getAuth } from '../lib/authMiddleware.js';
import { issueLicence } from '../lib/licence.js';
import { createRateLimiter, rateLimitMiddleware } from '../lib/rateLimit.js';
import { findUserById } from '../services/users.js';
import { ingestSyncBatch } from '../services/syncIngest.js';
import { listUnreadNotifications } from '../services/notifications.js';
import { getRegistrationSettings } from '../services/consoleSettings.js';
import { currentContentVersion } from '../services/content.js';
import { deliverAnnouncements } from '../services/announcements.js';
import { MemoryCache, type JsonCache } from '../services/cache.js';
import { traceOp } from '../lib/tracing.js';

export const SYNC_RATE_LIMIT_PER_MINUTE = 120;
/** Unread notifications returned with each sync. */
export const SYNC_NOTIFICATION_LIMIT = 20;

export function createSyncRoutes(deps: AppDeps): Hono {
  const app = new Hono();
  const { db, config, now } = deps;
  const cache: JsonCache = deps.cache ?? new MemoryCache(now);
  const limiter = createRateLimiter({ windowMs: 60 * 1000, max: SYNC_RATE_LIMIT_PER_MINUTE });

  app.use('/sync', requireAuth(config));
  app.use('/sync', rateLimitMiddleware(limiter, now, (c) => `sync:${getAuth(c).userId}`));

  app.post('/sync', async (c) => {
    return traceOp(c, 'sync.ingest', async () => {
      const { userId } = getAuth(c);

      let raw: unknown;
      try {
        raw = await c.req.json();
      } catch {
        throw new ApiError(422, 'invalid_json', 'The request body must be valid JSON.');
      }

      const parsed = syncRequestSchema.safeParse(raw);
      if (!parsed.success) {
        // Never echo values back (they could be free text); report only paths and issue codes.
        const eventIssues = parsed.error.issues.filter((i) => i.path[0] === 'events' && typeof i.path[1] === 'number');
        if (eventIssues.length > 0) {
          const index = Math.min(...eventIssues.map((i) => i.path[1] as number));
          const fields = eventIssues
            .filter((i) => i.path[1] === index)
            .map((i) => ({ path: i.path.slice(2).join('.'), code: i.code }));
          return c.json({ error: { code: 'invalid_event', message: 'An event in the batch is not allowed.', index, fields } }, 422);
        }
        const fields = parsed.error.issues.map((i) => ({ path: i.path.join('.'), code: i.code }));
        return sendError(c, 422, 'validation_failed', 'The request is invalid.', fields);
      }

      const user = await findUserById(db, userId);
      if (!user) return sendError(c, 401, 'unauthorized', 'Account no longer exists.');
      if (user.status === 'suspended') return sendError(c, 403, 'account_suspended', 'This account has been suspended.');
      // The owner can require a verified email before a dentist's device may sync.
      if (!user.emailVerifiedAt && (await getRegistrationSettings(db)).emailVerificationRequired) {
        return sendError(c, 403, 'email_unverified', 'Please verify your email address to continue.');
      }

      // The live clock itself (not one reading of it): an attempt that has to start again reads it again.
      const { accepted, context, asOf } = await ingestSyncBatch(db, userId, parsed.data, now);
      // The owner's in-app messages (and gifts) come BEFORE the licence is signed, so a gift is already in the wallet of this response.
      // Free of cost when no campaign is live; a problem in here must never break a sync.
      const announcements = await deliverAnnouncements(db, cache, userId, context, now()).catch((err) => {
        console.error('announcement delivery failed', err);
        return [];
      });
      // At the moment the sync ended at: when it started a paid renewal, the card shows that renewal's fresh allowance.
      const licence = await issueLicence(config, db, { id: user.id, name: user.name }, Math.max(now(), asOf));
      const notifications = await listUnreadNotifications(db, userId, SYNC_NOTIFICATION_LIMIT);
      // The newest published content version rides along, so the app knows when to fetch GET /v1/content.
      const contentVersion = await currentContentVersion(db);
      const body: SyncResponse = { accepted, licence, notifications, contentVersion, announcements };
      return c.json(body, 200);
    });
  });

  return app;
}
