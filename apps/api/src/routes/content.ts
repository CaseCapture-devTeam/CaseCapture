import { Hono } from 'hono';
import { z } from 'zod';
import type { ContentResponse } from '@casecapture/shared';
import type { AppDeps } from '../ports.js';
import { getAuth, requireAuth } from '../lib/authMiddleware.js';
import { createRateLimiter, rateLimitMiddleware } from '../lib/rateLimit.js';
import { parseQuery } from './adminHelpers.js';
import { currentContentVersion, getEffectiveContent } from '../services/content.js';

export const CONTENT_RATE_LIMIT_PER_MINUTE = 60;

const querySchema = z.object({ since: z.coerce.number().int().min(0).max(1_000_000_000).optional() });

/**
 * The published content, for every signed-in dentist's app. `?since=<version the device has>` answers 204 when the
 * device is already up to date, so a check costs almost nothing.
 */
export function createContentRoutes(deps: AppDeps): Hono {
  const app = new Hono();
  const { db, config, now } = deps;
  const limiter = createRateLimiter({ windowMs: 60 * 1000, max: CONTENT_RATE_LIMIT_PER_MINUTE });

  app.use('/content', requireAuth(config));
  app.use(
    '/content',
    rateLimitMiddleware(limiter, now, (c) => `content:${getAuth(c).userId}`),
  );

  app.get('/content', async (c) => {
    const { since } = parseQuery(c, querySchema);
    const version = await currentContentVersion(db);
    // Only this dentist's browser may keep a copy, and it must ask again before using it.
    c.header('Cache-Control', 'private, no-cache');
    const etag = `"content-v${version}"`;
    c.header('ETag', etag);
    if (since !== undefined && since >= version) return c.body(null, 204);
    if (c.req.header('if-none-match') === etag) return c.body(null, 304);
    const doc = await getEffectiveContent(db);
    const body: ContentResponse = { version: doc.version, doc };
    return c.json(body, 200);
  });

  return app;
}
