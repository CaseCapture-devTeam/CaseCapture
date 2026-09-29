import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { secureHeaders } from 'hono/secure-headers';
import { bodyLimit } from 'hono/body-limit';
import type { Config } from './config.js';
import type { Db } from './db/client.js';
import type { Mailer } from './services/mailer.js';
import { ApiError, sendError } from './lib/errors.js';
import { createAuthRoutes } from './routes/auth.js';
import { createMeRoutes } from './routes/me.js';

export interface AppDeps {
  db: Db;
  mailer: Mailer;
  config: Config;
  /** Injected clock (ms epoch), so tests can control time. Defaults to Date.now. */
  now: () => number;
}

export function createApp(deps: AppDeps): Hono {
  const app = new Hono();

  app.use('*', secureHeaders());
  app.use(
    '*',
    cors({
      origin: deps.config.WEB_ORIGIN,
      credentials: true,
      allowHeaders: ['Content-Type', 'Authorization'],
      allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    }),
  );
  app.use('*', bodyLimit({ maxSize: 100 * 1024 }));

  app.use('*', async (c, next) => {
    const start = deps.now();
    await next();
    const ms = deps.now() - start;
    console.log(`${c.req.method} ${c.req.path} ${c.res.status} ${ms}ms`);
  });

  app.onError((err, c) => {
    if (err instanceof ApiError) {
      return sendError(c, err.status, err.code, err.message, err.fields);
    }
    console.error(err);
    return sendError(c, 500, 'internal_error', 'Something went wrong.');
  });

  app.get('/health', (c) => c.json({ ok: true }));

  app.route('/v1/auth', createAuthRoutes(deps));
  app.route('/v1', createMeRoutes(deps));

  return app;
}
