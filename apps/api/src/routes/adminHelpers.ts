import type { Context } from 'hono';
import type { ZodType } from 'zod';
import { ApiError } from '../lib/errors.js';
import { UUID_RE } from '../lib/cursor.js';

/** Validate query-string parameters. Empty values (`?q=`) count as "not set". Only field names and codes are reported. */
export function parseQuery<T>(c: Context, schema: ZodType<T>): T {
  const raw: Record<string, string> = {};
  for (const [key, value] of Object.entries(c.req.query())) {
    if (value !== '') raw[key] = value;
  }
  const result = schema.safeParse(raw);
  if (!result.success) {
    throw new ApiError(
      422,
      'validation_failed',
      'Some query parameters are invalid.',
      result.error.issues.map((i) => ({ path: i.path.join('.'), code: i.code })),
    );
  }
  return result.data;
}

/** A path parameter that must be a UUID; anything else is "not found" (so ids cannot be probed). */
export function uuidParam(c: Context, name: string, what = 'Item'): string {
  const value = c.req.param(name) ?? '';
  if (!UUID_RE.test(value)) throw new ApiError(404, 'not_found', `${what} not found.`);
  return value;
}
