import type { Context, MiddlewareHandler } from 'hono';
import type { Config } from '../config.js';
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
