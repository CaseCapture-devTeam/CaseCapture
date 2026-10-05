import { Hono } from 'hono';
import { SHARE_ID_RE, type CreateShareResponse, type ListSharesResponse } from '@casecapture/shared';
import type { AppDeps } from '../app.js';
import { sendError } from '../lib/errors.js';
import { requireAuth, getAuth } from '../lib/authMiddleware.js';
import { createRateLimiter, rateLimitMiddleware } from '../lib/rateLimit.js';
import { createShare, listShares, revokeShare } from '../services/share.js';

/**
 * The dentist's own share links (see services/share.ts). The body of a POST is the ENCRYPTED page, raw (`application/octet-stream`): the
 * server never parses it and never learns anything about the case. Every answer, errors included, is `private, no-store`.
 * The public side (anyone with the link fetches the bytes) is `GET /v1/public/share/:id` in routes/public.ts.
 */
export function createShareRoutes(deps: AppDeps): Hono {
  const app = new Hono();
  const { db, config, now, storage } = deps;
  const createLimiter = createRateLimiter({ windowMs: 10 * 60_000, max: 10 });
  const listLimiter = createRateLimiter({ windowMs: 60_000, max: 60 });
  const revokeLimiter = createRateLimiter({ windowMs: 10 * 60_000, max: 30 });
  const byUser = (name: string) => (c: Parameters<typeof getAuth>[0]) => `${name}:${getAuth(c).userId}`;

  const noStore = (c: Parameters<typeof getAuth>[0], next: () => Promise<void>) => {
    c.header('Cache-Control', 'private, no-store');
    return next();
  };
  for (const path of ['/share', '/share/*']) {
    app.use(path, noStore);
    app.use(path, requireAuth(config));
  }

  app.post('/share', rateLimitMiddleware(createLimiter, now, byUser('share-create')), async (c) => {
    if ((c.req.header('content-type') ?? '').split(';')[0]!.trim().toLowerCase() !== 'application/octet-stream') {
      return sendError(c, 415, 'unsupported_media_type', 'The shared page must be sent as application/octet-stream.');
    }
    const bytes = new Uint8Array(await c.req.arrayBuffer());
    const share = await createShare({ db, storage }, getAuth(c).userId, bytes, now());
    const body: CreateShareResponse = { share };
    return c.json(body, 201);
  });

  app.get('/share', rateLimitMiddleware(listLimiter, now, byUser('share-list')), async (c) => {
    const body: ListSharesResponse = await listShares({ db, storage }, getAuth(c).userId, now());
    return c.json(body);
  });

  app.delete('/share/:id', rateLimitMiddleware(revokeLimiter, now, byUser('share-revoke')), async (c) => {
    const id = c.req.param('id');
    if (!SHARE_ID_RE.test(id) || !(await revokeShare({ db, storage }, getAuth(c).userId, id, now()))) {
      return sendError(c, 404, 'not_found', 'Share link not found.');
    }
    return c.json({ ok: true });
  });

  return app;
}
