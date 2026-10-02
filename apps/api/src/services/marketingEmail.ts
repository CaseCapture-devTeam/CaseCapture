import { renderMarketingEmail, type EmailContent, type EmailSettings } from '@casecapture/shared';
import { sql } from 'drizzle-orm';
import type { Config } from '../config.js';
import type { Db } from '../db/client.js';
import { signUnsubscribeToken } from '../lib/unsubscribe.js';
import type { MailMessage } from './mailer.js';

/**
 * Turns a campaign's saved message into the email for ONE dentist: the subject and both-language body from the shared template, the
 * unsubscribe footer, and the two headers mail apps use for their own "Unsubscribe" button (RFC 2369 `List-Unsubscribe` with the
 * https link, plus the `mailto:` form when the owner set a reply address; RFC 8058 `List-Unsubscribe-Post` for the one-click button).
 * Account emails (verification, reset, receipts) never go through here, so they never carry these headers.
 */

/**
 * Stop marketing email for a dentist (the unsubscribe link). Sets the box to unticked and records the time of the choice. Idempotent: a
 * second call changes nothing (the first time stays), and an unknown id changes nothing, so the answer never says whether an account exists.
 */
export async function unsubscribeUser(db: Db, userId: string, now: number): Promise<void> {
  await db.run(sql`update users set marketing_opt_in = 0, marketing_opt_in_at = ${now}, updated_at = ${now} where id = ${userId} and marketing_opt_in = 1`);
}

const trimSlash = (url: string): string => url.replace(/\/+$/, '');

/** The page a person lands on from the link at the bottom of the email (it asks the server to unsubscribe). */
export const unsubscribePageUrl = (config: Pick<Config, 'APP_URL'>, token: string): string => `${trimSlash(config.APP_URL)}/unsubscribe?token=${encodeURIComponent(token)}`;
/** The server address mail apps call (GET for a person, POST for the one-click button). */
export const unsubscribeApiUrl = (config: Pick<Config, 'APP_URL'>, token: string): string => `${trimSlash(config.APP_URL)}/v1/public/unsubscribe?token=${encodeURIComponent(token)}`;

export async function buildMarketingMessage(
  config: Pick<Config, 'APP_URL' | 'ACCESS_TOKEN_SECRET'>,
  settings: Pick<EmailSettings, 'emailPostalLine' | 'emailReplyTo'>,
  content: EmailContent,
  recipient: { id: string; email: string },
  opts: { test?: boolean } = {},
): Promise<MailMessage> {
  const token = await signUnsubscribeToken(config, recipient.id);
  const rendered = renderMarketingEmail(content, { unsubscribeUrl: unsubscribePageUrl(config, token), identityLine: settings.emailPostalLine, test: opts.test });
  const listUnsubscribe = [`<${unsubscribeApiUrl(config, token)}>`, ...(settings.emailReplyTo ? [`<mailto:${settings.emailReplyTo}?subject=unsubscribe>`] : [])].join(', ');
  return {
    to: recipient.email,
    subject: rendered.subject,
    text: rendered.text,
    html: rendered.html,
    headers: { 'List-Unsubscribe': listUnsubscribe, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
    ...(settings.emailReplyTo ? { replyTo: settings.emailReplyTo } : {}),
  };
}
