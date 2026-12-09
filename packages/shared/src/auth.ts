import { z } from 'zod';
import { normalizePhone, isEmail } from './phone.js';
import { SHARE_ID_RE, SHARE_VISITOR_RE } from './share.js';

const ONLY_DIGITS_RE = /^\d+$/;

const nameSchema = z
  .string()
  .trim()
  .min(2, 'name_invalid')
  .max(80, 'name_invalid');

const phoneSchema = z.string().transform((value, ctx) => {
  const normalized = normalizePhone(value);
  if (!normalized) {
    ctx.addIssue({ code: 'custom', message: 'phone_invalid' });
    return z.NEVER;
  }
  return normalized;
});

/** An e-mail address, trimmed and lower-cased; refuses anything that is not shaped like one. */
export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.string().refine((value) => isEmail(value), { message: 'email_invalid' }));

const passwordSchema = z
  .string()
  .min(8, 'password_too_short')
  .max(128, 'password_too_long')
  .refine((value) => !ONLY_DIGITS_RE.test(value), { message: 'password_only_digits' });

export const registerSchema = z.object({
  name: nameSchema,
  phone: phoneSchema,
  email: emailSchema,
  password: passwordSchema,
  /** Invite code of a colleague (from a shared link). Optional; an unknown code is ignored, never an error. */
  ref: z.string().trim().max(32).optional(),
  /** Where the dentist first met us: 'share' = opened a shared case link, 'file' = received an exported file, 'invite_step' = a colleague named them specialist for a treatment stage and sent the WhatsApp invite, 'team' = a colleague invited them to a shared team case, 'portfolio' = they came from a dentist's public portfolio page. Anything else is refused. */
  src: z.enum(['share', 'file', 'invite_step', 'team', 'portfolio']).optional(),
  /** The anonymous visit id the browser carried from a shared-case page (see SHARE_VISITOR_RE). Lets the owner see how many visitors became sign-ups; it names nobody. */
  visitor: z.string().regex(SHARE_VISITOR_RE).optional(),
  /** The public id of the shared link whose sign-up button was tapped (never its key; see SHARE_ID_RE). With `visitor` it tells us which dentist's share brought this account, so that dentist is thanked with a count. It names nobody to anyone but the server. */
  shareFrom: z.string().regex(SHARE_ID_RE).optional(),
});
export type RegisterInput = z.infer<typeof registerSchema>;

export const loginSchema = z.object({
  identifier: z.string().trim().min(1, 'identifier_invalid'),
  password: z.string().min(1, 'password_required'),
  /** "Remember me on this device". Omitted by older apps, which means yes (the old behaviour). */
  remember: z.boolean().optional(),
});
export type LoginInput = z.infer<typeof loginSchema>;

/**
 * `POST /v1/me/password-check`: "is this my current password?" for a signed-in dentist (the app asks before it makes the account lock of team cases,
 * which is locked with that password). Only length is checked here: whether it is right is the server's answer (204 or 401 `invalid_credentials`).
 */
export const passwordCheckSchema = z.strictObject({
  password: z.string().min(1, 'password_required').max(200, 'password_too_long'),
});
export type PasswordCheckInput = z.infer<typeof passwordCheckSchema>;

export const forgotSchema = z.object({
  email: emailSchema,
});
export type ForgotInput = z.infer<typeof forgotSchema>;

export const resetSchema = z.object({
  token: z.string().min(1, 'token_required'),
  password: passwordSchema,
});
export type ResetInput = z.infer<typeof resetSchema>;

export const verifyEmailSchema = z.object({
  token: z.string().min(1, 'token_required'),
});
export type VerifyEmailInput = z.infer<typeof verifyEmailSchema>;

/**
 * "Change my e-mail" (Settings): the new address and the dentist's current password. The password is only checked, never stored or echoed.
 * The mail with the confirmation link goes to the NEW address; the account changes only when that link is opened.
 */
export const emailChangeSchema = z.strictObject({
  newEmail: emailSchema,
  password: z.string().min(1, 'password_required').max(200, 'password_too_long'),
});
export type EmailChangeInput = z.infer<typeof emailChangeSchema>;

/** The link in the confirmation mail: its token. */
export const confirmEmailSchema = z.strictObject({
  token: z.string().min(1, 'token_required').max(200, 'token_invalid'),
});
export type ConfirmEmailInput = z.infer<typeof confirmEmailSchema>;

/** The answer of the confirmation: the account now uses this address (the device refreshes its session). */
export interface ConfirmEmailResponse {
  ok: true;
  email: string;
}
