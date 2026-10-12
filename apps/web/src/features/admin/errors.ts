import type { TFunction } from 'i18next';
import { isApiError } from '@/features/auth/api';

/** Server error codes that have their own plain-language sentence under `console.errors.*`. */
export const KNOWN_ERRORS = [
  'forbidden',
  'mfa_setup_required',
  'owner_required',
  'not_found',
  'validation_failed',
  'invalid_cursor',
  'mfa_already_enabled',
  'last_owner',
  'request_not_pending',
  'cannot_modify_self',
  'already_staff',
  'not_staff',
  'code_taken',
  'subscription_not_cancellable',
  'plan_missing',
  'pack_missing',
  'not_suspended',
  'already_suspended',
  'no_active_subscription',
  'file_too_large',
  'offline',
  'invalid_mfa_code',
  'invalid_mfa_token',
  'mfa_not_started',
  'rate_limited',
  'phone_taken',
  'email_taken',
  'email_unchanged',
  'invalid_token',
  'multipart_required',
  'invalid_form',
  'receipt_too_large',
  'invalid_content',
  'no_draft',
  'no_changes',
  'already_current',
  'insufficient_balance',
  'credits_disabled',
  'has_pending_requests',
  'segment_in_use',
  'builtin_read_only',
  'segment_limit',
  'segment_changed',
  'campaign_not_editable',
  'email_disabled',
  'campaign_not_active',
  'not_email',
  'mail_failed',
  'invalid_status',
  'whatsapp_blocked',
  'not_in_list',
] as const;

const KNOWN = new Set<string>(KNOWN_ERRORS);

export function errorCodeOf(e: unknown): string {
  return isApiError(e) ? e.code : 'unknown';
}

/** i18n key for an error: unknown codes get a calm generic sentence instead of a raw code. */
export const errorKeyFor = (code: string): string => `console.errors.${KNOWN.has(code) ? code : 'unknown'}`;

export function errorText(t: TFunction, e: unknown): string {
  return t(errorKeyFor(errorCodeOf(e)));
}

/** Codes a form field can be refused with (from the shared schemas); each has a sentence under `console.fieldErrors.*`. */
export const FIELD_ERROR_CODES = [
  'reason_invalid',
  'code_invalid',
  'days_invalid',
  'text_invalid',
  'limit_invalid',
  'cases_invalid',
  'billing_invalid',
  'confirm_invalid',
  'name_invalid',
  'description_invalid',
  'price_invalid',
  'badge_invalid',
  'email_invalid',
  'role_invalid',
  'permission_invalid',
  'permission_owner_only',
  'ipa_invalid',
  'link_invalid',
  'holder_invalid',
  'qr_invalid',
  'phone_invalid',
  'note_invalid',
  'format_invalid',
  'formats_invalid',
  'count_rule_invalid',
  'grace_invalid',
  'pulse_invalid',
  'patient_pages_max_invalid',
  'patient_page_free_invalid',
  'team_case_free_invalid',
  'help_invalid',
  'legal_invalid',
  'message_invalid',
  'file_required',
  'file_type_invalid',
  'password_too_short',
  'password_too_long',
  'token_invalid',
  'tier_invalid',
  'tiers_invalid',
  'amounts_invalid',
  'level_invalid',
  'streak_invalid',
  'weekly_goal_invalid',
  'referral_invalid',
  'min_topup_invalid',
  'window_invalid',
  'threshold_invalid',
  'amount_invalid',
  'code_removed',
  'hours_invalid',
  'workdays_invalid',
  'minutes_invalid',
  'tz_invalid',
  'client_id_invalid',
  'quick_invalid',
  'status_invalid',
  'lang_invalid',
  'title_invalid',
  'body_invalid',
  'label_invalid',
  'url_invalid',
  'display_invalid',
  'dismissible_invalid',
  'cta_invalid',
  'kind_invalid',
  'content_invalid',
  'gift_invalid',
  'cap_invalid',
  'gift_required',
  'cap_required',
  'gift_not_allowed',
  'end_before_start',
  'end_in_past',
  'date_invalid',
  'segment_invalid',
  'rule_empty',
  'rule_invalid',
  'rule_too_long',
  'too_many_values',
  'cooldown_invalid',
  'cap_not_allowed',
  'template_invalid',
  'template_unknown_variable',
  'segment_whatsapp_only',
  'frequency_invalid',
  'popups_invalid',
  'recent_invalid',
  'batch_invalid',
  'ceiling_invalid',
  'postal_invalid',
  'reply_invalid',
  'too_deep',
  'group_invalid',
  'condition_invalid',
  'field_invalid',
  'op_invalid',
  'value_invalid',
] as const;
const FIELD_KNOWN = new Set<string>(FIELD_ERROR_CODES);

export const fieldErrorKeyFor = (code: string): string => `console.fieldErrors.${FIELD_KNOWN.has(code) ? code : 'invalid'}`;
export const fieldErrorText = (t: TFunction, code: string): string => t(fieldErrorKeyFor(code));

/** The per-field problems of a refused save, as {path: code} (empty for any other kind of error). */
export function fieldErrorsOf(e: unknown): Record<string, string> {
  return isApiError(e) && e.code === 'validation_failed' ? { ...e.fields } : {};
}

/** The message shown when a save fails: a field problem gets "check the highlighted fields", anything else its own sentence. */
export function saveErrorText(t: TFunction, e: unknown): string {
  return Object.keys(fieldErrorsOf(e)).length > 0 ? t('console.errors.fixFields') : errorText(t, e);
}
