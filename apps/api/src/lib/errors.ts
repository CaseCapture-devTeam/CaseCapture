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

  constructor(status: ContentfulStatusCode, code: string, message?: string, fields?: ErrorField[]) {
    super(message ?? code);
    this.status = status;
    this.code = code;
    this.fields = fields;
  }
}

export function errorBody(code: string, message: string, fields?: ErrorField[]) {
  return { error: { code, message, ...(fields ? { fields } : {}) } };
}

/** Send a standard {error:{code,message}} JSON response. */
export function sendError(c: Context, status: ContentfulStatusCode, code: string, message: string, fields?: ErrorField[]) {
  return c.json(errorBody(code, message, fields), status);
}
