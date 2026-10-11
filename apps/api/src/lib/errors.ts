import type { Context } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';

/** One problem in a request. `message` is only set where a human sentence is useful (the content editor). */
export interface ErrorField {
  path: string;
  code: string;
  message?: string;
}

export class ApiError extends Error {
  readonly status: ContentfulStatusCode;
  readonly code: string;
  readonly fields?: ErrorField[];
  /** Extra top-level fields of the JSON answer next to `error` (a 409 that tells the caller WHAT already exists). Never put anything private here. */
  readonly extra?: Record<string, unknown>;

  constructor(status: ContentfulStatusCode, code: string, message?: string, fields?: ErrorField[], extra?: Record<string, unknown>) {
    super(message ?? code);
    this.status = status;
    this.code = code;
    this.fields = fields;
    this.extra = extra;
  }
}

export function errorBody(code: string, message: string, fields?: ErrorField[], extra?: Record<string, unknown>) {
  return { error: { code, message, ...(fields ? { fields } : {}) }, ...(extra ?? {}) };
}

/** Send a standard {error:{code,message}} JSON response. */
export function sendError(c: Context, status: ContentfulStatusCode, code: string, message: string, fields?: ErrorField[], extra?: Record<string, unknown>) {
  return c.json(errorBody(code, message, fields, extra), status);
}
