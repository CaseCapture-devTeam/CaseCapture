import type { Context, MiddlewareHandler } from 'hono';
import { AsyncLocalStorage } from 'node:async_hooks';
import { sendError } from './errors.js';

export interface RateLimiter {
  /** Record a hit for `key` at `now` (ms epoch); returns false once the window's limit is exceeded. */
  consume(key: string, now: number): Promise<boolean>;
}

export interface RateLimitOptions {
  windowMs: number;
  max: number;
}

export interface RateLimitNamespace {
  idFromName(name: string): unknown;
  get(id: unknown): { fetch(input: string | Request, init?: RequestInit): Promise<Response> };
}

const rateLimitNamespaceStore = new AsyncLocalStorage<RateLimitNamespace>();

export function currentRateLimitNamespace(): RateLimitNamespace | undefined {
  return rateLimitNamespaceStore.getStore();
}

export function runWithRateLimitNamespace<T>(namespace: RateLimitNamespace, fn: () => Promise<T> | T): Promise<T> {
  return Promise.resolve(rateLimitNamespaceStore.run(namespace, () => fn()));
}

/** A simple in-memory sliding-window rate limiter, keyed by an arbitrary string. */
class InMemoryRateLimiter implements RateLimiter {
  private readonly hits = new Map<string, number[]>();

  constructor(private readonly windowMs: number, private readonly max: number) {}

  async consume(key: string, now: number): Promise<boolean> {
    const cutoff = now - this.windowMs;
    const recent = (this.hits.get(key) ?? []).filter((t) => t > cutoff);

    if (this.hits.size > 10_000) {
      for (const [k, timestamps] of this.hits) {
        if (timestamps.every((t) => t <= cutoff)) this.hits.delete(k);
      }
    }

    if (recent.length >= this.max) {
      this.hits.set(key, recent);
      return false;
    }
    recent.push(now);
    this.hits.set(key, recent);
    return true;
  }
}

/** A managed limiter backed by one Durable Object per key, so limits are shared across isolates. */
class DurableObjectRateLimiter implements RateLimiter {
  constructor(private readonly namespace: RateLimitNamespace, private readonly windowMs: number, private readonly max: number) {}

  async consume(key: string, now: number): Promise<boolean> {
    const id = this.namespace.idFromName(`${this.windowMs}:${this.max}:${key}`);
    const stub = this.namespace.get(id);
    const response = await stub.fetch('https://rate-limit/consume', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ windowMs: this.windowMs, max: this.max, now }),
    });
    const answer = (await response.json().catch(() => null)) as { allowed?: unknown } | null;
    return answer?.allowed === true;
  }
}

export function createRateLimiter(options: RateLimitOptions & { namespace?: RateLimitNamespace }): RateLimiter {
  const namespace = options.namespace ?? currentRateLimitNamespace();
  if (namespace) return new DurableObjectRateLimiter(namespace, options.windowMs, options.max);
  return new InMemoryRateLimiter(options.windowMs, options.max);
}

export function clientIp(c: Context): string {
  return c.req.header('cf-connecting-ip') || c.req.header('x-forwarded-for')?.split(',')[0]?.trim() || c.req.header('x-real-ip') || 'unknown';
}

/** Hono middleware that 429s with {error:{code:'rate_limited'}} once `limiter` rejects the request's key. */
export function rateLimitMiddleware(limiter: RateLimiter, now: () => number, keyFn: (c: Context) => Promise<string> | string): MiddlewareHandler {
  return async (c, next) => {
    const key = await keyFn(c);
    if (!(await limiter.consume(key, now()))) {
      return sendError(c, 429, 'rate_limited', 'Too many requests. Please try again later.');
    }
    await next();
  };
}
