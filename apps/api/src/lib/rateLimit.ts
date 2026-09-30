import type { Context, MiddlewareHandler } from 'hono';
import { sendError } from './errors.js';

export interface RateLimiter {
  /** Record a hit for `key` at `now` (ms epoch); returns false once the window's limit is exceeded. */
  consume(key: string, now: number): boolean;
}

export interface RateLimitOptions {
  windowMs: number;
  max: number;
}

/** A simple in-memory sliding-window rate limiter, keyed by an arbitrary string. */
export function createRateLimiter({ windowMs, max }: RateLimitOptions): RateLimiter {
  const hits = new Map<string, number[]>();

  return {
    consume(key, now) {
      const cutoff = now - windowMs;
      const recent = (hits.get(key) ?? []).filter((t) => t > cutoff);

      // Opportunistic cleanup so long-running processes don't leak memory for keys gone idle.
      if (hits.size > 10_000) {
        for (const [k, timestamps] of hits) {
          if (timestamps.every((t) => t <= cutoff)) hits.delete(k);
        }
      }

      if (recent.length >= max) {
        hits.set(key, recent);
        return false;
      }
      recent.push(now);
      hits.set(key, recent);
      return true;
    },
  };
}

export function clientIp(c: Context): string {
  return c.req.header('cf-connecting-ip') || c.req.header('x-forwarded-for')?.split(',')[0]?.trim() || c.req.header('x-real-ip') || 'unknown';
}

/** Hono middleware that 429s with {error:{code:'rate_limited'}} once `limiter` rejects the request's key. */
export function rateLimitMiddleware(limiter: RateLimiter, now: () => number, keyFn: (c: Context) => Promise<string> | string): MiddlewareHandler {
  return async (c, next) => {
    const key = await keyFn(c);
    if (!limiter.consume(key, now())) {
      return sendError(c, 429, 'rate_limited', 'Too many requests. Please try again later.');
    }
    await next();
  };
}
