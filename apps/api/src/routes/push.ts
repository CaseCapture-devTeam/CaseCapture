import { Hono, type Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { sql } from 'drizzle-orm';
import type { ZodType } from 'zod';
import {
  PUSH_ERROR,
  PUSH_MAX_DEVICES,
  deletePushBodySchema,
  putPushBodySchema,
  type PushKeyResponse,
} from '@casecapture/shared';
import type { AppDeps } from '../ports.js';
import { getAuth, requireAuth } from '../lib/authMiddleware.js';
import { ApiError, sendError } from '../lib/errors.js';
import { createRateLimiter, rateLimitMiddleware } from '../lib/rateLimit.js';
import { PUSH_FAILED_KEEP_MS } from '../services/pushNotify.js';
import { b64urlDecode, ensureVapid, isPushEndpointAllowed } from '../services/webPush.js';

/**
 * Phone notifications (Web Push) for team cases: the routes of packages/shared/src/push.ts.
 *
 *   GET    /v1/push/key   the server's public signing key (made on first use) - what the browser needs to subscribe. Never the private half.
 *   PUT    /v1/me/push    this device's subscription. One row per endpoint; an endpoint that belonged to ANOTHER account moves to this one (a shared phone must
 *                         not keep notifying the previous dentist). At most PUSH_MAX_DEVICES per dentist: the one seen longest ago goes.
 *   DELETE /v1/me/push    forget this device (sign-out, switch off). Idempotent.
 *
 * Every answer is `private, no-store`. A subscription's address is a capability (anyone who has it and the keys can notify that phone), so nothing here
 * echoes one back, logs one, or puts one in an error. Each route is one database call in the steady state (the first `GET /push/key` ever makes the key: three).
 */

/** Parse a JSON body; the 422 never repeats what the client sent (an unknown key's own message would quote it). */
export async function parsePushJson<T>(c: Context, schema: ZodType<T>): Promise<T> {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    throw new ApiError(422, 'invalid_json', 'The request body must be valid JSON.');
  }
  const result = schema.safeParse(raw);
  if (!result.success) {
    const fields = result.error.issues.map((issue) => ({ path: issue.path.join('.'), code: issue.code === 'unrecognized_keys' ? 'unrecognized_keys' : issue.message }));
    throw new ApiError(422, 'validation_failed', 'Some fields are invalid.', fields);
  }
  return result.data;
}

/** The device's public key must be a point on the curve, or nothing could ever be encrypted to it. */
export async function keysUsable(p256dh: string): Promise<boolean> {
  try {
    const point = b64urlDecode(p256dh);
    if (point.length !== 65 || point[0] !== 4) return false;
    await crypto.subtle.importKey('raw', point.slice().buffer, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
    return true;
  } catch {
    return false;
  }
}

export function createPushRoutes(deps: AppDeps): Hono {
  const app = new Hono();
  const { db, config, now } = deps;
  const keyLimiter = createRateLimiter({ windowMs: 60_000, max: 30 });
  const writeLimiter = createRateLimiter({ windowMs: 60_000, max: 20 });
  const byUser = (name: string) => (c: Context) => `${name}:${getAuth(c).userId}`;

  // The general error handler logs the whole error and a database error quotes its values (a subscription's address and keys).
  app.onError((err, c) => {
    if (err instanceof ApiError) return sendError(c, err.status, err.code, err.message, err.fields);
    if (err instanceof HTTPException && err.status === 413) return sendError(c, 413, 'payload_too_large', 'The request body is too large.');
    console.error('[push] a request failed:', err instanceof Error ? err.name : 'unknown error');
    return sendError(c, 500, 'internal_error', 'Something went wrong.');
  });

  for (const path of ['/push/key', '/me/push']) {
    app.use(path, async (c, next) => {
      c.header('Cache-Control', 'private, no-store');
      await next();
    });
    app.use(path, requireAuth(config, db));
  }

  app.get('/push/key', rateLimitMiddleware(keyLimiter, now, byUser('push-key')), async (c) => {
    const vapid = await ensureVapid(db, now());
    const body: PushKeyResponse = { key: vapid.publicKey };
    return c.json(body);
  });

  app.put('/me/push', rateLimitMiddleware(writeLimiter, now, byUser('push-write')), async (c) => {
    const me = getAuth(c).userId;
    const body = await parsePushJson(c, putPushBodySchema);
    if (!isPushEndpointAllowed(body.endpoint, deps.allowPrivatePushEndpoints)) {
      throw new ApiError(422, 'validation_failed', 'Some fields are invalid.', [{ path: 'endpoint', code: PUSH_ERROR.endpointInvalid }]);
    }
    if (!(await keysUsable(body.keys.p256dh))) {
      throw new ApiError(422, 'validation_failed', 'Some fields are invalid.', [{ path: 'keys.p256dh', code: PUSH_ERROR.endpointInvalid }]);
    }
    const at = now();
    // ONE guarded batch: the upsert by endpoint (a row of another account moves to me and starts fresh), the cap (the device seen longest ago goes, this one never),
    // and the rows that have been failing for two weeks.
    await db.batch([
      db.run(sql`insert into push_subscriptions (id, user_id, endpoint, p256dh, auth, lang, created_at, seen_at, failed_at)
        select ${crypto.randomUUID()}, ${me}, ${body.endpoint}, ${body.keys.p256dh}, ${body.keys.auth}, ${body.lang}, ${at}, ${at}, null
        where exists (select 1 from users u where u.id = ${me} and u.status = 'active')
        on conflict (endpoint) do update set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, lang = excluded.lang,
          seen_at = excluded.seen_at, failed_at = null`),
      db.run(sql`delete from push_subscriptions where user_id = ${me} and id in (
        select ps.id from push_subscriptions ps where ps.user_id = ${me} order by (ps.endpoint = ${body.endpoint}) desc, ps.seen_at desc, ps.id limit -1 offset ${PUSH_MAX_DEVICES})`),
      db.run(sql`delete from push_subscriptions where user_id = ${me} and failed_at is not null and failed_at < ${at - PUSH_FAILED_KEEP_MS}`),
    ]);
    return c.json({ ok: true as const });
  });

  app.delete('/me/push', rateLimitMiddleware(writeLimiter, now, byUser('push-write')), async (c) => {
    const me = getAuth(c).userId;
    const body = await parsePushJson(c, deletePushBodySchema);
    await db.run(sql`delete from push_subscriptions where user_id = ${me} and endpoint = ${body.endpoint}`);
    return c.json({ ok: true as const });
  });

  return app;
}
