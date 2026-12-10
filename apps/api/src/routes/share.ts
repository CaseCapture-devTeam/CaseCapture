import { Hono } from 'hono';
import {
  SHARE_CASE_HEADER,
  SHARE_HIDE_PATIENT_HEADER,
  SHARE_FOLLOW_ERROR,
  SHARE_ID_RE,
  SHARE_KEY_BOX_HEADER,
  SHARE_REPLACE_HEADER,
  SHARE_SCOPE_HEADER,
  buyShareExtraBodySchema,
  chatPreviewBodySchema,
  shareOptionsBodySchema,
  type BuyShareExtraResponse,
  type CreateShareResponse,
  type ListSharesResponse,
  type ShareFollowResponse,
  type ShareFollowsResponse,
  type ShareForCaseResponse,
  type ShareAsksResponse,
  type SharePdfResponse,
  type UpdateShareResponse,
} from '@casecapture/shared';
import type { AppDeps } from '../ports.js';
import { sendError } from '../lib/errors.js';
import { requireAuth, getAuth } from '../lib/authMiddleware.js';
import { createRateLimiter, rateLimitMiddleware } from '../lib/rateLimit.js';
import { parseJsonBody } from '../lib/validate.js';
import { deleteShareAsk, deleteSharePdf, listShareAsks, putSharePdf, registerShareExtra, setShareOptions, shareInsights } from '../services/shareRevenue.js';
import { deleteChatPreview, putChatPreview } from '../services/chatPreview.js';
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
  const optionsLimiter = createRateLimiter({ windowMs: 10 * 60_000, max: 60 });
  const pdfLimiter = createRateLimiter({ windowMs: 10 * 60_000, max: 20 });
  const extraLimiter = createRateLimiter({ windowMs: 10 * 60_000, max: 30 });
  const insightsLimiter = createRateLimiter({ windowMs: 60_000, max: 60 });
  const byUser = (name: string) => (c: Parameters<typeof getAuth>[0]) => `${name}:${getAuth(c).userId}`;

  const noStore = (c: Parameters<typeof getAuth>[0], next: () => Promise<void>) => {
    c.header('Cache-Control', 'private, no-store');
    return next();
  };
  for (const path of ['/share', '/share/*']) {
    app.use(path, noStore);
    app.use(path, requireAuth(config, db));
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

  // "One more link": register the extra the device just paid for (the charge itself is `POST /v1/charges`, kind `share_extra`). Registered before the `:id` routes.
  app.post('/share/extras', rateLimitMiddleware(extraLimiter, now, byUser('share-extra')), async (c) => {
    const { userId } = getAuth(c);
    const body = await parseJsonBody(c, buyShareExtraBodySchema);
    const extra = await registerShareExtra({ db, storage }, userId, body, now());
    const list = await listShares({ db, storage }, userId, now());
    const res: BuyShareExtraResponse = { extra, active: list.active, max: list.max };
    return c.json(res, 201);
  });

  // The questions viewers asked about the dentist's shared cases (locked in the viewer's browser: the dentist's device opens them).
  app.get('/share/asks', rateLimitMiddleware(insightsLimiter, now, byUser('share-asks')), async (c) => {
    const body: ShareAsksResponse = { asks: await listShareAsks({ db, storage }, getAuth(c).userId, now()) };
    return c.json(body);
  });
  app.delete('/share/asks/:id', rateLimitMiddleware(insightsLimiter, now, byUser('share-asks')), async (c) => {
    await deleteShareAsk({ db, storage }, getAuth(c).userId, c.req.param('id'));
    return c.json({ ok: true });
  });

  // Pro: the numbers of one link.
  app.get('/share/:id/insights', rateLimitMiddleware(insightsLimiter, now, byUser('share-insights')), async (c) => {
    const id = c.req.param('id');
    if (!SHARE_ID_RE.test(id)) return sendError(c, 404, 'not_found', 'Share link not found.');
    return c.json(await shareInsights({ db, storage }, getAuth(c).userId, id, now()));
  });

  // Pro: readable name, no expiry, password.
  app.put('/share/:id/options', rateLimitMiddleware(optionsLimiter, now, byUser('share-options')), async (c) => {
    const id = c.req.param('id');
    if (!SHARE_ID_RE.test(id)) return sendError(c, 404, 'not_found', 'Share link not found.');
    const body = await parseJsonBody(c, shareOptionsBodySchema);
    const res: UpdateShareResponse = { share: await setShareOptions({ db, storage }, getAuth(c).userId, id, body, now()) };
    return c.json(res);
  });

  // The viewer's PDF: a second encrypted file (Pro: included; another dentist: the device charged one credit first).
  app.put('/share/:id/pdf', rateLimitMiddleware(pdfLimiter, now, byUser('share-pdf')), async (c) => {
    const id = c.req.param('id');
    if (!SHARE_ID_RE.test(id)) return sendError(c, 404, 'not_found', 'Share link not found.');
    if ((c.req.header('content-type') ?? '').split(';')[0]!.trim().toLowerCase() !== 'application/octet-stream') {
      return sendError(c, 415, 'unsupported_media_type', 'The PDF must be sent as application/octet-stream.');
    }
    const bytes = new Uint8Array(await c.req.arrayBuffer());
    const res: SharePdfResponse = { share: await putSharePdf({ db, storage }, getAuth(c).userId, id, bytes, now()) };
    return c.json(res);
  });
  app.delete('/share/:id/pdf', rateLimitMiddleware(pdfLimiter, now, byUser('share-pdf')), async (c) => {
    const id = c.req.param('id');
    if (!SHARE_ID_RE.test(id) || !(await deleteSharePdf({ db, storage }, getAuth(c).userId, id, now()))) return sendError(c, 404, 'not_found', 'Share link not found.');
    return c.json({ ok: true });
  });

  // The chat link preview of one link (CLAUDE.md rule 7, the eighth stated exception): the readable words and the card picture a chat app may show when the link is pasted into a chat. The device builds them.
  const previewLimiter = createRateLimiter({ windowMs: 10 * 60_000, max: 60 });
  app.put('/share/:id/preview', rateLimitMiddleware(previewLimiter, now, byUser('share-preview')), async (c) => {
    const id = c.req.param('id');
    if (!SHARE_ID_RE.test(id)) return sendError(c, 404, 'share_gone', 'Share link not found.');
    const body = await parseJsonBody(c, chatPreviewBodySchema);
    return c.json({ ok: true, ...(await putChatPreview({ db, storage }, 'share', getAuth(c).userId, id, body, now())) });
  });
  app.delete('/share/:id/preview', rateLimitMiddleware(previewLimiter, now, byUser('share-preview')), async (c) => {
    const id = c.req.param('id');
    if (!SHARE_ID_RE.test(id) || !(await deleteChatPreview({ db, storage }, 'share', getAuth(c).userId, id, now()))) return sendError(c, 404, 'share_gone', 'Share link not found.');
    return c.json({ ok: true });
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
