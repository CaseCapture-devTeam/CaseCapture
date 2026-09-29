import type { Context } from 'hono';
import type { ZodType } from 'zod';
import { ApiError } from './errors.js';

/** Parse and validate a JSON request body, or throw a 422 ApiError with per-field codes. */
export async function parseJsonBody<T>(c: Context, schema: ZodType<T>): Promise<T> {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    throw new ApiError(422, 'invalid_json', 'The request body must be valid JSON.');
  }
  const result = schema.safeParse(raw);
  if (!result.success) {
    const fields = result.error.issues.map((issue) => ({ path: issue.path.join('.'), code: issue.message }));
    throw new ApiError(422, 'validation_failed', 'Some fields are invalid.', fields);
  }
  return result.data;
}
