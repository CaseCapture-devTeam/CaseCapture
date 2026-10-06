import { Hono } from 'hono';
import { dentistSearchQuerySchema, type DentistSearchResponse } from '@casecapture/shared';
import type { AppDeps } from '../app.js';
import { requireAuth, getAuth } from '../lib/authMiddleware.js';
import { createRateLimiter, rateLimitMiddleware } from '../lib/rateLimit.js';
import { searchDentists } from '../services/dentistDirectory.js';
import { parseQuery } from './adminHelpers.js';

/**
 * Colleague search for the "Specialist" field of a treatment stage (see services/dentistDirectory.ts). The caller must be signed in; the answer
 * is only `{ id, name, specialty, governorate }` of colleagues who can be found, and every answer, errors included, is `private, no-store`.
 */
export function createDentistRoutes(deps: AppDeps): Hono {
  const app = new Hono();
  const { db, config, now } = deps;
  const searchLimiter = createRateLimiter({ windowMs: 60_000, max: 30 });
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

  return app;
}
