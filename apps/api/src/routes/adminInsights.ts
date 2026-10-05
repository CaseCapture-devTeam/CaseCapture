import { Hono } from 'hono';
import { adminInsightsResponseSchema, insightsQuerySchema, type AdminInsightsResponse } from '@casecapture/shared';
import type { AppDeps } from '../app.js';
import { requirePermission } from '../lib/authMiddleware.js';
import { getInsights } from '../services/adminInsights.js';
import { MemoryCache, type JsonCache } from '../services/cache.js';
import { parseQuery } from './adminHelpers.js';

/** How long a computed Insights answer is reused. The page has a Refresh button (`?refresh=1`) for "now". */
export const INSIGHTS_CACHE_SECONDS = 600;
/** Bump when the shape of the answer changes, so an old cached copy is never served to a newer page. */
const CACHE_VERSION = 'v2';

/**
 * Owner Console "Insights": one heavy read (a dozen aggregates over accounts, payments and anonymous usage events),
 * so the answer is cached for 10 minutes per range (KV on Cloudflare, memory elsewhere). Needs `insights.view`.
 */
export function createAdminInsightsRoutes(deps: AppDeps): Hono {
  const app = new Hono();
  const { db, now } = deps;
  const cache: JsonCache = deps.cache ?? new MemoryCache(now);
  const perm = requirePermission(deps.config, db, 'insights.view');

  app.get('/admin/insights', perm, async (c) => {
    const q = parseQuery(c, insightsQuerySchema);
    const key = `insights:${CACHE_VERSION}:${q.range}`;

    if (q.refresh !== '1') {
      const hit = await cache.get(key).catch(() => null);
      if (hit) {
        try {
          const parsed = adminInsightsResponseSchema.safeParse({ ...(JSON.parse(hit) as object), fromCache: true });
          if (parsed.success) return c.json(parsed.data satisfies AdminInsightsResponse);
        } catch {
          /* a damaged copy is simply recomputed below */
        }
      }
    }

    const body = await getInsights(db, now(), q.range);
    await cache.put(key, JSON.stringify(body), INSIGHTS_CACHE_SECONDS).catch(() => undefined);
    return c.json({ ...body, fromCache: false } satisfies AdminInsightsResponse);
  });

  return app;
}
