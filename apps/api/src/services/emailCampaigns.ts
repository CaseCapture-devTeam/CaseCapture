import { eq, sql, type SQL } from 'drizzle-orm';
import {
  DEFAULT_EMAIL_SETTINGS,
  EMAIL_BATCH_TIME_BUDGET_MS,
  EMAIL_CEILING_WINDOW_MS,
  EMAIL_MAX_ATTEMPTS,
  EMAIL_SETTINGS_KEYS,
  EMAIL_STATS_WINDOW_DAYS,
  MESSAGING_SETTINGS_KEY,
  emailContentSchema,
  emailSettingsSchema,
  type EmailAudienceResponse,
  type EmailCampaignNumbers,
  type EmailContent,
  type EmailSettings,
  type EmailStats,
  type EmailStatusResponse,
  type EmailTestResponse,
  type SendBatchResponse,
  type SegmentRule,
  type StaffRole,
} from '@casecapture/shared';
import type { Config } from '../config.js';
import type { Db } from '../db/client.js';
import { guard, guardExists, isGuardFailure, optimistic, RETRY, rowsOfBatchEntry, selectBatch, type BatchItem } from '../db/atomic.js';
import { num } from '../db/sql.js';
import { campaigns, users } from '../db/schema.js';
import { DAY_MS } from '../lib/billingMath.js';
import { ApiError } from '../lib/errors.js';
import { readInsightSettings } from './adminInsights.js';
import { auditStmt, type AuditCtx } from './audit.js';
import { getSetting } from './settings.js';
import { messagingRowObject, writeMessagingRow } from './messagingSettings.js';
import { dentistRowsSql, type OpportunityContext } from './insightOpportunities.js';
import { buildMarketingMessage } from './marketingEmail.js';
import type { Mailer } from './mailer.js';
import { getLiveSegment } from './segments.js';
import { membershipSql } from './segmentSql.js';

/**
 * EMAIL CAMPAIGNS (the data side)
 * ===============================
 * Who may receive marketing email: `role = 'user'`, active, email confirmed, "Send me tips and offers" ticked AND a recorded choice time.
 * That condition is ONE piece of SQL (`ELIGIBLE`) used by the count shown to the owner, by the claim that decides who gets an email, and
 * by "retry failed", so the three can never disagree.
 *
 * Sending has no queue and no timer. The console calls `POST .../send-batch` again and again; each call is
 *   1. ONE guarded batch that CLAIMS the next recipients (inserts their `campaign_deliveries` rows) and reads the claimed rows back,
 *   2. the emails, one after the other (a time budget stops the loop long before a Worker request would be cut off),
 *   3. ONE batch that records `sent_at` or `failed_at` + a short code for each, plus the audit row.
 * The row is written BEFORE the email leaves, and the unique index (campaign, dentist) refuses a second row, so two staff members
 * pressing Send at once, or two tabs, can never email the same dentist twice. The price of "at most once" is that a request that dies
 * between claiming and recording leaves rows that look pending: they are NOT retried automatically (we cannot know whether the email left).
 */

const ELIGIBLE = (alias: string): SQL =>
  sql.raw(`${alias}.role = 'user' and ${alias}.status = 'active' and ${alias}.email_verified_at is not null and ${alias}.marketing_opt_in = 1 and ${alias}.marketing_opt_in_at is not null and ${alias}.email <> ''`);

// ---------------------------------------------------------------- settings

/** The email settings as stored (anything missing or malformed falls back to the defaults, which are SWITCHED OFF). */
export function parseEmailSettings(raw: unknown): EmailSettings {
  const row = messagingRowObject(raw);
  const picked = Object.fromEntries(EMAIL_SETTINGS_KEYS.filter((k) => k in row).map((k) => [k, row[k]]));
  const parsed = emailSettingsSchema.safeParse({ ...DEFAULT_EMAIL_SETTINGS, ...picked });
  return parsed.success ? parsed.data : DEFAULT_EMAIL_SETTINGS;
}

export async function getEmailSettings(db: Db): Promise<EmailSettings> {
  return parseEmailSettings(await getSetting(db, MESSAGING_SETTINGS_KEY));
}

/** Only the owner changes these (the switch, the sender identity and the limits). The frequency limits stored beside them are kept. */
export async function updateEmailSettings(db: Db, ctx: AuditCtx, actor: { role: StaffRole }, input: EmailSettings): Promise<EmailSettings> {
  if (actor.role !== 'owner') throw new ApiError(403, 'owner_required', 'Only the owner can change the email settings.');
  await writeMessagingRow(db, ctx.now, (current) => ({
    next: { ...current, ...input },
    audit: auditStmt(db, ctx, 'email.settings', { type: 'settings', id: MESSAGING_SETTINGS_KEY }, parseEmailSettings(current), input),
  }));
  return input;
}

/** Batch guard: the global switch is still on. */
export const emailEnabledGuard = (db: Db): BatchItem<'sqlite'> => guard(db, sql`(select json_extract(value, '$.emailEnabled') from app_settings where key = ${MESSAGING_SETTINGS_KEY}) = 1`);

const sentSinceSql = (now: number): SQL =>
  sql`select count(*) as n from campaign_deliveries x join campaigns k on k.id = x.campaign_id where k.kind = 'email' and x.attempted_at > ${now - EMAIL_CEILING_WINDOW_MS}`;

export async function getEmailStatus(db: Db, deps: { mailer: Mailer }, actor: { role: StaffRole }, now: number): Promise<EmailStatusResponse> {
  const [settings, [used]] = await Promise.all([getEmailSettings(db), selectBatch(db, [sentSinceSql(now)])]);
  return { settings, mailReady: deps.mailer.real === true, sentLast24h: num(used?.[0]?.n), canEdit: actor.role === 'owner' };
}

// ---------------------------------------------------------------- who can receive

export interface EmailAudience {
  builtinId: string | null;
  rule: SegmentRule | null;
}

/** The segment a campaign points at (null = every dentist). 409 when it was deleted. */
export async function audienceOfSegment(db: Db, segmentId: string | null): Promise<EmailAudience | null> {
  if (segmentId === null) return null;
  const segment = await getLiveSegment(db, segmentId).catch(() => null);
  if (!segment) throw new ApiError(409, 'segment_changed', 'The group of dentists for this campaign was deleted. Pick another one.');
  return { builtinId: segment.builtinId, rule: (segment.rule as SegmentRule | null) ?? null };
}

/** `with ... r as (...)`: the dentists who can receive marketing email now, inside the chosen group. Columns: id, email, created_at. */
function recipientsCte(audience: EmailAudience | null, ctx: OpportunityContext): SQL {
  if (!audience) return sql`with r as (select u.id as id, u.email as email, u.created_at as created_at from users u where ${ELIGIBLE('u')})`;
  return sql`${dentistRowsSql(ctx, { segmentFacts: true })}, r as (
    select u.id as id, u.email as email, u.created_at as created_at from d join users u on u.id = d.id
    where (${membershipSql({ builtinId: audience.builtinId, rule: audience.rule ?? ({ all: [] } as unknown as SegmentRule) }, ctx)}) and ${ELIGIBLE('u')})`;
}

async function contextFor(db: Db, now: number): Promise<OpportunityContext> {
  return { now, ...(await readInsightSettings(db)) };
}

/** How many dentists in the group can receive marketing email now, and how many there are in the group at all. */
export async function previewEmailAudience(db: Db, segmentId: string | null, now: number): Promise<EmailAudienceResponse> {
  const audience = await audienceOfSegment(db, segmentId);
  const ctx = await contextFor(db, now);
  const totalSql = audience
    ? sql`${dentistRowsSql(ctx, { segmentFacts: true })} select count(*) as n from d where (${membershipSql({ builtinId: audience.builtinId, rule: audience.rule ?? ({ all: [] } as unknown as SegmentRule) }, ctx)})`
    : sql`select count(*) as n from users where role = 'user' and status = 'active'`;
  const [eligible, total] = await selectBatch(db, [sql`${recipientsCte(audience, ctx)} select count(*) as n from r`, totalSql]);
  return { eligible: num(eligible?.[0]?.n), total: num(total?.[0]?.n) };
}

// ---------------------------------------------------------------- numbers

const retryableSql = (campaignId: string): SQL =>
  sql`select count(*) as n from campaign_deliveries d where d.campaign_id = ${campaignId} and d.sent_at is null and d.failed_at is not null and d.attempts < ${EMAIL_MAX_ATTEMPTS}
    and d.user_id in (select u.id from users u where ${ELIGIBLE('u')})`;

/** The numbers of the email campaigns' deliveries: one grouped read for every email campaign (the list uses it). */
export const emailNumbersSql = (campaignId?: string): SQL =>
  sql`select d.campaign_id as campaign_id,
      count(d.sent_at) as sent,
      coalesce(sum(case when d.sent_at is null and d.failed_at is not null then 1 else 0 end), 0) as failed,
      coalesce(sum(case when d.sent_at is null and d.failed_at is null then 1 else 0 end), 0) as pending,
      coalesce(sum(case when d.sent_at is not null and u.marketing_opt_in = 0 and u.marketing_opt_in_at > d.sent_at and u.marketing_opt_in_at <= d.sent_at + ${EMAIL_STATS_WINDOW_DAYS * DAY_MS} then 1 else 0 end), 0) as unsubscribed_after,
      coalesce(sum(case when d.sent_at is not null and exists (
        select 1 from payment_requests p where p.user_id = d.user_id and p.status = 'approved' and p.decided_at > d.sent_at and p.decided_at <= d.sent_at + ${EMAIL_STATS_WINDOW_DAYS * DAY_MS}
      ) then 1 else 0 end), 0) as paid_7d
    from campaign_deliveries d join campaigns c on c.id = d.campaign_id and c.kind = 'email' left join users u on u.id = d.user_id
    ${campaignId === undefined ? sql`` : sql`where d.campaign_id = ${campaignId}`}
    group by d.campaign_id`;

export const emailNumbersFromRow = (r: Record<string, unknown> | undefined): EmailCampaignNumbers =>
  r
    ? { sent: num(r.sent), failed: num(r.failed), pending: num(r.pending), unsubscribedAfter: num(r.unsubscribed_after), paidWithin7d: num(r.paid_7d) }
    : { sent: 0, failed: 0, pending: 0, unsubscribedAfter: 0, paidWithin7d: 0 };

/** Everything the campaign's detail view shows. */
export async function getEmailStats(db: Db, campaign: { id: string; segmentId: string | null }, now: number): Promise<EmailStats> {
  const settings = await getEmailSettings(db);
  const audience = await audienceOfSegment(db, campaign.segmentId).catch(() => null);
  const ctx = await contextFor(db, now);
  const [numbers, eligible, remaining, used, retryable] = await selectBatch(db, [
    emailNumbersSql(campaign.id),
    sql`${recipientsCte(audience, ctx)} select count(*) as n from r`,
    sql`${recipientsCte(audience, ctx)} select count(*) as n from r where not exists (select 1 from campaign_deliveries y where y.campaign_id = ${campaign.id} and y.user_id = r.id)`,
    sentSinceSql(now),
    retryableSql(campaign.id),
  ]);
  const n = emailNumbersFromRow(numbers?.[0]);
  return {
    ...n,
    retryable: num(retryable?.[0]?.n),
    remaining: num(remaining?.[0]?.n),
    eligible: num(eligible?.[0]?.n),
    sentLast24h: num(used?.[0]?.n),
    dailyCeiling: settings.emailDailyCeiling,
  };
}

// ---------------------------------------------------------------- sending

export interface EmailSendDeps {
  db: Db;
  mailer: Mailer;
  config: Config;
  /** Injected clock (ms epoch). */
  now: () => number;
  /** How long one request may keep sending (the default is `EMAIL_BATCH_TIME_BUDGET_MS`; tests shorten it). */
  budgetMs?: number;
}

const errorCodeOf = (err: unknown): string => {
  const status = /\((\d{3})\)/.exec(err instanceof Error ? err.message : '')?.[1];
  return status ? `http_${status}` : 'send_failed';
};

interface Claimed {
  id: string;
  userId: string;
  email: string;
}

async function loadEmailCampaign(db: Db, id: string) {
  const [row] = await db.select().from(campaigns).where(eq(campaigns.id, id)).limit(1);
  if (!row) throw new ApiError(404, 'not_found', 'Campaign not found.');
  if (row.kind !== 'email') throw new ApiError(409, 'not_email', 'This is not an email campaign.');
  return row;
}

/**
 * Send the next batch of an email campaign (or retry failed ones). See the top of the file for the three steps. Safe to call at any
 * time, by anyone with `messaging.send`, from several places at once.
 */
export async function sendEmailBatch(deps: EmailSendDeps, ctx: AuditCtx, campaignId: string, opts: { retryFailed: boolean }): Promise<SendBatchResponse> {
  const { db, mailer, config } = deps;
  const startedAt = performance.now();
  const budget = deps.budgetMs ?? EMAIL_BATCH_TIME_BUDGET_MS;
  const token = crypto.randomUUID();

  // ---- 1. claim
  const prepared = await optimistic(async () => {
    const campaign = await loadEmailCampaign(db, campaignId);
    if (campaign.status !== 'active') throw new ApiError(409, 'campaign_not_active', 'Activate the campaign before sending it.');
    const settings = await getEmailSettings(db);
    if (!settings.emailEnabled) throw new ApiError(409, 'email_disabled', 'Email campaigns are switched off.');
    const content = emailContentSchema.safeParse(campaign.content);
    if (!content.success) throw new ApiError(409, 'content_invalid', 'The email is not complete. Edit it first.');
    const audience = await audienceOfSegment(db, campaign.segmentId);
    const octx = await contextFor(db, ctx.now);

    const ceilingLeft = sql`(${settings.emailDailyCeiling} - (${sentSinceSql(ctx.now)}))`;
    const limit = sql`max(0, min(${settings.emailBatchSize}, ${ceilingLeft}))`;
    const claim = opts.retryFailed
      ? sql`update campaign_deliveries set failed_at = null, error_code = null, attempts = attempts + 1, attempted_at = ${ctx.now}, claim_token = ${token}
          where id in (
            select d.id from campaign_deliveries d
            where d.campaign_id = ${campaignId} and d.sent_at is null and d.failed_at is not null and d.attempts < ${EMAIL_MAX_ATTEMPTS}
              and d.user_id in (select u.id from users u where ${ELIGIBLE('u')})
            order by d.failed_at, d.id limit ${limit})`
      : sql`${recipientsCte(audience, octx)}
          insert into campaign_deliveries (id, campaign_id, user_id, delivered_at, window_start, attempts, attempted_at, claim_token)
          select lower(hex(randomblob(16))), ${campaignId}, r.id, ${ctx.now}, 0, 1, ${ctx.now}, ${token} from r
          where not exists (select 1 from campaign_deliveries y where y.campaign_id = ${campaignId} and y.user_id = r.id)
          order by r.created_at, r.id limit ${limit}
          on conflict do nothing`;
    const items = [
      guardExists(db, sql`select 1 from campaigns where id = ${campaignId} and kind = 'email' and status = 'active'`),
      emailEnabledGuard(db),
      ...(campaign.segmentId ? [guardExists(db, sql`select 1 from segments where id = ${campaign.segmentId} and deleted_at is null`)] : []),
      db.run(claim),
      db.all(sql`select d.id as id, d.user_id as user_id, u.email as email from campaign_deliveries d join users u on u.id = d.user_id where d.claim_token = ${token} order by d.id`),
    ];
    let raw: unknown[];
    try {
      raw = (await db.batch(items as unknown as [BatchItem<'sqlite'>, ...BatchItem<'sqlite'>[]])) as unknown[];
    } catch (err) {
      if (isGuardFailure(err)) return RETRY;
      throw err;
    }
    const claimed: Claimed[] = rowsOfBatchEntry(raw[raw.length - 1]).map((r) => ({ id: String(r.id), userId: String(r.user_id), email: String(r.email) }));
    return { campaign, settings, content: content.data, claimed };
  });

  // ---- 2. send
  const { campaign, settings, content, claimed } = prepared;
  const sentIds: string[] = [];
  const failed: { id: string; code: string }[] = [];
  const unattempted: string[] = [];
  for (const row of claimed) {
    if (performance.now() - startedAt >= budget) {
      unattempted.push(row.id);
      continue;
    }
    try {
      await mailer.send(await buildMarketingMessage(config, settings, content, { id: row.userId, email: row.email }));
      sentIds.push(row.id);
    } catch (err) {
      failed.push({ id: row.id, code: errorCodeOf(err) });
    }
  }

  // ---- 3. record
  if (claimed.length > 0) {
    const at = deps.now();
    const writes: BatchItem<'sqlite'>[] = [
      ...sentIds.map((id) => db.run(sql`update campaign_deliveries set sent_at = ${at}, failed_at = null, error_code = null where id = ${id}`)),
      ...failed.map((f) => db.run(sql`update campaign_deliveries set failed_at = ${at}, error_code = ${f.code} where id = ${f.id}`)),
      // Not tried because the time ran out: a new claim goes back to "not tried" (the row is removed), a retry goes back to "failed".
      ...unattempted.flatMap((id) => [
        db.run(sql`delete from campaign_deliveries where id = ${id} and attempts = 1`),
        db.run(sql`update campaign_deliveries set failed_at = ${at}, error_code = 'deferred', attempts = attempts - 1 where id = ${id} and attempts > 1`),
      ]),
      auditStmt(db, ctx, opts.retryFailed ? 'campaign.retry_failed' : 'campaign.send_batch', { type: 'campaign', id: campaignId }, null, null, {
        name: campaign.name,
        claimed: claimed.length,
        sent: sentIds.length,
        failed: failed.length,
        deferred: unattempted.length,
      }),
    ];
    await db.batch(writes as unknown as [BatchItem<'sqlite'>, ...BatchItem<'sqlite'>[]]);
  }

  // ---- the numbers the console needs to decide whether to call again
  const audience = await audienceOfSegment(db, campaign.segmentId).catch(() => null);
  const octx = await contextFor(db, ctx.now);
  const [remaining, retryable, used] = await selectBatch(db, [
    sql`${recipientsCte(audience, octx)} select count(*) as n from r where not exists (select 1 from campaign_deliveries y where y.campaign_id = ${campaignId} and y.user_id = r.id)`,
    retryableSql(campaignId),
    sentSinceSql(ctx.now),
  ]);
  const sentLast24h = num(used?.[0]?.n);
  const left = opts.retryFailed ? num(retryable?.[0]?.n) : num(remaining?.[0]?.n);
  const stoppedBy: SendBatchResponse['stoppedBy'] =
    left > 0 && sentLast24h >= settings.emailDailyCeiling ? 'daily_ceiling' : sentIds.length === 0 && failed.length > 0 ? 'all_failed' : unattempted.length > 0 ? 'time_budget' : null;
  return { sent: sentIds.length, failed: failed.length, remaining: left, retryable: num(retryable?.[0]?.n), stoppedBy, sentLast24h };
}

// ---------------------------------------------------------------- "send a test to me"

/**
 * The saved email, sent to the signed-in staff member's OWN address only, marked [TEST]. Writes no delivery row and does not need the
 * global switch. With no mail service key the console mailer only writes it to the server log, and the answer says so (`delivered: false`).
 */
export async function sendEmailTest(deps: EmailSendDeps, ctx: AuditCtx, campaignId: string, staffId: string): Promise<EmailTestResponse> {
  const { db, mailer, config } = deps;
  const campaign = await loadEmailCampaign(db, campaignId);
  const content = emailContentSchema.safeParse(campaign.content);
  if (!content.success) throw new ApiError(409, 'content_invalid', 'The email is not complete. Edit it first.');
  const [staff] = await db.select({ id: users.id, email: users.email }).from(users).where(eq(users.id, staffId)).limit(1);
  if (!staff) throw new ApiError(404, 'not_found', 'Account not found.');
  const settings = await getEmailSettings(db);
  try {
    await mailer.send(await buildMarketingMessage(config, settings, content.data as EmailContent, staff, { test: true }));
  } catch {
    throw new ApiError(502, 'mail_failed', 'The mail service did not accept the test email.');
  }
  await db.batch([auditStmt(db, ctx, 'campaign.test_send', { type: 'campaign', id: campaignId }, null, null, { name: campaign.name })]);
  return { delivered: mailer.real === true, to: staff.email };
}
