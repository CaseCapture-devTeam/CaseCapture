import { z } from 'zod';
import { isSafeHttpsUrl } from './urls.js';

/**
 * MARKETING EMAIL: what the owner writes and how it becomes an email.
 *
 * The owner never writes HTML. A message is a subject and a body in English and Arabic, and at most one button (a label per language and
 * ONE https address). The body is plain text: a blank line starts a new paragraph, a single line break stays a line break. Everything is
 * escaped, so nothing the owner (or anyone who could edit a draft) types can become markup. The same function builds the email on the
 * server and the preview in the console, so what the owner sees is what is sent.
 *
 * The app does not store a language per dentist, so every email carries both languages: English first, then Arabic (right to left),
 * like the account emails.
 */

export const EMAIL_SUBJECT_MAX = 120;
export const EMAIL_BODY_MAX = 5000;
export const EMAIL_BUTTON_LABEL_MAX = 40;

const subject = z.string('subject_invalid').trim().min(1, 'subject_invalid').max(EMAIL_SUBJECT_MAX, 'subject_invalid');
const body = z.string('body_invalid').trim().min(1, 'body_invalid').max(EMAIL_BODY_MAX, 'body_invalid');
const label = z.string('label_invalid').trim().min(1, 'label_invalid').max(EMAIL_BUTTON_LABEL_MAX, 'label_invalid');

export const emailContentSchema = z.strictObject({
  subjectEn: subject,
  subjectAr: subject,
  bodyEn: body,
  bodyAr: body,
  button: z
    .strictObject({
      labelEn: label,
      labelAr: label,
      url: z.string('url_invalid').refine(isSafeHttpsUrl, 'url_invalid'),
    })
    .optional(),
});
export type EmailContent = z.infer<typeof emailContentSchema>;

/** Is this a campaign's content in the email shape (as opposed to a banner / pop-up)? */
export const isEmailContent = (c: unknown): c is EmailContent => typeof c === 'object' && c !== null && 'subjectEn' in c && 'bodyEn' in c;

/** Escape text for HTML (also inside attribute values). */
export function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** The paragraphs of a body: blank lines separate them; empty ones are dropped; trailing spaces are trimmed. */
export function paragraphsOf(text: string): string[] {
  return text
    .replace(/\r\n?/g, '\n')
    .split(/\n{2,}/)
    .map((p) =>
      p
        .split('\n')
        .map((line) => line.replace(/\s+$/g, ''))
        .join('\n')
        .trim(),
    )
    .filter((p) => p.length > 0);
}

export interface RenderedEmail {
  subject: string;
  text: string;
  html: string;
}

export interface MarketingEmailOptions {
  /** The page where the dentist confirms leaving the list (the footer link). */
  unsubscribeUrl: string;
  /** Who is sending and where from (a postal / identity line the owner sets). May be empty in a preview. */
  identityLine: string;
  /** A test to staff: the subject starts with [TEST] and a notice says so. */
  test?: boolean;
}

const FOOTER = {
  en: { why: 'You get this email because you chose to receive tips and offers from CaseCapture.', link: 'Unsubscribe' },
  ar: { why: 'وصلتك هذه الرسالة لأنك اخترت تلقي النصائح والعروض من كيس كابتشر.', link: 'إلغاء الاشتراك' },
} as const;

/** The email's subject line: both languages, English first. */
export const subjectLine = (c: Pick<EmailContent, 'subjectEn' | 'subjectAr'>, test = false): string => `${test ? '[TEST] ' : ''}${c.subjectEn} | ${c.subjectAr}`;

const paragraphHtml = (p: string, dir: 'ltr' | 'rtl') =>
  `<p class="txt" style="margin:0 0 14px;font-size:16px;line-height:1.55;color:#111827;direction:${dir};text-align:${dir === 'rtl' ? 'right' : 'left'};">${escapeHtml(p).replace(/\n/g, '<br>')}</p>`;

const buttonHtml = (text: string, url: string, dir: 'ltr' | 'rtl') =>
  `<p style="margin:6px 0 18px;direction:${dir};text-align:${dir === 'rtl' ? 'right' : 'left'};"><a href="${escapeHtml(url)}" class="btn" style="display:inline-block;padding:12px 22px;background:#0B3C7D;color:#ffffff;text-decoration:none;font-weight:bold;font-size:16px;border-radius:8px;">${escapeHtml(text)}</a></p>`;

/**
 * The page around an email: doctype, a narrow centred card (560 px at most) and colours that stay readable when a mail app darkens it.
 * `inner` is the HTML inside the card (already escaped); `extraCss` adds rules to the head (and may carry its own dark-mode block).
 * Shared by the marketing email and the weekly Insights digest.
 */
export function emailFrame(inner: string, opts: { extraCss?: string } = {}): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark">
<style>
@media (prefers-color-scheme: dark) {
  .page { background:#0b1220 !important; }
  .card { background:#111827 !important; border-color:#374151 !important; }
  .txt { color:#e5e7eb !important; }
  .muted { color:#9ca3af !important; }
  .btn { background:#35c3ea !important; color:#04222e !important; }
  a.small { color:#9ca3af !important; }
}
${opts.extraCss ? `${opts.extraCss}\n` : ''}</style></head>
<body class="page" style="margin:0;padding:0;background:#f3f4f6;font-family:Arial,Helvetica,sans-serif;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f4f6;" class="page"><tr><td align="center" style="padding:24px 12px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="card" style="max-width:560px;background:#ffffff;border:1px solid #e5e7eb;border-radius:12px;"><tr><td style="padding:24px;">
${inner}
</td></tr></table>
</td></tr></table>
</body></html>`;
}

/**
 * The marketing email for one recipient: a subject, a plain-text version and an HTML version (inline CSS, a narrow centred card, colours
 * that stay readable when a mail app darkens it, an RTL block for Arabic) and the footer every marketing email must have: why they get it,
 * the unsubscribe link in both languages and the sender's identity line.
 */
export function renderMarketingEmail(content: EmailContent, opts: MarketingEmailOptions): RenderedEmail {
  const en = paragraphsOf(content.bodyEn);
  const ar = paragraphsOf(content.bodyAr);
  const button = content.button;
  const identity = opts.identityLine.trim();
  const testNote = opts.test ? 'This is a TEST sent only to you. Nothing was sent to dentists. | هذه رسالة تجريبية أُرسلت إليك وحدك. لم يُرسل شيء إلى الأطباء.' : '';

  const text = [
    ...(testNote ? [testNote, ''] : []),
    ...en.flatMap((p) => [p, '']),
    ...(button ? [`${button.labelEn}: ${button.url}`, ''] : []),
    '---',
    ...ar.flatMap((p) => [p, '']),
    ...(button ? [`${button.labelAr}: ${button.url}`, ''] : []),
    '---',
    FOOTER.en.why,
    `${FOOTER.en.link}: ${opts.unsubscribeUrl}`,
    FOOTER.ar.why,
    `${FOOTER.ar.link}: ${opts.unsubscribeUrl}`,
    ...(identity ? ['', identity] : []),
  ].join('\n');

  const small = 'font-size:12px;line-height:1.5;color:#6b7280;';
  const html = emailFrame(`${testNote ? `<p class="muted" style="margin:0 0 16px;padding:8px 12px;background:#fef3c7;color:#92400e;border-radius:8px;font-size:13px;">${escapeHtml(testNote)}</p>` : ''}
<div dir="ltr" lang="en">${en.map((p) => paragraphHtml(p, 'ltr')).join('')}${button ? buttonHtml(button.labelEn, button.url, 'ltr') : ''}</div>
<hr style="border:none;border-top:1px solid #e5e7eb;margin:20px 0;">
<div dir="rtl" lang="ar">${ar.map((p) => paragraphHtml(p, 'rtl')).join('')}${button ? buttonHtml(button.labelAr, button.url, 'rtl') : ''}</div>
<hr style="border:none;border-top:1px solid #e5e7eb;margin:20px 0;">
<p class="muted" style="margin:0 0 6px;${small}direction:ltr;text-align:left;">${escapeHtml(FOOTER.en.why)} <a class="small" href="${escapeHtml(opts.unsubscribeUrl)}" style="color:#6b7280;text-decoration:underline;">${FOOTER.en.link}</a></p>
<p class="muted" style="margin:0 0 6px;${small}direction:rtl;text-align:right;">${escapeHtml(FOOTER.ar.why)} <a class="small" href="${escapeHtml(opts.unsubscribeUrl)}" style="color:#6b7280;text-decoration:underline;">${FOOTER.ar.link}</a></p>
${identity ? `<p class="muted" style="margin:10px 0 0;${small}direction:ltr;text-align:left;">${escapeHtml(identity).replace(/\n/g, '<br>')}</p>` : ''}`);

  return { subject: subjectLine(content, opts.test), text, html };
}
