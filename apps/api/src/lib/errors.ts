import type { Context } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';

export class ApiError extends Error {
  readonly status: ContentfulStatusCode;
  readonly code: string;
  readonly fields?: { path: string; code: string }[];

  constructor(status: ContentfulStatusCode, code: string, message?: string, fields?: { path: string; code: string }[]) {
    super(message ?? code);
    this.status = status;
    this.code = code;
    this.fields = fields;
  }
}

export function errorBody(code: string, message: string, fields?: { path: string; code: string }[]) {
  return { error: { code, message, ...(fields ? { fields } : {}) } };
}

/** Send a standard {error:{code,message}} JSON response. */
export function sendError(c: Context, status: ContentfulStatusCode, code: string, message: string, fields?: { path: string; code: string }[]) {
  return c.json(errorBody(code, message, fields), status);
}
