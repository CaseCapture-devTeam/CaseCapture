import type { TFunction } from 'i18next';
import { isApiError } from './api';

/** Server/validation codes that have their own translated sentence under `auth.errors.*`. */
const KNOWN = new Set([
  'invalid_credentials',
  'account_suspended',
  'email_taken',
  'phone_taken',
  'rate_limited',
  'offline',
  'invalid_token',
  'password_too_short',
  'password_too_long',
  'password_only_digits',
  'password_required',
  'phone_invalid',
  'email_invalid',
  'name_invalid',
  'identifier_invalid',
  'token_required',
  'passwords_mismatch',
  'licence_invalid',
  'validation_failed',
  'registration_closed',
]);

/** The server ended this sign-in: refresh_*, invalid_refresh, unauthorized. */
const isSessionEnded = (code: string) => code.startsWith('refresh_') || code === 'invalid_refresh' || code === 'unauthorized';

/** i18n key for an error code. Unknown codes get a calm generic sentence instead of a raw code. */
export function errorKey(code: string): string {
  if (isSessionEnded(code)) return 'auth.errors.session_ended';
  return KNOWN.has(code) ? `auth.errors.${code}` : 'auth.errors.unknown';
}

export const errorText = (t: TFunction, code: string) => t(errorKey(code));

/** Message for any thrown value (ApiError or something unexpected). */
export function messageFor(t: TFunction, err: unknown): string {
  return errorText(t, isApiError(err) ? err.code : 'unknown');
}

/**
 * Collapse validation issues from the shared schemas into {field: code}. The shared rules use the error code
 * itself as the message ('phone_invalid', 'password_too_short', …), so the same codes work client- and server-side.
 */
export function zodFieldErrors(issues: readonly { path: readonly PropertyKey[]; message: string }[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of issues) {
    const field = String(issue.path[0] ?? '');
    if (field && !(field in out)) out[field] = issue.message;
  }
  return out;
}

/** Map an API error onto form fields: 409 taken → that field, 422 → per field; anything else has no field. */
export function fieldErrorsFor(err: unknown): Record<string, string> {
  if (!isApiError(err)) return {};
  if (err.code === 'email_taken') return { email: 'email_taken' };
  if (err.code === 'phone_taken') return { phone: 'phone_taken' };
  return err.code === 'validation_failed' ? { ...err.fields } : {};
}
