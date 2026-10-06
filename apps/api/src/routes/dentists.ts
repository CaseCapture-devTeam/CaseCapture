import { Hono } from 'hono';
import { STAGE_NOTICE_PER_MINUTE_MAX, dentistSearchQuerySchema, stageNoticeBodySchema, type DentistSearchResponse, type StageNoticeResponse } from '@casecapture/shared';
import type { AppDeps } from '../app.js';
import { requireAuth, getAuth } from '../lib/authMiddleware.js';
import { UUID_RE } from '../lib/cursor.js';
import { ApiError } from '../lib/errors.js';
import { createRateLimiter, rateLimitMiddleware } from '../lib/rateLimit.js';
import { parseJsonBody } from '../lib/validate.js';
import { searchDentists, sendStageNotice } from '../services/dentistDirectory.js';
import { parseQuery } from './adminHelpers.js';

/**
 * Colleague search and "Notify" for the "Specialist" field of a treatment stage (see services/dentistDirectory.ts). The caller must be signed in; the
 * search answer is only `{ id, name, specialty, governorate }` of colleagues who can be found, and every answer, errors included, is `private, no-store`.
 */
export function createDentistRoutes(deps: AppDeps): Hono {
  const app = new Hono();
  const { db, config, now } = deps;
  const searchLimiter = createRateLimiter({ windowMs: 60_000, max: 30 });
  const noticeLimiter = createRateLimiter({ windowMs: 60_000, max: STAGE_NOTICE_PER_MINUTE_MAX });
  const byUser = (name: string) => (c: Parameters<typeof getAuth>[0]) => `${name}:${getAuth(c).userId}`;

  const noStore = (c: Parameters<typeof getAuth>[0], next: () => Promise<void>) => {
    c.header('Cache-Control', 'private, no-store');
    return next();
  };
  for (const path of ['/dentists', '/dentists/*']) {
    app.use(path, noStore);
    app.use(path, requireAuth(config));
  }

  app.get('/dentists/search', rateLimitMiddleware(searchLimiter, now, byUser('dentist-search')), async (c) => {
    const { q } = parseQuery(c, dentistSearchQuerySchema);
    const body: DentistSearchResponse = { dentists: await searchDentists(db, getAuth(c).userId, q) };
    return c.json(body);
  });

  // The body (a strict object holding only the stage title) is checked first. Then every "no" about the colleague is the same 404, an id that is not
  // even a UUID included, so accounts cannot be probed.
  app.post('/dentists/:id/stage-notice', rateLimitMiddleware(noticeLimiter, now, byUser('stage-notice')), async (c) => {
    const { stageTitle } = await parseJsonBody(c, stageNoticeBodySchema);
    const id = c.req.param('id');
    if (!UUID_RE.test(id)) throw new ApiError(404, 'dentist_not_found', 'This colleague was not found.');
    const body: StageNoticeResponse = await sendStageNotice(db, getAuth(c).userId, id, stageTitle, now());
    return c.json(body);
  });

  return app;
}
