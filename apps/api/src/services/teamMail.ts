import { sql, type SQL } from 'drizzle-orm';
import { TEAM_EMAILS_PREF_KEY, TEAM_EMAILS_PREF_OFF } from '@casecapture/shared';
import type { Db } from '../db/client.js';
import type { BatchItem } from '../db/atomic.js';
import { escapeHtml } from './billingEmails.js';
import type { MailMessage, Mailer } from './mailer.js';

/**
 * THE E-MAILS OF TEAM CASES (round 7). Three plain, friendly, bilingual (English + Arabic) account e-mails, each with ONE button:
 *   - `turn`:   "Dr X finished a stage on a case you share. Your part is next."  -> the shared case;
 *   - `added`:  "Dr X added you to a case on CaseCapture."                        -> the shared case;
 *   - `invite`: "Dr X invites you to work together on a patient's case ... Create your free account to open it." -> the sign-up page (`?src=team`).
 *
 * PRIVACY. An e-mail holds the sending dentist's NAME, a fixed sentence and one link to the app. It never holds a patient, a stage name, a comment, a key or a
 * tracking pixel; the link carries only the team-case id (a random 16-character handle that is useless without a login). The invitation's footer says who
 * entered the address and to ignore the message when the dentist is unknown.
 *
 * WHEN ONE IS SENT (`shouldMail`): at most ONE e-mail per recipient per case per UTC day. The route's guarded batch does `insert ... on conflict do nothing`
 * into `team_mail_log` and only a recipient whose row was really inserted is e-mailed; for an account holder it also needs the synced preference `teamEmails`
 * not to be the text `false`. The invitation to an address with no account ignores the preference (that dentist has none yet) but is counted per
 * (address, case, day). The actual send happens AFTER the batch and can never fail the request.
 */

export type TeamMailKind = 'turn' | 'added' | 'invite';

/** One e-mail to send once the route's batch is done. */
export interface TeamMailJob {
  to: string;
  kind: TeamMailKind;
  /** The sending dentist's account name. */
  fromName: string;
  teamCaseId: string;
}

/** The UTC day an e-mail counts for (`YYYY-MM-DD`). */
export const teamMailDay = (now: number): string => new Date(now).toISOString().slice(0, 10);

/** The `team_mail_log` key of an address that has no account. */
export const teamMailEmailKey = (email: string): string => `email:${email}`;

/** True when the account has switched "E-mail me about shared cases" OFF (the one look-up the contract documents; no row or any other value = ON). `userId` is a SQL value. */
export function teamEmailsOffSql(userId: SQL): SQL {
  return sql`exists (select 1 from user_prefs up where up.user_id = ${userId} and up.key = ${TEAM_EMAILS_PREF_KEY} and up.value = ${TEAM_EMAILS_PREF_OFF})`;
}

/**
 * The guard: `insert ... on conflict do nothing returning user_key` over the rows of `source` (a select of `user_key, team_case_id`). The statement RETURNS the keys
 * whose row was really inserted, which are exactly the recipients that may be e-mailed today. Put it in the route's batch BEFORE anything that changes what `source` reads.
 */
export function shouldMail(db: Db, source: SQL, now: number): BatchItem<'sqlite'> {
  return db.all(sql`insert into team_mail_log (user_key, team_case_id, day, created_at)
    select s.user_key, s.team_case_id, ${teamMailDay(now)}, ${now} from (${source}) s where s.user_key is not null
    on conflict (user_key, team_case_id, day) do nothing returning user_key`);
}

// ---------------------------------------------------------------- the messages

/** "Dr Sara Adel": the account name without a title it may already carry, then the title. */
const TITLE_RE = /^\s*(?:dr\.?|doctor|د\.?|دكتور(?:ة)?|الدكتور(?:ة)?)\s+/i;
const bareName = (name: string): string => name.replace(TITLE_RE, '').trim() || name.trim();

const trimSlash = (url: string): string => url.replace(/\/+$/, '');

/** Where the button goes: the shared case, or (an invitation to someone with no account) the sign-up page with `src=team`. */
export function teamMailUrl(kind: TeamMailKind, appUrl: string, teamCaseId: string): string {
  const base = trimSlash(appUrl);
  return kind === 'invite' ? `${base}/register?src=team` : `${base}/cases/shared/${teamCaseId}`;
}

interface Copy {
  subject: string;
  en: string;
  ar: string;
  buttonEn: string;
  buttonAr: string;
  footerEn?: string;
  footerAr?: string;
}

function copyOf(kind: TeamMailKind, from: string): Copy {
  const name = bareName(from);
  if (kind === 'turn') {
    return {
      subject: 'Your turn on a shared case / دورك في حالة مشتركة',
      en: `Dr ${name} finished a stage on a case you share. Your part is next.`,
      ar: `أنهى د. ${name} مرحلة في حالة تشاركها معه. دورك الآن.`,
      buttonEn: 'Open the case',
      buttonAr: 'افتح الحالة',
    };
  }
  if (kind === 'added') {
    return {
      subject: 'You were added to a shared case / تمت إضافتك إلى حالة مشتركة',
      en: `Dr ${name} added you to a case on CaseCapture.`,
      ar: `أضافك د. ${name} إلى حالة على CaseCapture.`,
      buttonEn: 'Open the case',
      buttonAr: 'افتح الحالة',
    };
  }
  return {
    subject: 'You are invited to work together on a case / دعوة للعمل معاً على حالة',
    en: `Dr ${name} invites you to work together on a patient's case on CaseCapture. Create your free account to open it.`,
    ar: `يدعوك د. ${name} للعمل معاً على حالة مريض في CaseCapture. أنشئ حسابك المجاني لفتحها.`,
    buttonEn: 'Create your free account',
    buttonAr: 'أنشئ حسابك المجاني',
    footerEn: `You received this because Dr ${name} entered your e-mail address. If you do not know this dentist, ignore this e-mail.`,
    footerAr: `وصلتك هذه الرسالة لأن د. ${name} أدخل عنوان بريدك الإلكتروني. إذا كنت لا تعرف هذا الطبيب فتجاهل هذه الرسالة.`,
  };
}

/** Build one message. Names are escaped for HTML; there is no pixel, no image and no second link. */
export function buildTeamMail(job: TeamMailJob, appUrl: string): Pick<MailMessage, 'subject' | 'text' | 'html'> {
  const copy = copyOf(job.kind, job.fromName);
  const url = teamMailUrl(job.kind, appUrl, job.teamCaseId);
  const text = [copy.en, copy.ar, `${copy.buttonEn} / ${copy.buttonAr}`, url, ...(copy.footerEn ? ['', copy.footerEn, copy.footerAr ?? ''] : [])].join('\n');
  const para = (value: string, dir: 'ltr' | 'rtl', extra = '') =>
    `<p style="direction:${dir};text-align:${dir === 'rtl' ? 'right' : 'left'};margin:0 0 8px;${extra}">${escapeHtml(value)}</p>`;
  const html =
    `<div style="font-family:Arial,sans-serif;max-width:480px;margin:0 auto;">` +
    para(copy.en, 'ltr') +
    para(copy.ar, 'rtl') +
    `<p style="text-align:center;margin:20px 0;"><a href="${escapeHtml(url)}" style="display:inline-block;padding:10px 20px;background:#0B3C7D;color:#fff;text-decoration:none;border-radius:6px;">${escapeHtml(copy.buttonEn)} / ${escapeHtml(copy.buttonAr)}</a></p>` +
    (copy.footerEn
      ? `<hr style="border:none;border-top:1px solid #e5e7eb;margin:20px 0;" />${para(copy.footerEn, 'ltr', 'color:#6b7280;font-size:12px;')}${para(copy.footerAr ?? '', 'rtl', 'color:#6b7280;font-size:12px;')}`
      : '') +
    `</div>`;
  return { subject: copy.subject, text, html };
}

/**
 * Send the e-mails of a finished batch. NEVER throws and never logs an address or a name: a failure is counted and only its kind is logged, because a team
 * request must not leak a colleague's address into a log. (With the console mailer of a Worker that has no mail key, this just prints the message.)
 */
export async function sendTeamMails(mailer: Mailer, appUrl: string, jobs: readonly TeamMailJob[]): Promise<void> {
  for (const job of jobs) {
    try {
      await mailer.send({ to: job.to, ...buildTeamMail(job, appUrl) });
    } catch (err) {
      console.error('[team] an e-mail could not be sent:', err instanceof Error ? err.name : 'unknown error');
    }
  }
}
