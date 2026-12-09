import { localDay } from '@casecapture/shared';
import { timeZoneValueSql, zoneFromValue } from './timeZone.js';
import { and, eq, sql } from 'drizzle-orm';
import {
  DEFAULT_WHATSAPP_TEMPLATES,
  type SegmentRule,
  type WhatsappContactResponse,
  type WhatsappItemDto,
  type WhatsappListResponse,
  type WhatsappTemplateInput,
  type WhatsappVars,
} from '@casecapture/shared';
import type { Db } from '../db/client.js';
import { queryRows, rowsOfBatchEntry, selectBatch, type BatchItem } from '../db/atomic.js';
import { num } from '../db/sql.js';
import { campaigns, users } from '../db/schema.js';
import { DAY_MS } from '../lib/billingMath.js';
import { decodeOffsetCursor, encodeOffsetCursor } from '../lib/cursor.js';
import { ApiError } from '../lib/errors.js';
import { readInsightSettings } from './adminInsights.js';
import { auditStmt, type AuditCtx } from './audit.js';
import { getMessagingSettings } from './autopilot.js';
import { dentistRowsSql, type OpportunityContext } from './insightOpportunities.js';
import { getLiveSegment } from './segments.js';
import { membershipSql } from './segmentSql.js';

/**
 * WHATSAPP OUTREACH LISTS
 * =======================
 * A list is a segment (built-in or saved) seen as people to message by hand. There is no WhatsApp API and nothing is sent automatically:
 * staff tap a button that opens WhatsApp with a message already written, then mark the dentist as contacted.
 *   - Each segment has at most one hidden campaign row of kind 'whatsapp' (unique per segment) that holds the list's message templates; the
 *     "contacted" marks are `campaign_deliveries` rows of that campaign (`contacted_at`, `contacted_by`). The first mark stays, so two
 *     staff members cannot both claim a dentist, and marking twice changes nothing.
 *   - A dentist with `users.no_whatsapp` set is never listed and cannot be marked.
 *   - The message language is the list's (the server does not know which language a dentist uses in the app).
 *   - Phone numbers are only sent to people who may open the Users page (the route checks `users.view` as well as `messaging.send`).
 */

export interface WhatsappDeps {
  /** Public address of the web app (for the {{inviteLink}} variable). */
  appUrl: string;
}

const TITLE_RE = /^(dr\.?|doctor|د\.?|دكتور|دكتورة)\s+/i;

/** "Dr Mona Ali" -> "Mona", "د. منى علي" -> "منى". */
export function firstNameOf(name: string): string {
  const clean = name.trim().replace(TITLE_RE, '');
  return clean.split(/\s+/)[0] ?? '';
}

/** A day in the WhatsApp message, as the DENTIST's calendar shows it (their own time zone, summer time included). */
const dateOf = (ms: number, tz: unknown): string => localDay(ms, zoneFromValue(tz));

interface ListCampaign {
  id: string;
  content: { templateEn?: string; templateAr?: string; language?: string } | null;
}

async function findListCampaign(db: Db, segmentId: string): Promise<ListCampaign | null> {
  const [row] = await db.select({ id: campaigns.id, content: campaigns.content }).from(campaigns).where(and(eq(campaigns.kind, 'whatsapp'), eq(campaigns.segmentId, segmentId))).limit(1);
  return row ? { id: row.id, content: (row.content as ListCampaign['content']) ?? null } : null;
}

/** The list's template: the one the owner saved, or a sensible default for this group. */
function templateOf(builtinId: string | null, saved: ListCampaign['content']): WhatsappListResponse['template'] & { saved: boolean } {
  const base = DEFAULT_WHATSAPP_TEMPLATES[builtinId ?? ''] ?? DEFAULT_WHATSAPP_TEMPLATES.generic!;
  const has = !!saved && typeof saved.templateEn === 'string' && typeof saved.templateAr === 'string';
  return {
    templateEn: has ? saved!.templateEn! : base.en,
    templateAr: has ? saved!.templateAr! : base.ar,
    language: saved?.language === 'en' ? 'en' : 'ar',
    saved: has,
  };
}

export interface WhatsappListQuery {
  segmentId: string;
  filter: 'all' | 'not_contacted';
  cursor?: string;
  limit?: number;
}

/** The dentists of a segment to message by hand, with their phone number and what the template says for each. */
export async function getWhatsappList(db: Db, deps: WhatsappDeps, q: WhatsappListQuery, now: number): Promise<WhatsappListResponse> {
  const segment = await getLiveSegment(db, q.segmentId);
  const list = await findListCampaign(db, segment.id);
  const settings = await getMessagingSettings(db);
  const ctx: OpportunityContext = { now, ...(await readInsightSettings(db)) };
  const member = membershipSql({ builtinId: segment.builtinId, rule: segment.rule as SegmentRule }, ctx);
  const limit = Math.min(Math.max(q.limit ?? 25, 1), 100);
  const offset = decodeOffsetCursor(q.cursor);
  const listId = list?.id ?? null;
  const recentSince = now - settings.whatsappRecentDays * DAY_MS;
  const recentOn = settings.whatsappRecentDays > 0;
  const notContacted = q.filter === 'not_contacted' ? sql`and lc.contacted_at is null` : sql``;

  const from = sql`${dentistRowsSql(ctx, { segmentFacts: true })}
    select d.id as id, u.name as name, u.phone as phone, u.main_specialty as specialty, u.governorate as governorate, u.referral_code as referral_code,
      d.last_active_at as last_active_at, d.wallet_cases as cases_left, d.plan_end_at as plan_end_at, ${timeZoneValueSql(sql.raw('d.id'))} as tz,
      lc.contacted_at as list_contacted_at, lc.contacted_by as list_by,
      (select n.name from users n where n.id = lc.contacted_by) as list_by_name,
      (select x.contacted_at from campaign_deliveries x where x.user_id = d.id and x.contacted_at is not null and x.campaign_id is not ${listId}
        and ${recentOn ? sql`x.contacted_at >= ${recentSince}` : sql`0`} order by x.contacted_at desc limit 1) as recent_at,
      (select k.name from campaign_deliveries x join campaigns k on k.id = x.campaign_id where x.user_id = d.id and x.contacted_at is not null and x.campaign_id is not ${listId}
        and ${recentOn ? sql`x.contacted_at >= ${recentSince}` : sql`0`} order by x.contacted_at desc limit 1) as recent_list
    from d join users u on u.id = d.id
    left join campaign_deliveries lc on lc.campaign_id = ${listId} and lc.user_id = d.id and lc.contacted_at is not null
    where (${member}) and u.no_whatsapp = 0 and u.phone <> '' ${notContacted}`;
  const [totals, page] = await selectBatch(db, [
    sql`select count(*) as n from (${from})`,
    sql`select * from (${from}) order by name collate nocase, id limit ${limit + 1} offset ${offset}`,
  ]);
  const total = num(totals?.[0]?.n);

  const tpl = templateOf(segment.builtinId, list?.content ?? null);
  const base = deps.appUrl.replace(/\/+$/, '');
  const iso = (v: unknown) => (v === null || v === undefined ? null : new Date(num(v)).toISOString());
  const items: WhatsappItemDto[] = (page ?? []).slice(0, limit).map((r) => {
    const vars: WhatsappVars = {
      name: String(r.name ?? ''),
      firstName: firstNameOf(String(r.name ?? '')),
      casesLeft: String(num(r.cases_left)),
      planEnds: r.plan_end_at === null || r.plan_end_at === undefined ? '' : dateOf(num(r.plan_end_at), r.tz),
      inviteLink: `${base}/register${r.referral_code ? `?ref=${String(r.referral_code)}` : ''}`,
    };
    return {
      userId: String(r.id),
      name: String(r.name ?? ''),
      phone: String(r.phone ?? ''),
      specialty: r.specialty ? String(r.specialty) : null,
      governorate: r.governorate ? String(r.governorate) : null,
      lastActiveAt: iso(r.last_active_at),
      vars,
      contacted: r.list_contacted_at === null || r.list_contacted_at === undefined ? null : { at: iso(r.list_contacted_at)!, by: r.list_by ? { id: String(r.list_by), name: String(r.list_by_name ?? '') } : null },
      recent: r.recent_at === null || r.recent_at === undefined ? null : { at: iso(r.recent_at)!, list: String(r.recent_list ?? '') },
    };
  });
  return {
    segment: { id: segment.id, name: segment.name, builtinId: segment.builtinId },
    template: { templateEn: tpl.templateEn, templateAr: tpl.templateAr, language: tpl.language },
    templateSaved: tpl.saved,
    items,
    total,
    nextCursor: (page?.length ?? 0) > limit ? encodeOffsetCursor(offset + limit) : null,
    recentDays: settings.whatsappRecentDays,
  };
}

/** The statement that creates the segment's list row when it does not exist yet (a race leaves exactly one: the partial unique index). */
function ensureListStmt(db: Db, segment: { id: string; name: string }, content: unknown, now: number): BatchItem<'sqlite'> {
  return db.run(sql`insert into campaigns (id, kind, name, status, segment_id, content, gift_credits, starts_at, created_at, updated_at)
    select ${crypto.randomUUID()}, 'whatsapp', ${segment.name.slice(0, 80)}, 'active', ${segment.id}, ${JSON.stringify(content)}, 0, ${now}, ${now}, ${now}
    where not exists (select 1 from campaigns where kind = 'whatsapp' and segment_id = ${segment.id})
    on conflict do nothing`);
}

/** Save the list's message templates (and its language). */
export async function saveWhatsappTemplate(db: Db, ctx: AuditCtx, segmentId: string, input: WhatsappTemplateInput): Promise<WhatsappListResponse['template']> {
  const segment = await getLiveSegment(db, segmentId);
  const before = (await findListCampaign(db, segmentId))?.content ?? null;
  await db.batch([
    ensureListStmt(db, segment, input, ctx.now),
    db.run(sql`update campaigns set content = ${JSON.stringify(input)}, updated_at = ${ctx.now} where kind = 'whatsapp' and segment_id = ${segmentId}`),
    auditStmt(db, ctx, 'whatsapp.template', { type: 'segment', id: segmentId }, before, input, { name: segment.name }),
  ] as [BatchItem<'sqlite'>, ...BatchItem<'sqlite'>[]]);
  return input;
}

/**
 * Mark a dentist as contacted from this list. ONE batch: the list row (if new), the mark (an upsert: the FIRST mark stays), the audit row
 * (written only by the batch that really made the mark) and a select of the stored mark. Refuses a dentist who is not an active dentist
 * with a phone number, has asked not to be contacted on WhatsApp, or is not in the list now.
 */
export async function markContacted(db: Db, ctx: AuditCtx, segmentId: string, userId: string): Promise<WhatsappContactResponse> {
  const segment = await getLiveSegment(db, segmentId);
  const [dentist] = await db.select({ id: users.id, role: users.role, status: users.status, noWhatsapp: users.noWhatsapp, phone: users.phone }).from(users).where(eq(users.id, userId)).limit(1);
  if (!dentist || dentist.role !== 'user' || dentist.status !== 'active' || !dentist.phone) throw new ApiError(404, 'not_found', 'Dentist not found.');
  if (dentist.noWhatsapp) throw new ApiError(409, 'whatsapp_blocked', 'This dentist asked not to be contacted on WhatsApp.');
  const octx: OpportunityContext = { now: ctx.now, ...(await readInsightSettings(db)) };
  const inList = await queryRows<{ n: unknown }>(db, sql`${dentistRowsSql(octx, { segmentFacts: true, userId })} select count(*) as n from d where ${membershipSql({ builtinId: segment.builtinId, rule: segment.rule as SegmentRule }, octx)}`);
  if (num(inList[0]?.n) === 0) throw new ApiError(409, 'not_in_list', 'This dentist is not in this list any more.');

  const listId = sql`(select id from campaigns where kind = 'whatsapp' and segment_id = ${segmentId})`;
  const raw = (await db.batch([
    ensureListStmt(db, segment, {}, ctx.now),
    db.run(sql`insert into campaign_deliveries (id, campaign_id, user_id, delivered_at, contacted_at, contacted_by, window_start)
      select ${crypto.randomUUID()}, c.id, ${userId}, ${ctx.now}, ${ctx.now}, ${ctx.actorId}, 0
      from campaigns c
      where c.id = ${listId} and exists (select 1 from users where id = ${userId} and role = 'user' and status = 'active' and no_whatsapp = 0)
      on conflict (campaign_id, user_id, window_start) do update set
        contacted_at = coalesce(campaign_deliveries.contacted_at, excluded.contacted_at),
        contacted_by = case when campaign_deliveries.contacted_at is null then excluded.contacted_by else campaign_deliveries.contacted_by end`),
    db.run(sql`insert into admin_audit_log (id, actor_id, action, target_type, target_id, before, after, data, ip, user_agent, created_at)
      select ${crypto.randomUUID()}, ${ctx.actorId}, 'whatsapp.contacted', 'user', ${userId}, null, null, ${JSON.stringify({ list: segment.name, segmentId })}, ${ctx.ip ?? null}, ${ctx.userAgent ?? null}, ${ctx.now}
      where exists (select 1 from campaign_deliveries where campaign_id = ${listId} and user_id = ${userId} and contacted_at = ${ctx.now} and contacted_by is ${ctx.actorId})`),
    db.all(sql`select x.contacted_at as at, x.contacted_by as by, (select n.name from users n where n.id = x.contacted_by) as by_name
      from campaign_deliveries x where x.campaign_id = ${listId} and x.user_id = ${userId} and x.window_start = 0`),
  ] as unknown as [BatchItem<'sqlite'>, ...BatchItem<'sqlite'>[]])) as unknown[];
  const row = rowsOfBatchEntry(raw[raw.length - 1])[0];
  if (!row || row.at === null || row.at === undefined) throw new ApiError(409, 'whatsapp_blocked', 'This dentist can not be marked now.');
  const at = num(row.at);
  const by = row.by ? { id: String(row.by), name: String(row.by_name ?? '') } : null;
  return { contacted: { at: new Date(at).toISOString(), by }, created: at === ctx.now && by?.id === ctx.actorId };
}
