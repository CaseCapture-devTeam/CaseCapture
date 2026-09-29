import { Hono } from 'hono';
import type { AppDeps } from '../app.js';
import { requireAuth, getAuth } from '../lib/authMiddleware.js';
import { issueLicence } from '../lib/licence.js';
import { sendError } from '../lib/errors.js';
import { findUserById, toUserDto } from '../services/users.js';

export function createMeRoutes(deps: AppDeps): Hono {
  const app = new Hono();
  app.use('*', requireAuth(deps.config));

  app.get('/me', async (c) => {
    const { userId } = getAuth(c);
    const user = await findUserById(deps.db, userId);
    if (!user) return sendError(c, 404, 'not_found', 'User not found.');
    return c.json({ user: toUserDto(user) });
  });

  app.get('/licence', async (c) => {
    const { userId } = getAuth(c);
    const user = await findUserById(deps.db, userId);
    if (!user) return sendError(c, 404, 'not_found', 'User not found.');
    const licence = await issueLicence(deps.config, deps.db, { id: user.id, name: user.name }, deps.now());
    return c.json({ licence });
  });

  return app;
}
