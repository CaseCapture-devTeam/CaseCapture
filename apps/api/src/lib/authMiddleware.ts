import type { Context, MiddlewareHandler } from 'hono';
import { every } from 'hono/combine';
import { eq } from 'drizzle-orm';
import type { Config } from '../config.js';
import type { Db } from '../db/client.js';
import { users } from '../db/schema.js';
import { verifyAccessToken } from './tokens.js';
import { sendError } from './errors.js';

export interface AuthVariables {
  userId: string;
  role: 'user' | 'admin';
}

/** Requires a valid `Authorization: Bearer <accessToken>` header; sets `userId`/`role` in context. */
export function requireAuth(config: Config): MiddlewareHandler {
  return async (c, next) => {
    const header = c.req.header('authorization') ?? c.req.header('Authorization');
    const token = header?.startsWith('Bearer ') ? header.slice('Bearer '.length) : undefined;
    if (!token) {
      return sendError(c, 401, 'unauthorized', 'Missing bearer token.');
    }
    try {
      const claims = await verifyAccessToken(config, token);
      c.set('userId', claims.sub);
      c.set('role', claims.role);
    } catch {
      return sendError(c, 401, 'unauthorized', 'Invalid or expired access token.');
    }
    await next();
  };
}

export function getAuth(c: Context): AuthVariables {
  return { userId: c.get('userId'), role: c.get('role') };
}

/**
 * Requires a valid access token AND an admin account. The role is re-checked in the database (not just in the token),
 * so a demoted or suspended admin loses access immediately. Non-admins get 403.
 */
export function requireAdmin(config: Config, db: Db): MiddlewareHandler {
  const adminCheck: MiddlewareHandler = async (c, next) => {
    const { userId } = getAuth(c);
    const [user] = await db.select({ role: users.role, status: users.status }).from(users).where(eq(users.id, userId)).limit(1);
    if (!user || user.role !== 'admin' || user.status !== 'active') {
      return sendError(c, 403, 'forbidden', 'Administrator access is required.');
    }
    await next();
  };
  return every(requireAuth(config), adminCheck);
}
