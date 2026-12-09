import { Hono } from 'hono';
import { z } from 'zod';
import { SUPPORT_LANGS, SUPPORT_IMAGE_MAX_BYTES, supportContextSchema, supportImageFieldsSchema, supportQuickSchema, supportSendSchema } from '@casecapture/shared';
import type { AppDeps } from '../ports.js';
import { getAuth, requireAuth } from '../lib/authMiddleware.js';
import { ApiError, sendError } from '../lib/errors.js';
import { createRateLimiter, rateLimitMiddleware } from '../lib/rateLimit.js';
import { parseJsonBody } from '../lib/validate.js';
import { findUserById } from '../services/users.js';
import { checkSupportImage } from '../services/files.js';
import { getOwnAttachment, pollSupport, purgeExpiredAttachments, quickReply, sendUserMessage, supportSummary, type StoredAttachment } from '../services/support.js';
import { parseQuery, uuidParam } from './adminHelpers.js';

/** A picture is private and never cached; the type was checked when it was saved. */
export function imageResponse(file: StoredAttachment): Response {
  return new Response(file.bytes, {
    status: 200,
    headers: {
      'Content-Type': file.mime,
      'Content-Length': String(file.bytes.byteLength),
      'Cache-Control': 'private, no-store',
      'Content-Disposition': 'inline',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

type FieldIssue = { path: string; code: string };

const pollQuerySchema = z.object({
  after: z.coerce.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional(),
  markRead: z.enum(['0', '1']).optional(),
  lang: z.enum(SUPPORT_LANGS).optional(),
});

/**
 * The dentist's side of the support chat (one conversation per dentist). Polling, not websockets: the open chat asks
 * every few seconds (see SUPPORT_POLL_* in the shared package); a later upgrade can push instead (Durable Objects).
 * Account-level text only: patient data never belongs here.
 */
export function createSupportRoutes(deps: AppDeps): Hono {
  const app = new Hono();
  const { db, now, config, storage } = deps;
  const auth = requireAuth(config, db);
  const pollLimiter = createRateLimiter({ windowMs: 60_000, max: 120 });
  const sendLimiter = createRateLimiter({ windowMs: 60_000, max: 20 });
  const quickLimiter = createRateLimiter({ windowMs: 60_000, max: 30 });
  const summaryLimiter = createRateLimiter({ windowMs: 60_000, max: 60 });

  // A conversation is private: no browser or proxy may keep a copy.
  const noStore = async (c: Parameters<typeof sendError>[0], next: () => Promise<void>) => {
    await next();
    // Pictures set their own (also private) header; everything else gets the plain one.
    if (!c.res.headers.has('Cache-Control')) c.header('Cache-Control', 'no-store');
  };
  app.use('/support', noStore);
  app.use('/support/*', noStore);

  const me = async (userId: string) => {
    const user = await findUserById(db, userId);
    return user ? { id: user.id, name: user.name, email: user.email } : null;
  };

  app.get('/support', auth, rateLimitMiddleware(pollLimiter, now, (c) => `support-poll:${getAuth(c).userId}`), async (c) => {
    const user = await me(getAuth(c).userId);
    if (!user) return sendError(c, 404, 'not_found', 'User not found.');
    const q = parseQuery(c, pollQuerySchema);
    await purgeExpiredAttachments(deps).catch(() => undefined);
    return c.json(await pollSupport(deps, user, { after: q.after, markRead: q.markRead === '1', lang: q.lang }));
  });

  app.get('/support/summary', auth, rateLimitMiddleware(summaryLimiter, now, (c) => `support-summary:${getAuth(c).userId}`), async (c) => c.json(await supportSummary(db, getAuth(c).userId)));

  app.post('/support/messages', auth, rateLimitMiddleware(sendLimiter, now, (c) => `support-send:${getAuth(c).userId}`), async (c) => {
    const user = await me(getAuth(c).userId);
    if (!user) return sendError(c, 404, 'not_found', 'User not found.');
    // A message with a picture arrives as multipart/form-data (fields body, clientId, lang, meta + the image file); plain text stays JSON.
    if ((c.req.header('content-type') ?? '').toLowerCase().startsWith('multipart/form-data')) {
      let form: Record<string, string | File>;
      try {
        form = (await c.req.parseBody()) as Record<string, string | File>;
      } catch {
        throw new ApiError(422, 'invalid_form', 'The form could not be read.');
      }
      const raw: Record<string, string> = {};
      for (const [key, value] of Object.entries(form)) if (key !== 'image' && typeof value === 'string') raw[key] = value;
      const parsed = supportImageFieldsSchema.safeParse(raw);
      const problems: FieldIssue[] = parsed.success
        ? []
        : parsed.error.issues.map((i) => (i.code === 'unrecognized_keys' ? { path: i.keys.join(','), code: 'unrecognized_key' } : { path: i.path.join('.'), code: i.message }));
      let context;
      if (parsed.success && parsed.data.meta !== undefined) {
        try {
          const result = supportContextSchema.safeParse(JSON.parse(parsed.data.meta));
          if (result.success) context = result.data;
          else problems.push({ path: 'meta', code: 'context_invalid' });
        } catch {
          problems.push({ path: 'meta', code: 'context_invalid' });
        }
      }
      const image = form.image;
      if (!(image instanceof File)) problems.push({ path: 'image', code: 'image_required' });
      if (problems.length > 0 || !parsed.success || !(image instanceof File)) throw new ApiError(422, 'validation_failed', 'Some fields are invalid.', problems);
      if (image.size > SUPPORT_IMAGE_MAX_BYTES) throw new ApiError(413, 'image_too_large', 'The picture must be 1.5 MB or smaller.');
      const bytes = new Uint8Array(await image.arrayBuffer());
      const checked = checkSupportImage(bytes);
      if (!checked.ok) {
        if (checked.reason === 'too_large') throw new ApiError(413, 'image_too_large', 'The picture must be 1.5 MB or smaller.');
        throw new ApiError(422, 'invalid_image', 'Send a JPEG or PNG picture.', [{ path: 'image', code: 'invalid_image' }]);
      }
      const { body, clientId, lang } = parsed.data;
      return c.json(await sendUserMessage({ ...deps, storage }, user, { body: body ?? '', clientId, lang, context }, { bytes, mime: checked.mime, width: checked.width, height: checked.height }));
    }
    const input = await parseJsonBody(c, supportSendSchema);
    return c.json(await sendUserMessage(deps, user, input));
  });

  app.get('/support/attachments/:id', auth, rateLimitMiddleware(pollLimiter, now, (c) => `support-attachment:${getAuth(c).userId}`), async (c) => {
    const id = uuidParam(c, 'id', 'Picture');
    // Same answer for "not yours" and "does not exist".
    const file = await getOwnAttachment({ db, storage }, getAuth(c).userId, id);
    if (!file) return sendError(c, 404, 'not_found', 'Picture not found.');
    return imageResponse(file);
  });

  app.post('/support/quick', auth, rateLimitMiddleware(quickLimiter, now, (c) => `support-quick:${getAuth(c).userId}`), async (c) => {
    const user = await me(getAuth(c).userId);
    if (!user) return sendError(c, 404, 'not_found', 'User not found.');
    const input = await parseJsonBody(c, supportQuickSchema);
    return c.json(await quickReply(deps, user, input));
  });

  return app;
}
