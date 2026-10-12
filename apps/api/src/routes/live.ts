import { Hono } from 'hono';
import type { AppDeps } from '../app.js';
import { requireAuth, getAuth } from '../lib/authMiddleware.js';
import { createRateLimiter, rateLimitMiddleware } from '../lib/rateLimit.js';
import { connectLine, issueLiveTicket } from '../services/live.js';

/**
 * The live line's two addresses (see services/live.ts). Mounted BEFORE the Me routes: those put a login check on everything below them, and the second
 * address cannot carry one (a browser WebSocket sends no Authorization header; the one-use ticket is its proof). The first checks the login itself.
 * Neither touches the database.
 */
export function createLiveRoutes(deps: AppDeps): Hono {
  const app = new Hono();
  const ticketLimiter = createRateLimiter({ windowMs: 60_000, max: 20 });

  app.post('/me/live-ticket', requireAuth(deps.config), rateLimitMiddleware(ticketLimiter, deps.now, (c) => `live-ticket:${getAuth(c).userId}`), async (c) => {
    c.header('Cache-Control', 'private, no-store');
    return c.json(await issueLiveTicket(deps.cache!, getAuth(c).userId, deps.now()));
  });

  app.get('/me/live', (c) => connectLine({ cache: deps.cache!, line: deps.line }, c.req.raw));

  return app;
}
