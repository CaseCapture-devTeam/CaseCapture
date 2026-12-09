import { z } from 'zod';

/**
 * EMAIL CAMPAIGNS: the settings, the send protocol and the numbers the console shows. The message itself (subject, body, one button)
 * and how it is turned into an email live in `emailTemplate.ts`; the campaign row is the same `campaigns` row as every other kind.
 *
 * Email is built, tested and SWITCHED OFF until the owner has a domain and a mail key: `emailEnabled` starts false.
 * Only dentists who confirmed their email AND ticked "Send me tips and offers" can receive one.
 *
 * Why Autopilot could use it later without a new table: an Autopilot rule already has a hidden `campaigns` row and delivers through
 * `campaign_deliveries`. An email rule would be the same row with kind 'email' content, and "send" would run from the sync of the
 * dentist (one email per cooldown window, `window_start`), reusing the claim-then-send step and the unsubscribe / eligibility rules.
 * Nothing in the data model has to change; only the rule editor and a delivery step that sends instead of showing a banner.
 */

/** A failed email is tried again by "Retry failed" until it has been tried this many times. */
export const EMAIL_MAX_ATTEMPTS = 3;
/** One request never works longer than this on sending (the console keeps calling until nothing is left). */
export const EMAIL_BATCH_TIME_BUDGET_MS = 20_000;
/** How many emails one request may send at most, whatever the setting says (a Worker request has a small call allowance). */
export const EMAIL_BATCH_SIZE_MAX = 30;
/** After an unsubscribe / a purchase is counted as "after this campaign": this many days after the email was sent. */
export const EMAIL_STATS_WINDOW_DAYS = 7;
/** The ceiling counts the last 24 hours (a rolling day, so it does not depend on a time zone). */
export const EMAIL_CEILING_WINDOW_MS = 24 * 60 * 60 * 1000;

/** Resend's free plan allows 100 emails a day and the account emails (verification, receipts) share it: 90 leaves room for them. */
export const DEFAULT_EMAIL_DAILY_CEILING = 90;
export const DEFAULT_EMAIL_BATCH_SIZE = 20;
export const EMAIL_POSTAL_MAX = 300;

export const emailSettingsSchema = z.strictObject({
  /** The global switch. Off: drafts can be written and previewed, nothing can be activated or sent. */
  emailEnabled: z.boolean('flag_invalid'),
  emailBatchSize: z.number('batch_invalid').int('batch_invalid').min(1, 'batch_invalid').max(EMAIL_BATCH_SIZE_MAX, 'batch_invalid'),
  emailDailyCeiling: z.number('ceiling_invalid').int('ceiling_invalid').min(1, 'ceiling_invalid').max(5000, 'ceiling_invalid'),
  /** Who is sending and where from (a postal address or business name): shown at the bottom of every marketing email. */
  emailPostalLine: z.string('postal_invalid').trim().max(EMAIL_POSTAL_MAX, 'postal_invalid'),
  /** Where replies go (and the "unsubscribe by email" address). Empty = none. */
  emailReplyTo: z
    .string('reply_invalid')
    .trim()
    .max(200, 'reply_invalid')
    .refine((v) => v === '' || /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(v), 'reply_invalid'),
});
export type EmailSettings = z.infer<typeof emailSettingsSchema>;
export const DEFAULT_EMAIL_SETTINGS: EmailSettings = {
  emailEnabled: false,
  emailBatchSize: DEFAULT_EMAIL_BATCH_SIZE,
  emailDailyCeiling: DEFAULT_EMAIL_DAILY_CEILING,
  emailPostalLine: '',
  emailReplyTo: '',
};
export const EMAIL_SETTINGS_KEYS = Object.keys(emailSettingsSchema.shape) as (keyof EmailSettings)[];

/** What the console needs to know before it shows the email screens. */
export interface EmailStatusResponse {
  settings: EmailSettings;
  /** True when a mail service key is set up on the server (otherwise emails are only written to the server log). */
  mailReady: boolean;
  /** Emails started in the last 24 hours (counts toward the daily ceiling). */
  sentLast24h: number;
  /** True for the owner: only the owner may change these settings. */
  canEdit: boolean;
}

/** POST /v1/admin/email/audience: who would get an email sent to this group (null = every dentist). */
export const emailAudienceSchema = z.strictObject({ segmentId: z.uuid('segment_invalid').nullable() });

export interface EmailAudienceResponse {
  /** Dentists in the chosen group (or everyone) who can receive marketing email right now. */
  eligible: number;
  /** Dentists in the chosen group (or everyone) in total. */
  total: number;
}

/** What a campaign of kind 'email' adds to its numbers. */
export interface EmailStats {
  sent: number;
  failed: number;
  /** Failed emails that "Retry failed" can still try (a dentist who unsubscribed meanwhile, or one tried the maximum number of times, is not counted). */
  retryable: number;
  /** Claimed but not recorded yet (a request is working on it, or one that died). Never sent again automatically. */
  pending: number;
  /** Eligible dentists nobody has tried to email yet for this campaign (what "Send" would go to now). */
  remaining: number;
  /** Eligible right now, whether or not already emailed. */
  eligible: number;
  /** Turned marketing email off within 7 days after this campaign's email reached them. */
  unsubscribedAfter: number;
  /** Paid (an approved payment) within 7 days after this campaign's email reached them. */
  paidWithin7d: number;
  sentLast24h: number;
  dailyCeiling: number;
}

export interface EmailStatsResponse {
  stats: EmailStats;
}

/** POST /v1/admin/campaigns/:id/send-batch */
export const sendBatchSchema = z.strictObject({ retryFailed: z.boolean('flag_invalid').optional() });
export type SendBatchInput = z.infer<typeof sendBatchSchema>;

export interface SendBatchResponse {
  sent: number;
  failed: number;
  /** Eligible dentists still waiting for their first email (0 = done). */
  remaining: number;
  /** Failed emails that can still be retried. */
  retryable: number;
  /** Why the loop should stop even though `remaining` may be above 0: the daily ceiling is used up, or the mail service refused every email in the batch. `time_budget` only says the request stopped early; calling again is fine. */
  stoppedBy: 'daily_ceiling' | 'all_failed' | 'time_budget' | null;
  sentLast24h: number;
}

export interface EmailTestResponse {
  /** True when a real mail service took the message; false when it was only written to the server log. */
  delivered: boolean;
  to: string;
}

