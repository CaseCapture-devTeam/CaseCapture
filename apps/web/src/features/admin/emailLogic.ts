import {
  emailCampaignCreateSchema,
  emailSettingsSchema,
  isEmailContent,
  renderMarketingEmail,
  type CampaignDto,
  type EmailCampaignCreateInput,
  type EmailContent,
  type EmailSettings,
  type SendBatchResponse,
} from '@casecapture/shared';

/** Pure helpers of the email campaign screens (no React): the form's model, validation, the preview, and the send loop. */

/* ------------------------------ the form ------------------------------ */

export interface EmailForm {
  name: string;
  /** null = every dentist who can receive marketing email */
  segmentId: string | null;
  subjectEn: string;
  subjectAr: string;
  bodyEn: string;
  bodyAr: string;
  buttonOn: boolean;
  labelEn: string;
  labelAr: string;
  url: string;
}

export const emptyEmailForm = (): EmailForm => ({ name: '', segmentId: null, subjectEn: '', subjectAr: '', bodyEn: '', bodyAr: '', buttonOn: false, labelEn: '', labelAr: '', url: '' });

export function emailFormFromCampaign(c: CampaignDto): EmailForm {
  const content = isEmailContent(c.content) ? c.content : null;
  return {
    name: c.name,
    segmentId: c.segment?.id ?? null,
    subjectEn: content?.subjectEn ?? '',
    subjectAr: content?.subjectAr ?? '',
    bodyEn: content?.bodyEn ?? '',
    bodyAr: content?.bodyAr ?? '',
    buttonOn: !!content?.button,
    labelEn: content?.button?.labelEn ?? '',
    labelAr: content?.button?.labelAr ?? '',
    url: content?.button?.url ?? '',
  };
}

/** The form as the server's content shape (text trimmed; a button only when it is switched on). */
export function emailContentOfForm(f: EmailForm): EmailContent {
  return {
    subjectEn: f.subjectEn.trim(),
    subjectAr: f.subjectAr.trim(),
    bodyEn: f.bodyEn.trim(),
    bodyAr: f.bodyAr.trim(),
    ...(f.buttonOn ? { button: { labelEn: f.labelEn.trim(), labelAr: f.labelAr.trim(), url: f.url.trim() } } : {}),
  };
}

export type EmailFormResult = { ok: true; body: EmailCampaignCreateInput } | { ok: false; errors: Record<string, string> };

/** The form as a request body, or the problems per field (the server's own paths and codes, so one set of sentences serves both). */
export function buildEmailBody(f: EmailForm): EmailFormResult {
  const parsed = emailCampaignCreateSchema.safeParse({ kind: 'email', name: f.name, segmentId: f.segmentId, content: emailContentOfForm(f) });
  if (parsed.success) return { ok: true, body: parsed.data };
  const errors: Record<string, string> = {};
  for (const issue of parsed.error.issues) errors[issue.path.join('.') || 'form'] ??= issue.message;
  return { ok: false, errors };
}

/* ------------------------------ the preview ------------------------------ */

/** The unsubscribe address shown in the preview (the real one is made per dentist when the email is sent). */
export const PREVIEW_UNSUBSCRIBE_URL = 'https://example.com/unsubscribe';

/**
 * The email exactly as the server builds it (the same shared function), from what is typed so far. Empty text shows a placeholder, and
 * a button with no usable address is left out of the preview, so the preview never breaks while the owner is still typing.
 */
export function previewEmail(f: EmailForm, identityLine: string, placeholders: { subject: string; body: string }): { subject: string; html: string } {
  const content = emailContentOfForm(f);
  const button = content.button && content.button.url.startsWith('https://') ? { labelEn: content.button.labelEn || 'Button', labelAr: content.button.labelAr || 'زر', url: content.button.url } : undefined;
  const mail = renderMarketingEmail(
    {
      subjectEn: content.subjectEn || placeholders.subject,
      subjectAr: content.subjectAr || placeholders.subject,
      bodyEn: content.bodyEn || placeholders.body,
      bodyAr: content.bodyAr || placeholders.body,
      ...(button ? { button } : {}),
    },
    { unsubscribeUrl: PREVIEW_UNSUBSCRIBE_URL, identityLine },
  );
  return { subject: mail.subject, html: mail.html };
}

/* ------------------------------ settings ------------------------------ */

export interface EmailSettingsForm {
  emailEnabled: boolean;
  emailBatchSize: string;
  emailDailyCeiling: string;
  emailPostalLine: string;
  emailReplyTo: string;
}

export const settingsFormOf = (s: EmailSettings): EmailSettingsForm => ({
  emailEnabled: s.emailEnabled,
  emailBatchSize: String(s.emailBatchSize),
  emailDailyCeiling: String(s.emailDailyCeiling),
  emailPostalLine: s.emailPostalLine,
  emailReplyTo: s.emailReplyTo,
});

export const settingsFormChanged = (form: EmailSettingsForm, s: EmailSettings): boolean => JSON.stringify(form) !== JSON.stringify(settingsFormOf(s));

export type SettingsResult = { ok: true; body: EmailSettings } | { ok: false; errors: Record<string, string> };

export function buildEmailSettings(form: EmailSettingsForm): SettingsResult {
  const number = (v: string) => (/^\d{1,6}$/.test(v.trim()) ? Number(v.trim()) : Number.NaN);
  const parsed = emailSettingsSchema.safeParse({
    emailEnabled: form.emailEnabled,
    emailBatchSize: number(form.emailBatchSize),
    emailDailyCeiling: number(form.emailDailyCeiling),
    emailPostalLine: form.emailPostalLine,
    emailReplyTo: form.emailReplyTo,
  });
  if (parsed.success) return { ok: true, body: parsed.data };
  const errors: Record<string, string> = {};
  for (const issue of parsed.error.issues) errors[String(issue.path[0] ?? 'form')] ??= issue.message;
  return { ok: false, errors };
}


/* ------------------------------ the send loop ------------------------------ */

export type LoopStop = 'done' | 'paused' | 'daily_ceiling' | 'all_failed' | 'stalled';

export interface LoopResult {
  reason: LoopStop;
  /** Totals over the whole loop. */
  sent: number;
  failed: number;
  /** What was still waiting after the last answer. */
  remaining: number;
  last: SendBatchResponse | null;
}

/** After this many answers in a row that moved nothing, the loop gives up instead of asking forever. */
export const MAX_IDLE_ROUNDS = 3;

/**
 * Keep asking the server for the next batch until nothing is waiting. It stops (and says why) when: everything is sent, the person pressed
 * Pause (checked before every request, so the current one always finishes), the daily limit is used up, the mail service refused a whole
 * group, or several answers in a row moved nothing. An error from the server is thrown to the caller; nothing already sent is lost
 * because the server records every email before moving on.
 */
export async function runSendLoop(opts: {
  send: () => Promise<SendBatchResponse>;
  shouldStop: () => boolean;
  onProgress?: (totals: { sent: number; failed: number }, last: SendBatchResponse) => void;
}): Promise<LoopResult> {
  let sent = 0;
  let failed = 0;
  let idle = 0;
  let last: SendBatchResponse | null = null;
  for (;;) {
    if (opts.shouldStop()) return { reason: 'paused', sent, failed, remaining: last?.remaining ?? 0, last };
    last = await opts.send();
    sent += last.sent;
    failed += last.failed;
    opts.onProgress?.({ sent, failed }, last);
    if (last.remaining === 0) return { reason: 'done', sent, failed, remaining: 0, last };
    if (last.stoppedBy === 'daily_ceiling' || last.stoppedBy === 'all_failed') return { reason: last.stoppedBy, sent, failed, remaining: last.remaining, last };
    idle = last.sent + last.failed === 0 ? idle + 1 : 0;
    if (idle >= MAX_IDLE_ROUNDS) return { reason: 'stalled', sent, failed, remaining: last.remaining, last };
  }
}

/** 0..100 for the progress bar: what is done out of what is done plus what is waiting. */
export function progressPercent(done: number, waiting: number): number {
  const total = done + waiting;
  return total <= 0 ? 100 : Math.min(100, Math.round((done / total) * 100));
}
