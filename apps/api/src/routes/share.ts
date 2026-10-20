import { Hono } from 'hono';
import {
  SHARE_CASE_HEADER,
  SHARE_HIDE_PATIENT_HEADER,
  SHARE_FOLLOW_ERROR,
  SHARE_ID_RE,
  SHARE_KEY_BOX_HEADER,
  SHARE_REPLACE_HEADER,
  SHARE_SCOPE_HEADER,
  type CreateShareResponse,
  type ListSharesResponse,
  type ShareFollowResponse,
  type ShareFollowsResponse,
  type ShareForCaseResponse,
  type UpdateShareResponse,
} from '@casecapture/shared';
import type { AppDeps } from '../app.js';
import { sendError } from '../lib/errors.js';
import { requireAuth, getAuth } from '../lib/authMiddleware.js';
import { createRateLimiter, rateLimitMiddleware } from '../lib/rateLimit.js';
import { createShare, followShare, listFollows, listShares, listSharesForCase, revokeShare, setShareKeyBox, unfollowShare, updateShare } from '../services/share.js';

/**
 * The dentist's own share links (see services/share.ts). The body of a POST is the ENCRYPTED page, raw (`application/octet-stream`): the
 * server never parses it and never learns anything about the case. Every answer, errors included, is `private, no-store`.
 * Optional headers of a create: `X-Share-Case` (the case's sync id, a UUID), `X-Share-Key-Box` (the link key locked for the account; opaque to us), `X-Share-Scope`
 * (`highlights` | `full`), `X-Share-Hide-Patient` (`1` | `0`) and `X-Share-Replace: 1` (stop the dentist's other alive links of this case in the same step). `GET /share/case/:ref`
 * answers the alive links of one case with their locked keys, so a second device shows the same link instead of making another.
 * `PUT /share/:id` replaces the encrypted page of the dentist's own alive link (same id, same key). `POST|DELETE /share/:id/follow` and `GET /share/follows` are the follower's side.
 * The public side (anyone with the link fetches the bytes) is `GET /v1/public/share/:id` in routes/public.ts.
 */
export function createShareRoutes(deps: AppDeps): Hono {
  const app = new Hono();
  const { db, config, now, storage } = deps;
  const createLimiter = createRateLimiter({ windowMs: 10 * 60_000, max: 10 });
  const listLimiter = createRateLimiter({ windowMs: 60_000, max: 60 });
  const caseLimiter = createRateLimiter({ windowMs: 60_000, max: 120 });
  const revokeLimiter = createRateLimiter({ windowMs: 10 * 60_000, max: 30 });
  const updateLimiter = createRateLimiter({ windowMs: 10 * 60_000, max: 30 });
  const followLimiter = createRateLimiter({ windowMs: 10 * 60_000, max: 60 });
  const followsLimiter = createRateLimiter({ windowMs: 60_000, max: 60 });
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
    const hide = c.req.header(SHARE_HIDE_PATIENT_HEADER);
    const share = await createShare({ db, storage }, getAuth(c).userId, bytes, now(), {
      caseRef: c.req.header(SHARE_CASE_HEADER) ?? null,
      keyBox: c.req.header(SHARE_KEY_BOX_HEADER) ?? null,
      scope: c.req.header(SHARE_SCOPE_HEADER) ?? null,
      hidePatient: hide === '1' ? true : hide === '0' ? false : null,
      replace: c.req.header(SHARE_REPLACE_HEADER) === '1',
    });
    const body: CreateShareResponse = { share };
    return c.json(body, 201);
  });

  app.get('/share', rateLimitMiddleware(listLimiter, now, byUser('share-list')), async (c) => {
    const body: ListSharesResponse = await listShares({ db, storage }, getAuth(c).userId, now());
    return c.json(body);
  });

  // Registered before any `/share/:id` route could swallow it. An empty list = this case has no alive link (or the reference is not a UUID).
  app.get('/share/case/:ref', rateLimitMiddleware(caseLimiter, now, byUser('share-case')), async (c) => {
    const body: ShareForCaseResponse = { shares: await listSharesForCase({ db, storage }, getAuth(c).userId, c.req.param('ref'), now()) };
    return c.json(body);
  });

  // "Update the shared copy": the same link and key, a new encrypted page (owner only; a dead or foreign link is a 404).
  app.put('/share/:id', rateLimitMiddleware(updateLimiter, now, byUser('share-update')), async (c) => {
    const id = c.req.param('id');
    if (!SHARE_ID_RE.test(id)) return sendError(c, 404, 'not_found', 'Share link not found.');
    if ((c.req.header('content-type') ?? '').split(';')[0]!.trim().toLowerCase() !== 'application/octet-stream') {
      return sendError(c, 415, 'unsupported_media_type', 'The shared page must be sent as application/octet-stream.');
    }
    const bytes = new Uint8Array(await c.req.arrayBuffer());
    const body: UpdateShareResponse = { share: await updateShare({ db, storage }, getAuth(c).userId, id, bytes, now()) };
    return c.json(body);
  });

  // "Lock the key of an older link": the device that holds a link's key sends it locked for the account (headers, empty body). Fills an empty box only.
  app.put('/share/:id/box', rateLimitMiddleware(updateLimiter, now, byUser('share-box')), async (c) => {
    const id = c.req.param('id');
    if (!SHARE_ID_RE.test(id)) return sendError(c, 404, 'not_found', 'Share link not found.');
    const share = await setShareKeyBox({ db, storage }, getAuth(c).userId, id, c.req.header(SHARE_CASE_HEADER), c.req.header(SHARE_KEY_BOX_HEADER), now());
    if (!share) return sendError(c, 404, 'not_found', 'Share link not found.');
    const body: UpdateShareResponse = { share };
    return c.json(body);
  });

  // The signed-in dentist's follows (registered before the `:id` routes).
  app.get('/share/follows', rateLimitMiddleware(followsLimiter, now, byUser('share-follows')), async (c) => {
    const body: ShareFollowsResponse = { follows: await listFollows({ db, storage }, getAuth(c).userId, now()) };
    return c.json(body);
  });

  // "Follow this case": any signed-in dentist but the owner. Idempotent; stores who follows which link and nothing else.
  app.post('/share/:id/follow', rateLimitMiddleware(followLimiter, now, byUser('share-follow')), async (c) => {
    const id = c.req.param('id');
    if (!SHARE_ID_RE.test(id)) return sendError(c, 404, SHARE_FOLLOW_ERROR.gone, 'This case is no longer shared.');
    const followers = await followShare({ db, storage }, getAuth(c).userId, id, now());
    const body: ShareFollowResponse = { ok: true, followers };
    return c.json(body);
  });

  app.delete('/share/:id/follow', rateLimitMiddleware(followLimiter, now, byUser('share-follow')), async (c) => {
    const id = c.req.param('id');
    if (SHARE_ID_RE.test(id)) await unfollowShare({ db, storage }, getAuth(c).userId, id);
    const body: ShareFollowResponse = { ok: true };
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
