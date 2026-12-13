import { Hono } from 'hono';
import { adminInsightsResponseSchema, insightsDigestSettingSchema, insightsQuerySchema, type AdminInsightsResponse } from '@casecapture/shared';
import type { AppDeps } from '../ports.js';
import { getStaff, requirePermission } from '../lib/authMiddleware.js';
import { ApiError } from '../lib/errors.js';
import { createRateLimiter, rateLimitMiddleware } from '../lib/rateLimit.js';
import { parseJsonBody } from '../lib/validate.js';
import { auditCtx } from '../services/audit.js';
import { getInsights } from '../services/adminInsights.js';
import { getDigestStatus, sendDigestTo, setDigestEnabled } from '../services/insightsDigest.js';
import { MemoryCache, type JsonCache } from '../services/cache.js';
import { parseQuery } from './adminHelpers.js';

/** How long a computed Insights answer is reused. The page has a Refresh button (`?refresh=1`) for "now". */
export const INSIGHTS_CACHE_SECONDS = 600;
/** "Send me this now": at most this many per staff member in a window (each one sends a real e-mail and reads the numbers). */
export const DIGEST_SEND_LIMIT = { windowMs: 10 * 60 * 1000, max: 5 } as const;
/** Bump when the shape of the answer changes, so an old cached copy is never served to a newer page. */
const CACHE_VERSION = 'v3';

/**
 * Owner Console "Insights": one heavy read (a dozen aggregates over accounts, payments and anonymous usage events),
 * so the answer is cached for 10 minutes per range (KV on Cloudflare, memory elsewhere). Needs `insights.view`.
 *
 * Also the weekly e-mail's switch and its "Send me this now" button (the Sunday run itself is the Worker's cron, see services/insightsDigest.ts):
 * anyone who may view Insights sees the status and may send the e-mail to their OWN address; only an owner changes the switch.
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

  const digestDeps = { db, mailer: deps.mailer, config: deps.config };
  const ctxOf = (c: Parameters<typeof getStaff>[0]) => auditCtx(c, getStaff(c).userId, now());
  const sendLimiter = createRateLimiter(DIGEST_SEND_LIMIT);

  app.get('/admin/insights/digest', perm, async (c) => c.json(await getDigestStatus(db, deps.mailer)));

  app.put('/admin/insights/digest', perm, async (c) => {
    if (getStaff(c).role !== 'owner') throw new ApiError(403, 'owner_required', 'Only the owner can change the weekly e-mail.');
    const { enabled } = await parseJsonBody(c, insightsDigestSettingSchema);
    return c.json(await setDigestEnabled(db, deps.mailer, ctxOf(c), enabled));
  });

  app.post(
    '/admin/insights/digest/send',
    perm,
    rateLimitMiddleware(sendLimiter, now, (c) => `insights-digest:${getStaff(c).userId}`),
    async (c) => c.json(await sendDigestTo(digestDeps, ctxOf(c), getStaff(c).userId, now())),
  );

  return app;
}
