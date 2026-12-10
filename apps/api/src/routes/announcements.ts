import { Hono } from 'hono';
import { announcementEventSchema } from '@casecapture/shared';
import type { AppDeps } from '../ports.js';
import { ApiError } from '../lib/errors.js';
import { getAuth, requireAuth } from '../lib/authMiddleware.js';
import { createRateLimiter, rateLimitMiddleware } from '../lib/rateLimit.js';
import { parseJsonBody } from '../lib/validate.js';
import { recordAnnouncementEvent } from '../services/announcements.js';
import { uuidParam } from './adminHelpers.js';

export const ANNOUNCEMENT_EVENT_LIMIT_PER_MINUTE = 60;

/**
 * POST /v1/announcements/:id/event { type: 'seen' | 'clicked' | 'dismissed' }: the dentist's app reports what happened to a message.
 * Idempotent (the first time wins). An id that does not exist and one the dentist was never given both answer 404.
 */
export function createAnnouncementRoutes(deps: AppDeps): Hono {
  const app = new Hono();
  const { db, config, now } = deps;
  const limiter = createRateLimiter({ windowMs: 60 * 1000, max: ANNOUNCEMENT_EVENT_LIMIT_PER_MINUTE });

  app.use('/announcements/*', requireAuth(config, db));
  app.use('/announcements/*', rateLimitMiddleware(limiter, now, (c) => `announcement-event:${getAuth(c).userId}`));

  app.post('/announcements/:id/event', async (c) => {
    const { userId } = getAuth(c);
    const id = uuidParam(c, 'id', 'Announcement');
    const { type } = await parseJsonBody(c, announcementEventSchema);
    const found = await recordAnnouncementEvent(db, userId, id, type, now());
    if (!found) throw new ApiError(404, 'not_found', 'Announcement not found.');
    return c.json({ ok: true });
  });

  return app;
}
