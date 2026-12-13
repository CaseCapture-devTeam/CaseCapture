import { Hono } from 'hono';
import type { AppDeps } from '../ports.js';
import { requireAuth, getAuth } from '../lib/authMiddleware.js';
import { createRateLimiter, rateLimitMiddleware } from '../lib/rateLimit.js';
import { TEAM_DEVICE_HEADER, caseSignalSchema, type CaseSignalResponse } from '@casecapture/shared';
import { ApiError } from '../lib/errors.js';
import { connectLine, issueLiveTicket, relayCaseSignal, senderDevice } from '../services/live.js';

/**
 * The live line's two addresses (see services/live.ts). Mounted BEFORE the Me routes: those put a login check on everything below them, and the second
 * address cannot carry one (a browser WebSocket sends no Authorization header; the one-use ticket is its proof). The first checks the login itself.
 * Neither touches the database. The third, POST /me/case-signal (the removal signal), only forwards a case code and one word to the account's object.
 */
export function createLiveRoutes(deps: AppDeps): Hono {
  const app = new Hono();
  const ticketLimiter = createRateLimiter({ windowMs: 60_000, max: 20 });

  app.post('/me/live-ticket', requireAuth(deps.config), rateLimitMiddleware(ticketLimiter, deps.now, (c) => `live-ticket:${getAuth(c).userId}`), async (c) => {
    c.header('Cache-Control', 'private, no-store');
    return c.json(await issueLiveTicket(deps.cache!, getAuth(c).userId, deps.now()));
  });

  // The removal signal: 60 a minute per account, no database call beyond the login (a signed token), nothing stored.
  const signalLimiter = createRateLimiter({ windowMs: 60_000, max: 60 });
  app.post('/me/case-signal', requireAuth(deps.config), rateLimitMiddleware(signalLimiter, deps.now, (c) => `case-signal:${getAuth(c).userId}`), async (c) => {
    c.header('Cache-Control', 'private, no-store');
    let raw: unknown;
    try {
      raw = await c.req.json();
    } catch {
      throw new ApiError(422, 'invalid_json', 'The request body must be valid JSON.');
    }
    const parsed = caseSignalSchema.safeParse(raw);
    if (!parsed.success) {
      // The answer never repeats what was sent.
      throw new ApiError(422, 'validation_failed', 'Some fields are invalid.', parsed.error.issues.map((i) => ({ path: i.path.join('.'), code: i.code === 'unrecognized_keys' ? 'unrecognized_keys' : i.code })));
    }
    const delivered = await relayCaseSignal(deps.line, getAuth(c).userId, parsed.data, senderDevice(c.req.header(TEAM_DEVICE_HEADER)));
    const answer: CaseSignalResponse = { ok: true, delivered };
    return c.json(answer);
  });

  app.get('/me/live', (c) => connectLine({ cache: deps.cache!, line: deps.line }, c.req.raw));

  return app;
}
