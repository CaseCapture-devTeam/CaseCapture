import { addCalendarDays } from '@casecapture/shared';
import { sql } from 'drizzle-orm';
import {
  SAY_WORDS,
  calmLine,
  emailFrame,
  escapeHtml,
  interpolate,
  rangeText,
  renderConclusions,
  renderScoreboard,
  type InsightsDigestSendResponse,
  type InsightsDigestStatus,
  type RenderedConclusion,
  type RenderedScoreTile,
} from '@casecapture/shared';
import type { Config } from '../config.js';
import type { Db } from '../db/client.js';
import { guard, queryRows, runAtomic, runAtomicProbe, type BatchItem } from '../db/atomic.js';
import { ApiError } from '../lib/errors.js';
import { DEFAULT_TIMEZONE, HOUR_MS, isSunday8, sundayWeek } from '../lib/insightsTime.js';
import { auditStmt, type AuditCtx } from './audit.js';
import { getInsights, type InsightsBody } from './adminInsights.js';
import type { MailMessage, Mailer } from './mailer.js';
import { getSetting } from './settings.js';
import { weeklyIssueLine } from './issues.js';

/**
 * The weekly Insights e-mail: every Sunday at 08:00 Cairo time the server sends the console's "What the numbers say" conclusions and the eight
 * scoreboard numbers to every active owner, in English and Arabic in one message. The words and the rules are the console page's own (they live in
 * `@casecapture/shared`, insightsSay), so the e-mail can never say something the page does not.
 *
 * PRIVACY: it is built from the Insights answer only (accounts, payments and anonymous usage counts), so it holds numbers and sentences about
 * the business, never anything about a patient or a named dentist. It goes through the ACCOUNT mailer, never the marketing path (the owners are
 * the staff of the service, not marketing recipients), so it carries no unsubscribe headers; the switch on the Insights page turns it off.
 */

export const DIGEST_KEY = 'insights_digest';
/** The audit "target" of the digest's actions (shown as "Settings" in the audit log). */
const AUDIT_TARGET = { type: 'settings', id: DIGEST_KEY } as const;
/** The e-mail covers the same 30 days as the console's default view. */
const DIGEST_RANGE = 30;
const DAY_MS = 24 * HOUR_MS;

/** The subject: English first, Arabic after the slash (the convention of every account e-mail). */
export const DIGEST_SUBJECT = 'CaseCapture this week / كيس كابتشر هذا الأسبوع';

// ---------------------------------------------------------------- the setting

/** What is stored under `app_settings.insights_digest`. */
export interface DigestSetting {
  /** The owner's switch. On when nothing is stored. */
  enabled: boolean;
  /** The Cairo date (days since 1970) of the Sunday whose e-mail was claimed last; null = never. */
  lastWeek: number | null;
  /** When (ms) that week was claimed, i.e. when the last weekly e-mail went out. */
  lastSentAt: number | null;
}

export const DEFAULT_DIGEST_SETTING: DigestSetting = { enabled: true, lastWeek: null, lastSentAt: null };

/** The stored value as a setting; anything missing or malformed falls back to the default for that field (so a damaged row never stops the e-mail). */
export function parseDigestSetting(raw: unknown): DigestSetting {
  const v = typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const int = (x: unknown): number | null => (typeof x === 'number' && Number.isFinite(x) ? x : null);
  return { enabled: v.enabled !== false, lastWeek: int(v.lastWeek), lastSentAt: int(v.lastSentAt) };
}

/** SQL (inside an upsert's `do update`): the row's current value as a JSON object, an empty one when it is damaged, so `json_set` always has something to change. */
const baseValue = sql`(case when json_valid(app_settings.value) and json_type(app_settings.value) = 'object' then app_settings.value else '{}' end)`;

/** SQL: one field of the stored value (null when the row or the field is missing, or the value is damaged). */
const stored = (path: '$.lastWeek' | '$.enabled' | '$.lastSentAt') =>
  sql`(select case when json_valid(value) then json_extract(value, ${sql.raw(`'${path}'`)}) end from app_settings where key = ${DIGEST_KEY})`;

const ACTIVE_OWNERS = sql`role = 'owner' and status = 'active'`;

// ---------------------------------------------------------------- the message

const WORDS = {
  en: {
    heading: 'CaseCapture this week',
    period: 'The last {{range}}: {{from}} to {{to}}',
    numbers: 'The numbers',
    open: 'Open Insights',
    issues: 'Issues',
    issuesNone: 'No new problem groups this week.',
    issuesNew: '{{count}} new problem group(s) this week.',
    issuesTop: 'Reaching the most dentists:',
    footer:
      'An automatic summary every Sunday at 8:00 (Cairo time), made from accounts, payments and anonymous usage counts only. It never contains patient data or anything about a named dentist. An owner can switch it off on the Insights page.',
  },
  ar: {
    heading: 'كيس كابتشر هذا الأسبوع',
    period: 'آخر {{range}}: من {{from}} إلى {{to}}',
    numbers: 'الأرقام',
    open: 'افتح التحليلات',
    issues: 'المشكلات',
    issuesNone: 'لا توجد مجموعات مشكلات جديدة هذا الأسبوع.',
    issuesNew: '{{count}} مجموعة مشكلات جديدة هذا الأسبوع.',
    issuesTop: 'الأكثر وصولًا إلى الأطباء:',
    footer:
      'ملخص تلقائي كل يوم أحد في الساعة 8:00 (بتوقيت القاهرة)، مبني على الحسابات والمدفوعات وأعداد الاستخدام المجهولة فقط. لا يتضمن أي بيانات عن المرضى ولا أي شيء عن طبيب بالاسم. يمكن للمالك إيقافه من صفحة التحليلات.',
  },
} as const;

type Lang = 'en' | 'ar';

export interface RenderedDigest {
  subject: string;
  text: string;
  html: string;
  /** True when no sentence applied (the e-mail then says the calm line and still shows the numbers). */
  empty: boolean;
}

/** "6 Sep 2026" on the Cairo calendar, in the language. */
function dayText(ms: number, lang: Lang): string {
  return new Intl.DateTimeFormat(lang === 'ar' ? 'ar-EG' : 'en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: DEFAULT_TIMEZONE }).format(new Date(ms));
}

const periodText = (now: number, days: number, lang: Lang): string =>
  interpolate(WORDS[lang].period, { range: rangeText(days, lang), from: dayText(addCalendarDays(now, -days, DEFAULT_TIMEZONE), lang), to: dayText(now, lang) });

/** Colours of a tag. Light values are inline; the dark values are in the `<style>` block (mail apps that darken the page use them). Both pairs keep a contrast above 7:1. */
const TAG_COLORS = {
  fix: { bg: '#fee2e2', fg: '#991b1b' },
  keep: { bg: '#dcfce7', fg: '#166534' },
  grow: { bg: '#dbeafe', fg: '#1e40af' },
  watch: { bg: '#fef3c7', fg: '#92400e' },
} as const;
type TagKind = keyof typeof TAG_COLORS;

const tag = (kind: TagKind, word: string): string =>
  `<span class="t-${kind}" style="display:inline-block;padding:2px 8px;border-radius:999px;font-size:12px;font-weight:bold;line-height:1.4;background:${TAG_COLORS[kind].bg};color:${TAG_COLORS[kind].fg};">${escapeHtml(word)}</span>`;

const STATUS_KIND: Record<NonNullable<RenderedScoreTile['status']>, TagKind> = { good: 'keep', watch: 'watch', act: 'fix' };

const DARK_CSS = `@media (prefers-color-scheme: dark) {
  .row { border-color:#374151 !important; }
  .ttl { color:#f9fafb !important; }
  .t-fix { background:#450a0a !important; color:#fecaca !important; }
  .t-keep { background:#052e16 !important; color:#bbf7d0 !important; }
  .t-grow { background:#172554 !important; color:#bfdbfe !important; }
  .t-watch { background:#451a03 !important; color:#fde68a !important; }
}`;

/** The issue lines of the weekly e-mail in one language (null when there is nothing to say). */
function issueLines(lang: Lang, line: Awaited<ReturnType<typeof weeklyIssueLine>> | null | undefined): string[] | undefined {
  if (!line) return undefined;
  const w = WORDS[lang];
  const out = [line.newGroups > 0 ? interpolate(w.issuesNew, { count: String(line.newGroups) }) : w.issuesNone];
  if (line.top.length > 0) out.push(`${w.issuesTop} ${line.top.map((t) => `${t.signature} (${t.dentists})`).join(', ')}`);
  return out;
}

function issuesHtml(lang: Lang, lines: string[] | undefined, block: string): string {
  if (!lines) return '';
  return `<h2 class="ttl" style="margin:8px 0 6px;font-size:15px;line-height:1.3;color:#111827;${block}">${escapeHtml(WORDS[lang].issues)}</h2>` + lines.map((l) => `<p class="txt" dir="auto" style="margin:0 0 6px;font-size:14px;line-height:1.55;color:#374151;${block}">${escapeHtml(l)}</p>`).join('');
}

function htmlBlock(lang: Lang, opts: { period: string; tiles: RenderedScoreTile[]; conclusions: RenderedConclusion[]; appUrl: string; issues?: string[] }): string {
  const w = WORDS[lang];
  const dir = lang === 'ar' ? 'rtl' : 'ltr';
  const start = lang === 'ar' ? 'right' : 'left';
  const end = lang === 'ar' ? 'left' : 'right';
  const block = `direction:${dir};text-align:${start};`;
  const tiles = opts.tiles
    .map(
      (t) =>
        `<tr class="row"><td class="txt" style="padding:9px 0;border-bottom:1px solid #e5e7eb;font-size:14px;line-height:1.4;color:#374151;${block}">${escapeHtml(t.label)}</td>` +
        `<td align="${end}" style="padding:9px 0;border-bottom:1px solid #e5e7eb;direction:${dir};text-align:${end};white-space:nowrap;"><span class="ttl" style="font-size:16px;font-weight:bold;color:#111827;">${escapeHtml(t.value)}</span>` +
        `${t.change ? ` <span class="muted" style="font-size:12px;color:#6b7280;">${escapeHtml(t.change)}</span>` : ''}` +
        `${t.status && t.statusWord ? ` ${tag(STATUS_KIND[t.status], t.statusWord)}` : ''}</td></tr>`,
    )
    .join('');
  const says =
    opts.conclusions.length === 0
      ? `<p class="muted" style="margin:0 0 14px;font-size:14px;line-height:1.55;color:#6b7280;${block}">${escapeHtml(calmLine(lang))}</p>`
      : opts.conclusions
          .map(
            (c) =>
              `<div style="margin:0 0 16px;${block}"><p style="margin:0 0 6px;${block}">${tag(c.tone, c.toneWord)}</p>` +
              `<p class="ttl" style="margin:0 0 4px;font-size:15px;font-weight:bold;line-height:1.4;color:#111827;${block}">${escapeHtml(c.title)}</p>` +
              `<p class="txt" style="margin:0;font-size:14px;line-height:1.55;color:#374151;${block}">${escapeHtml(c.body)}</p></div>`,
          )
          .join('');
  return (
    `<div dir="${dir}" lang="${lang}">` +
    `<h1 class="ttl" style="margin:0 0 4px;font-size:20px;line-height:1.3;color:#111827;${block}">${escapeHtml(w.heading)}</h1>` +
    `<p class="muted" style="margin:0 0 18px;font-size:13px;line-height:1.5;color:#6b7280;${block}">${escapeHtml(opts.period)}</p>` +
    `<h2 class="ttl" style="margin:0 0 4px;font-size:15px;line-height:1.3;color:#111827;${block}">${escapeHtml(w.numbers)}</h2>` +
    `<table role="presentation" dir="${dir}" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 22px;border-collapse:collapse;">${tiles}</table>` +
    `<h2 class="ttl" style="margin:0 0 10px;font-size:15px;line-height:1.3;color:#111827;${block}">${escapeHtml(SAY_WORDS[lang].title)}</h2>` +
    says +
    issuesHtml(lang, opts.issues, block) +
    `<p style="margin:6px 0 0;${block}"><a href="${escapeHtml(opts.appUrl)}" class="btn" style="display:inline-block;padding:12px 22px;background:#0B3C7D;color:#ffffff;text-decoration:none;font-weight:bold;font-size:16px;border-radius:8px;">${escapeHtml(w.open)}</a></p>` +
    `<p class="muted" style="margin:16px 0 0;font-size:12px;line-height:1.5;color:#6b7280;${block}">${escapeHtml(w.footer)}</p>` +
    `</div>`
  );
}

function textBlock(lang: Lang, opts: { period: string; tiles: RenderedScoreTile[]; conclusions: RenderedConclusion[]; appUrl: string; issues?: string[] }): string {
  const w = WORDS[lang];
  const lines: string[] = [w.heading, opts.period, '', w.numbers.toUpperCase()];
  for (const t of opts.tiles) lines.push(`- ${t.label}: ${t.value}${t.change ? ` (${t.change})` : ''}${t.statusWord ? ` - ${t.statusWord}` : ''}`);
  lines.push('', SAY_WORDS[lang].title.toUpperCase());
  if (opts.conclusions.length === 0) lines.push(calmLine(lang));
  for (const c of opts.conclusions) lines.push(`[${c.toneWord}] ${c.title}`, `    ${c.body}`, '');
  if (opts.issues) lines.push(w.issues.toUpperCase(), ...opts.issues.map((l) => `- ${l}`), '');
  lines.push(`${w.open}: ${opts.appUrl}`, '', w.footer);
  return lines.join('\n');
}

/** The digest of an Insights answer: pure (no database, no clock besides `now`), so the tests and the manual script can read exactly what an owner gets. */
export function renderDigest(data: InsightsBody, now: number, appUrl: string, issues?: Awaited<ReturnType<typeof weeklyIssueLine>> | null): RenderedDigest {
  const link = `${appUrl.replace(/\/+$/, '')}/admin/insights`;
  const parts = (lang: Lang) => ({ period: periodText(now, data.range, lang), tiles: renderScoreboard(data, lang), conclusions: renderConclusions(data, lang), appUrl: link, issues: issueLines(lang, issues) });
  const en = parts('en');
  const ar = parts('ar');
  const html = emailFrame(`${htmlBlock('en', en)}\n<hr style="border:none;border-top:1px solid #e5e7eb;margin:24px 0;">\n${htmlBlock('ar', ar)}`, { extraCss: DARK_CSS });
  const text = `${textBlock('en', en)}\n\n----------\n\n${textBlock('ar', ar)}`;
  return { subject: DIGEST_SUBJECT, text, html, empty: en.conclusions.length === 0 };
}

/** The digest for right now: Insights over the last 30 days (2 D1 calls), then the same text the page shows. */
export async function buildDigest(db: Db, now: number, appUrl: string): Promise<RenderedDigest> {
  // The issue line is one more call; a problem there never stops the e-mail.
  const [data, issues] = await Promise.all([getInsights(db, now, DIGEST_RANGE), weeklyIssueLine(db, now).catch(() => null)]);
  return renderDigest(data, now, appUrl, issues);
}

// ---------------------------------------------------------------- the weekly run

export interface DigestDeps {
  db: Db;
  /** The ACCOUNT mailer (never the marketing path). */
  mailer: Mailer;
  config: Pick<Config, 'APP_URL'>;
}

export type DigestSkipReason = 'disabled' | 'not_time' | 'already_sent' | 'no_owners';

export interface DigestRunResult {
  /** E-mails handed to the mailer without an error. */
  sent: number;
  skipped: DigestSkipReason | null;
  /** True when messages really leave the server (a mail key is set up); false = only written to the server log. */
  delivered: boolean;
}

interface Owner {
  id: string;
  email: string;
}

/**
 * Claim `week` for this run, in ONE guarded batch: it only goes through when the week was not claimed before and the owner's switch is still on,
 * so two cron firings (05:00 and 06:00 UTC), a retry or two runs at once can never both send. The same call reads the owners (before the write)
 * and writes nothing when there is nobody to send to (an owner added later this morning still gets the 06:00 try).
 */
async function claimWeek(db: Db, week: number, now: number): Promise<{ ok: false } | { ok: true; owners: Owner[] }> {
  const first: DigestSetting = { ...DEFAULT_DIGEST_SETTING, lastWeek: week, lastSentAt: now };
  const items: BatchItem<'sqlite'>[] = [
    db.all(sql`select id, email from users where ${ACTIVE_OWNERS} and email <> '' order by created_at, id`),
    guard(db, sql`${stored('$.lastWeek')} is not ${week}`),
    guard(db, sql`coalesce(${stored('$.enabled')}, 1) <> 0`),
    db.run(sql`insert into app_settings (key, value, updated_at)
      select ${DIGEST_KEY}, ${JSON.stringify(first)}, ${now}
      where exists (select 1 from users where ${ACTIVE_OWNERS} and email <> '')
      on conflict (key) do update set value = json_set(${baseValue}, '$.lastWeek', ${week}, '$.lastSentAt', ${now}), updated_at = ${now}`),
  ];
  const result = await runAtomicProbe(db, items, 0);
  if (!result.ok) return { ok: false };
  return { ok: true, owners: result.probe.map((row) => ({ id: String(row.id), email: String(row.email) })) };
}

/**
 * Send this week's e-mail when it is time. Called by the Worker's cron (twice on Sundays: Egypt's clock moves between UTC+2 and UTC+3, so
 * 05:00 and 06:00 UTC cover 08:00 Cairo in both seasons) and by nothing else. It sends only when
 *  - the owner's switch is on,
 *  - it is Sunday between 08:00 and 08:59 on the Cairo clock (`force` skips only this check), and
 *  - this week's e-mail was not claimed yet (the week is the Cairo date of that Sunday, see `sundayWeek`).
 * The week is claimed BEFORE anything is sent. A failed send to one owner does not stop the others; when every send failed the claim is given
 * back so the next firing may try again (nobody received anything, so nothing can be sent twice).
 */
export async function runWeeklyDigest(deps: DigestDeps, now: number, opts: { force?: boolean } = {}): Promise<DigestRunResult> {
  const { db, mailer, config } = deps;
  const delivered = mailer.real === true;
  const skip = (skipped: DigestSkipReason): DigestRunResult => ({ sent: 0, skipped, delivered });

  if (opts.force !== true && !isSunday8(now)) return skip('not_time');
  const week = sundayWeek(now);

  const setting = parseDigestSetting(await getSetting(db, DIGEST_KEY));
  if (!setting.enabled) return skip('disabled');
  if (setting.lastWeek === week) return skip('already_sent');

  // Built before the claim, so a failure while reading the numbers leaves the week free for the next firing.
  const digest = await buildDigest(db, now, config.APP_URL);

  const claim = await claimWeek(db, week, now);
  if (!claim.ok) return skip('already_sent');
  if (claim.owners.length === 0) return skip('no_owners');

  let sent = 0;
  let failed = 0;
  for (const owner of claim.owners) {
    try {
      await mailer.send({ to: owner.email, subject: digest.subject, text: digest.text, html: digest.html });
      sent += 1;
    } catch {
      failed += 1; // the address is not logged: the audit row carries the counts
    }
  }

  const ctx: AuditCtx = { actorId: null, now };
  const items: BatchItem<'sqlite'>[] = [auditStmt(db, ctx, 'insights.digest_sent', AUDIT_TARGET, null, null, { week, owners: claim.owners.length, sent, failed, calm: digest.empty })];
  if (sent === 0) {
    // Nobody got it: give the week back (only if it is still ours) so the next firing can try again.
    items.push(
      db.run(sql`update app_settings set value = json_set(value, '$.lastWeek', ${setting.lastWeek}, '$.lastSentAt', ${setting.lastSentAt}), updated_at = ${now}
        where key = ${DIGEST_KEY} and json_valid(value) and json_extract(value, '$.lastWeek') = ${week}`),
    );
  }
  await runAtomic(db, items);
  return { sent, skipped: null, delivered };
}

// ---------------------------------------------------------------- "Send me this now"

/**
 * Build the same message and send it to the staff member's OWN address now. Does not touch the week, so it never stops the Sunday e-mail.
 * A mail service that refuses it is a 502 `mail_failed`; with no mail key the console mailer writes it to the log and `delivered` says false.
 */
export async function sendDigestTo(deps: DigestDeps, ctx: AuditCtx, staffUserId: string, now: number): Promise<InsightsDigestSendResponse> {
  const { db, mailer, config } = deps;
  const rows = await queryRows<{ email: string }>(db, sql`select email from users where id = ${staffUserId} limit 1`);
  const to = rows[0]?.email;
  if (!to) throw new ApiError(404, 'not_found', 'Account not found.');
  const digest = await buildDigest(db, now, config.APP_URL);
  const message: MailMessage = { to, subject: digest.subject, text: digest.text, html: digest.html };
  try {
    await mailer.send(message);
  } catch {
    throw new ApiError(502, 'mail_failed', 'The mail service did not accept the e-mail.');
  }
  await runAtomic(db, [auditStmt(db, ctx, 'insights.digest_test', AUDIT_TARGET, null, null, { calm: digest.empty })]);
  return { delivered: mailer.real === true, to };
}

// ---------------------------------------------------------------- the switch on the page

/** SQL of the one select behind the page's status line: the stored setting and the number of active owners (ONE D1 call, also usable as a batch probe). */
const statusSelect = sql`select (select value from app_settings where key = ${DIGEST_KEY}) as value, (select count(*) from users where ${ACTIVE_OWNERS}) as owners`;

function statusOf(row: Record<string, unknown> | undefined, mailer: Pick<Mailer, 'real'>): InsightsDigestStatus {
  let raw: unknown = null;
  if (typeof row?.value === 'string') {
    try {
      raw = JSON.parse(row.value);
    } catch {
      raw = null;
    }
  }
  const setting = parseDigestSetting(raw);
  return {
    enabled: setting.enabled,
    lastSentAt: setting.lastSentAt === null ? null : new Date(setting.lastSentAt).toISOString(),
    mailReady: mailer.real === true,
    owners: Number(row?.owners ?? 0),
  };
}

/** The status line of the Insights page (one D1 call). */
export async function getDigestStatus(db: Db, mailer: Pick<Mailer, 'real'>): Promise<InsightsDigestStatus> {
  const rows = await queryRows<Record<string, unknown>>(db, statusSelect);
  return statusOf(rows[0], mailer);
}

/** Switch the weekly e-mail on or off (the caller checked that this is an owner). Keeps the week bookkeeping. One D1 call; answers with the new status. */
export async function setDigestEnabled(db: Db, mailer: Pick<Mailer, 'real'>, ctx: AuditCtx, enabled: boolean): Promise<InsightsDigestStatus> {
  const first = { ...DEFAULT_DIGEST_SETTING, enabled };
  const items: BatchItem<'sqlite'>[] = [
    db.run(sql`insert into app_settings (key, value, updated_at) values (${DIGEST_KEY}, ${JSON.stringify(first)}, ${ctx.now})
      on conflict (key) do update set value = json_set(${baseValue}, '$.enabled', json(${enabled ? 'true' : 'false'})), updated_at = ${ctx.now}`),
    auditStmt(db, ctx, 'insights.digest_setting', AUDIT_TARGET, null, { enabled }),
    db.all(statusSelect),
  ];
  const result = await runAtomicProbe(db, items, 2);
  if (!result.ok) throw new Error('The digest switch could not be saved.');
  return statusOf(result.probe[0], mailer);
}
