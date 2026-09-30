import { Hono } from 'hono';
import { z } from 'zod';
import { SUPPORT_LANGS, supportQuickSchema, supportSendSchema } from '@casecapture/shared';
import type { AppDeps } from '../app.js';
import { getAuth, requireAuth } from '../lib/authMiddleware.js';
import { sendError } from '../lib/errors.js';
import { createRateLimiter, rateLimitMiddleware } from '../lib/rateLimit.js';
import { parseJsonBody } from '../lib/validate.js';
import { findUserById } from '../services/users.js';
import { pollSupport, quickReply, sendUserMessage, supportSummary } from '../services/support.js';
import { parseQuery } from './adminHelpers.js';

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
  const { db, now, config } = deps;
  const auth = requireAuth(config);
  const pollLimiter = createRateLimiter({ windowMs: 60_000, max: 120 });
  const sendLimiter = createRateLimiter({ windowMs: 60_000, max: 20 });
  const quickLimiter = createRateLimiter({ windowMs: 60_000, max: 30 });
  const summaryLimiter = createRateLimiter({ windowMs: 60_000, max: 60 });

  // A conversation is private: no browser or proxy may keep a copy.
  const noStore = async (c: Parameters<typeof sendError>[0], next: () => Promise<void>) => {
    await next();
    c.header('Cache-Control', 'no-store');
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
    return c.json(await pollSupport(deps, user, { after: q.after, markRead: q.markRead === '1', lang: q.lang }));
  });

  app.get('/support/summary', auth, rateLimitMiddleware(summaryLimiter, now, (c) => `support-summary:${getAuth(c).userId}`), async (c) => c.json(await supportSummary(db, getAuth(c).userId)));

  app.post('/support/messages', auth, rateLimitMiddleware(sendLimiter, now, (c) => `support-send:${getAuth(c).userId}`), async (c) => {
    const user = await me(getAuth(c).userId);
    if (!user) return sendError(c, 404, 'not_found', 'User not found.');
    const input = await parseJsonBody(c, supportSendSchema);
    return c.json(await sendUserMessage(deps, user, input));
  });

  app.post('/support/quick', auth, rateLimitMiddleware(quickLimiter, now, (c) => `support-quick:${getAuth(c).userId}`), async (c) => {
    const user = await me(getAuth(c).userId);
    if (!user) return sendError(c, 404, 'not_found', 'User not found.');
    const input = await parseJsonBody(c, supportQuickSchema);
    return c.json(await quickReply(deps, user, input));
  });

  return app;
}
