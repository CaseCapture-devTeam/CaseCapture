import { and, desc, eq, sql } from 'drizzle-orm';
import {
  ACTIVE_CAMPAIGNS_CACHE_KEY,
  ACTIVE_CAMPAIGNS_CACHE_SECONDS,
  NAME_MAX,
  campaignContentSchema,
  campaignProblems,
  emailContentSchema,
  giftCostPiasters,
  isWhatsappOnlyBuiltin,
  type CampaignContent,
  type CampaignCreateInput,
  type EmailCampaignNumbers,
  type CampaignDto,
  type CampaignKind,
  type CampaignPatchInput,
  type CampaignStats,
  type CampaignStatus,
  type CampaignsResponse,
  type EmailCampaignCreateInput,
  type EmailCampaignPatchInput,
  type EmailContent,
  type InAppCampaignKind,
  type SegmentRule,
  type StaffRole,
} from '@casecapture/shared';
import type { Db } from '../db/client.js';
import { guardExists, optimistic, queryRows, RETRY, runAtomic, selectBatch, type BatchItem } from '../db/atomic.js';
import { emailEnabledGuard, emailNumbersFromRow, emailNumbersSql, getEmailSettings } from './emailCampaigns.js';
import { num } from '../db/sql.js';
import { campaigns, segments } from '../db/schema.js';
import { ApiError } from '../lib/errors.js';
import { auditStmt, type AuditCtx } from './audit.js';
import type { JsonCache } from './cache.js';
import { getCreditsSettings } from './consoleSettings.js';

/**
 * Campaigns (in-app announcements and gifts). Every write is ONE guarded batch with its audit row, and forgets the cached list of
 * live campaigns (`ACTIVE_CAMPAIGNS_CACHE_KEY`) so the next sync sees the change at once.
 * Who may do what: `messaging.send` (checked by the route) may write announcements; anything that can give money away (a gift
 * campaign: create, edit, activate, duplicate) needs the OWNER role, checked here as well.
 */

type CampaignRow = typeof campaigns.$inferSelect;
type SegmentRow = typeof segments.$inferSelect;

export interface CampaignActor {
  id: string;
  role: StaffRole;
}

function requireOwnerForGift(actor: CampaignActor, kind: string): void {
  if (kind === 'gift' && actor.role !== 'owner') throw new ApiError(403, 'owner_required', 'Only the owner can create or change a gift campaign.');
}

export async function invalidateActiveCampaigns(cache: JsonCache): Promise<void> {
  await cache.delete(ACTIVE_CAMPAIGNS_CACHE_KEY).catch(() => undefined);
}

const EMPTY_STATS: CampaignStats = { delivered: 0, seen: 0, clicked: 0, dismissed: 0, gifted: 0, giftTotal: 0 };

export function toCampaignDto(
  row: CampaignRow,
  segment: Pick<SegmentRow, 'id' | 'name' | 'builtinId'> | null,
  stats: CampaignStats = EMPTY_STATS,
  email?: EmailCampaignNumbers,
): CampaignDto {
  return {
    id: row.id,
    kind: row.kind as CampaignKind,
    name: row.name,
    status: row.status as CampaignStatus,
    segment: segment ? { id: segment.id, name: segment.name, builtinId: segment.builtinId } : null,
    content: row.content as CampaignContent | EmailContent,
    giftCredits: row.giftCredits,
    maxRecipients: row.maxRecipients,
    startsAt: row.startsAt.toISOString(),
    endsAt: row.endsAt ? row.endsAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    stats,
    ...(row.kind === 'email' ? { email: email ?? emailNumbersFromRow(undefined) } : {}),
  };
}

// ---------------------------------------------------------------- the live list (read on every sync)

/** What a sync needs to know about one live campaign. Kept small: it is cached as JSON. */
export interface ActiveCampaign {
  id: string;
  kind: CampaignKind;
  content: CampaignContent;
  giftCredits: number;
  maxRecipients: number | null;
  startsAt: number;
  endsAt: number | null;
  /** Null = everyone. `builtinId` set = one of the Insights groups; otherwise `rule` is the saved rule. */
  segment: { builtinId: string | null; rule: SegmentRule | null } | null;
  /** Set for the hidden campaign of an Autopilot rule (kind 'autopilot'): what the rule row adds. `giftCredits` above is then the rule's. */
  autopilot: { key: string; cooldownDays: number; monthlyGiftCap: number | null } | null;
}

/**
 * The campaigns with status 'active' that have not ended yet (cached 60 s; any campaign write deletes the cache).
 * Their start/end times are compared with `now` by the CALLER on every use, so a campaign that starts or ends inside the cache
 * window is still handled at the right moment. A cache hit costs no database call at all (the cache is KV on Cloudflare).
 */
export async function loadActiveCampaigns(db: Db, cache: JsonCache, now: number): Promise<ActiveCampaign[]> {
  const hit = await cache.get(ACTIVE_CAMPAIGNS_CACHE_KEY).catch(() => null);
  if (hit) {
    try {
      const parsed = JSON.parse(hit) as unknown;
      if (Array.isArray(parsed)) return parsed as ActiveCampaign[];
    } catch {
      /* a damaged copy is reloaded below */
    }
  }
  const rows = await queryRows<Record<string, unknown>>(
    db,
    sql`select c.id as id, c.kind as kind, c.content as content, c.gift_credits as gift_credits, c.max_recipients as max_recipients,
        c.starts_at as starts_at, c.ends_at as ends_at, s.id as segment_id, s.builtin_id as builtin_id, s.rule as rule,
        r.key as rule_key, r.builtin_id as rule_builtin, r.audience_rule as rule_audience, r.gift_credits as rule_gift, r.cooldown_days as rule_cooldown, r.monthly_gift_cap as rule_cap
      from campaigns c left join segments s on s.id = c.segment_id left join automation_rules r on r.campaign_id = c.id and c.kind = 'autopilot'
      where c.status = 'active' and c.kind in ('announcement', 'gift', 'autopilot') and (c.ends_at is null or c.ends_at > ${now}) and (c.segment_id is null or s.deleted_at is null)
        and (c.kind <> 'autopilot' or r.enabled = 1)
      order by c.starts_at desc, c.id`,
  );
  const list: ActiveCampaign[] = rows.map((r) => {
    const autopilot = r.rule_key ? { key: String(r.rule_key), cooldownDays: num(r.rule_cooldown), monthlyGiftCap: r.rule_cap === null || r.rule_cap === undefined ? null : num(r.rule_cap) } : null;
    return {
      id: String(r.id),
      kind: String(r.kind) as CampaignKind,
      content: parseJson<CampaignContent>(r.content),
      giftCredits: autopilot ? num(r.rule_gift) : num(r.gift_credits),
      maxRecipients: r.max_recipients === null || r.max_recipients === undefined ? null : num(r.max_recipients),
      startsAt: num(r.starts_at),
      endsAt: r.ends_at === null || r.ends_at === undefined ? null : num(r.ends_at),
      segment: autopilot
        ? { builtinId: r.rule_builtin ? String(r.rule_builtin) : null, rule: r.rule_builtin ? null : parseJson<SegmentRule>(r.rule_audience) }
        : r.segment_id
          ? { builtinId: r.builtin_id ? String(r.builtin_id) : null, rule: r.builtin_id ? null : parseJson<SegmentRule>(r.rule) }
          : null,
      autopilot,
    };
  });
  await cache.put(ACTIVE_CAMPAIGNS_CACHE_KEY, JSON.stringify(list), ACTIVE_CAMPAIGNS_CACHE_SECONDS).catch(() => undefined);
  return list;
}

function parseJson<T>(raw: unknown): T {
  return (typeof raw === 'string' ? JSON.parse(raw) : raw) as T;
}

/** Live right now: started and not ended. */
export const isLive = (c: Pick<ActiveCampaign, 'startsAt' | 'endsAt'>, now: number): boolean => c.startsAt <= now && (c.endsAt === null || now < c.endsAt);

// ---------------------------------------------------------------- reading (console)

const statsFromRow = (r: Record<string, unknown> | undefined): CampaignStats =>
  r
    ? { delivered: num(r.delivered), seen: num(r.seen), clicked: num(r.clicked), dismissed: num(r.dismissed), gifted: num(r.gifted), giftTotal: num(r.gift_total) }
    : EMPTY_STATS;

export interface CampaignListFilter {
  status?: CampaignStatus | 'all';
  kind?: CampaignKind;
}

export async function listCampaigns(db: Db, filter: CampaignListFilter = {}): Promise<CampaignsResponse> {
  const conditions = [];
  if (filter.status && filter.status !== 'all') conditions.push(eq(campaigns.status, filter.status));
  // The console's list is for campaigns somebody wrote: an Autopilot rule's hidden campaign and a WhatsApp list's row are not shown here.
  if (filter.kind) conditions.push(eq(campaigns.kind, filter.kind));
  else conditions.push(sql`${campaigns.kind} in ('announcement', 'gift', 'email')`);
  const rows = await db
    .select({ campaign: campaigns, segment: { id: segments.id, name: segments.name, builtinId: segments.builtinId } })
    .from(campaigns)
    .leftJoin(segments, eq(segments.id, campaigns.segmentId))
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(desc(campaigns.createdAt), desc(campaigns.id));
  const wantsEmail = rows.some((r) => r.campaign.kind === 'email');
  const [stats, emailRows] = await selectBatch(db, [
    sql`select campaign_id, count(*) as delivered, count(seen_at) as seen, count(clicked_at) as clicked, count(dismissed_at) as dismissed,
        count(gifted_at) as gifted, coalesce(sum(gift_amount), 0) as gift_total
      from campaign_deliveries group by campaign_id`,
    ...(wantsEmail ? [emailNumbersSql()] : []),
  ]);
  const byCampaign = new Map((stats ?? []).map((r) => [String(r.campaign_id), r]));
  const emailByCampaign = new Map((emailRows ?? []).map((r) => [String(r.campaign_id), r]));
  const { pricePerCase } = await getCreditsSettings(db);
  return {
    items: rows.map((r) => toCampaignDto(r.campaign, r.segment?.id ? r.segment : null, statsFromRow(byCampaign.get(r.campaign.id)), emailNumbersFromRow(emailByCampaign.get(r.campaign.id)))),
    pricePerCase,
  };
}

export async function getCampaign(db: Db, id: string): Promise<CampaignDto> {
  const [row] = await db
    .select({ campaign: campaigns, segment: { id: segments.id, name: segments.name, builtinId: segments.builtinId } })
    .from(campaigns)
    .leftJoin(segments, eq(segments.id, campaigns.segmentId))
    .where(eq(campaigns.id, id))
    .limit(1);
  if (!row) throw new ApiError(404, 'not_found', 'Campaign not found.');
  const isEmail = row.campaign.kind === 'email';
  const [stats, emailRows] = await selectBatch(db, [
    sql`select count(*) as delivered, count(seen_at) as seen, count(clicked_at) as clicked, count(dismissed_at) as dismissed,
        count(gifted_at) as gifted, coalesce(sum(gift_amount), 0) as gift_total from campaign_deliveries where campaign_id = ${id}`,
    ...(isEmail ? [emailNumbersSql(id)] : []),
  ]);
  return toCampaignDto(row.campaign, row.segment?.id ? row.segment : null, statsFromRow(stats?.[0]), isEmail ? emailNumbersFromRow(emailRows?.[0]) : undefined);
}

// ---------------------------------------------------------------- writing

async function assertSegmentUsable(db: Db, segmentId: string | null, kind: string = 'announcement'): Promise<void> {
  if (segmentId === null) return;
  const [row] = await db.select({ id: segments.id, builtinId: segments.builtinId }).from(segments).where(and(eq(segments.id, segmentId), sql`${segments.deletedAt} is null`)).limit(1);
  if (!row) throw new ApiError(422, 'validation_failed', 'Some fields are invalid.', [{ path: 'segmentId', code: 'segment_invalid' }]);
  // Dentists who do not open the app cannot be reached by a message inside it: those groups are WhatsApp lists only. (An email reaches them.)
  if (kind !== 'email' && isWhatsappOnlyBuiltin(row.builtinId)) throw new ApiError(422, 'validation_failed', 'Some fields are invalid.', [{ path: 'segmentId', code: 'segment_whatsapp_only' }]);
}

const segmentStillUsable = (db: Db, segmentId: string | null): BatchItem<'sqlite'>[] =>
  segmentId === null ? [] : [guardExists(db, sql`select 1 from ${segments} where ${segments.id} = ${segmentId} and ${segments.deletedAt} is null`)];

function problemsToError(problems: { path: string; code: string }[]): ApiError {
  return new ApiError(422, 'validation_failed', 'Some fields are invalid.', problems);
}

/** The most a campaign can pay out, for the audit trail ("who gave away how much"). */
async function giftMeta(db: Db, row: Pick<CampaignRow, 'kind' | 'giftCredits' | 'maxRecipients'>): Promise<Record<string, unknown>> {
  if (row.kind !== 'gift') return { kind: row.kind };
  const { pricePerCase } = await getCreditsSettings(db);
  return { kind: 'gift', giftCredits: row.giftCredits, maxRecipients: row.maxRecipients, pricePerCase, maxCost: giftCostPiasters(row.giftCredits, row.maxRecipients ?? 0, pricePerCase) };
}

export async function createCampaign(db: Db, cache: JsonCache, ctx: AuditCtx, actor: CampaignActor, input: CampaignCreateInput | EmailCampaignCreateInput): Promise<CampaignDto> {
  requireOwnerForGift(actor, input.kind);
  await assertSegmentUsable(db, input.segmentId, input.kind);
  const id = crypto.randomUUID();
  const email = input.kind === 'email';
  const full = email ? null : (input as CampaignCreateInput);
  const startsAt = full?.startsAt ? new Date(full.startsAt) : new Date(ctx.now);
  const row = {
    id,
    kind: input.kind,
    name: input.name,
    status: 'draft',
    segmentId: input.segmentId,
    content: input.content,
    giftCredits: full?.giftCredits ?? 0,
    maxRecipients: full?.maxRecipients ?? null,
    startsAt,
    endsAt: full?.endsAt ? new Date(full.endsAt) : null,
    createdBy: actor.id,
    createdAt: new Date(ctx.now),
    updatedAt: new Date(ctx.now),
  };
  const meta = await giftMeta(db, row);
  const done = await runAtomic(db, [
    ...segmentStillUsable(db, input.segmentId),
    db.insert(campaigns).values(row),
    auditStmt(db, ctx, 'campaign.create', { type: 'campaign', id }, null, { name: row.name, status: 'draft', segmentId: row.segmentId }, meta),
  ]);
  if (!done) throw new ApiError(409, 'segment_changed', 'The segment was deleted a moment ago. Pick another one.');
  await invalidateActiveCampaigns(cache);
  return getCampaign(db, id);
}

/** Edit a draft or paused campaign. An active one must be paused first, so what dentists see never changes under them mid-air. */
/** The kind of a campaign (404 when missing): the route picks the right request schema with it. */
export async function campaignKindOf(db: Db, id: string): Promise<CampaignKind> {
  return (await requireRow(db, id)).kind as CampaignKind;
}

export async function updateCampaign(
  db: Db,
  cache: JsonCache,
  ctx: AuditCtx,
  actor: CampaignActor,
  id: string,
  patch: CampaignPatchInput | EmailCampaignPatchInput,
): Promise<CampaignDto> {
  await optimistic(async () => {
    const before = await requireRow(db, id);
    requireOwnerForGift(actor, before.kind);
    if (before.status !== 'draft' && before.status !== 'paused') throw new ApiError(409, 'campaign_not_editable', 'Pause the campaign before editing it.');
    // Each kind has its own request shape (the route chose the schema from the stored kind). A field of another kind is a mistake.
    const inApp = patch as CampaignPatchInput;
    if (before.kind === 'email' && ('giftCredits' in patch || 'maxRecipients' in patch || 'startsAt' in patch || 'endsAt' in patch)) {
      throw problemsToError([{ path: 'giftCredits', code: 'gift_not_allowed' }]);
    }
    if (patch.segmentId !== undefined) await assertSegmentUsable(db, patch.segmentId, before.kind);

    const next = {
      name: patch.name ?? before.name,
      segmentId: patch.segmentId === undefined ? before.segmentId : patch.segmentId,
      content: patch.content ?? (before.content as CampaignContent | EmailContent),
      giftCredits: inApp.giftCredits ?? before.giftCredits,
      maxRecipients: inApp.maxRecipients === undefined ? before.maxRecipients : inApp.maxRecipients,
      startsAt: inApp.startsAt === undefined ? before.startsAt : inApp.startsAt ? new Date(inApp.startsAt) : new Date(ctx.now),
      endsAt: inApp.endsAt === undefined ? before.endsAt : inApp.endsAt ? new Date(inApp.endsAt) : null,
    };
    if (before.kind === 'email') {
      if (!emailContentSchema.safeParse(next.content).success) throw problemsToError([{ path: 'content', code: 'content_invalid' }]);
    } else {
      const problems = campaignProblems({
        kind: before.kind as InAppCampaignKind,
        giftCredits: next.giftCredits,
        maxRecipients: next.maxRecipients,
        startsAt: next.startsAt.toISOString(),
        endsAt: next.endsAt ? next.endsAt.toISOString() : null,
      });
      if (problems.length > 0) throw problemsToError(problems);
      const content = campaignContentSchema.safeParse(next.content);
      if (!content.success) throw problemsToError([{ path: 'content', code: 'content_invalid' }]);
    }

    const meta = await giftMeta(db, { kind: before.kind, giftCredits: next.giftCredits, maxRecipients: next.maxRecipients });
    const done = await runAtomic(db, [
      guardExists(db, sql`select 1 from ${campaigns} where ${campaigns.id} = ${id} and ${campaigns.status} = ${before.status} and ${campaigns.updatedAt} = ${before.updatedAt.getTime()}`),
      ...segmentStillUsable(db, next.segmentId),
      db.update(campaigns).set({ ...next, updatedAt: new Date(ctx.now) }).where(eq(campaigns.id, id)),
      auditStmt(
        db,
        ctx,
        'campaign.update',
        { type: 'campaign', id },
        { name: before.name, segmentId: before.segmentId, giftCredits: before.giftCredits, maxRecipients: before.maxRecipients, content: before.content },
        { name: next.name, segmentId: next.segmentId, giftCredits: next.giftCredits, maxRecipients: next.maxRecipients, content: next.content },
        meta,
      ),
    ]);
    return done ? true : RETRY;
  });
  await invalidateActiveCampaigns(cache);
  return getCampaign(db, id);
}

async function requireRow(db: Db, id: string): Promise<CampaignRow> {
  const [row] = await db.select().from(campaigns).where(eq(campaigns.id, id)).limit(1);
  if (!row) throw new ApiError(404, 'not_found', 'Campaign not found.');
  return row;
}

type Transition = 'activate' | 'pause' | 'end';
const FROM: Record<Transition, CampaignStatus[]> = { activate: ['draft', 'paused'], pause: ['active'], end: ['draft', 'active', 'paused'] };
const TO: Record<Transition, CampaignStatus> = { activate: 'active', pause: 'paused', end: 'ended' };

/** activate / pause / end: a conditional update ("still in the status we read") in one batch with its audit row. */
export async function changeCampaignStatus(db: Db, cache: JsonCache, ctx: AuditCtx, actor: CampaignActor, id: string, action: Transition): Promise<CampaignDto> {
  await optimistic(async () => {
    const before = await requireRow(db, id);
    // Giving money away is the owner's decision; pausing or ending one is always allowed to whoever runs messaging.
    if (action === 'activate') requireOwnerForGift(actor, before.kind);
    if (!FROM[action].includes(before.status as CampaignStatus)) {
      throw new ApiError(409, 'invalid_status', `A ${before.status} campaign cannot be ${TO[action] === 'active' ? 'activated' : TO[action]}.`);
    }
    let startsAt = before.startsAt;
    if (action === 'activate') {
      if (before.endsAt && before.endsAt.getTime() <= ctx.now) throw problemsToError([{ path: 'endsAt', code: 'end_in_past' }]);
      await assertSegmentUsable(db, before.segmentId, before.kind);
      if (before.kind === 'email') {
        // Email is switched off until the owner has a domain and a mail key: a draft can be written, nothing can go live.
        if (!(await getEmailSettings(db)).emailEnabled) throw new ApiError(409, 'email_disabled', 'Email campaigns are switched off.');
        if (!emailContentSchema.safeParse(before.content).success) throw problemsToError([{ path: 'content', code: 'content_invalid' }]);
      }
      if (before.kind === 'gift') {
        const credits = await getCreditsSettings(db);
        if (!credits.enabled || credits.pricePerCase <= 0) throw new ApiError(409, 'credits_disabled', 'Turn the wallet on in Settings before giving credits.');
        if (before.maxRecipients === null || before.giftCredits < 1) throw problemsToError([{ path: 'maxRecipients', code: 'cap_required' }]);
      }
      // "Start now": a start in the past becomes now, so the report says when it really went live.
      if (startsAt.getTime() < ctx.now) startsAt = new Date(ctx.now);
    }
    const meta = await giftMeta(db, before);
    const done = await runAtomic(db, [
      guardExists(db, sql`select 1 from ${campaigns} where ${campaigns.id} = ${id} and ${campaigns.status} = ${before.status}`),
      ...(action === 'activate' && before.kind === 'email' ? [emailEnabledGuard(db)] : []),
      ...(action === 'activate' ? segmentStillUsable(db, before.segmentId) : []),
      db.update(campaigns).set({ status: TO[action], startsAt, updatedAt: new Date(ctx.now) }).where(eq(campaigns.id, id)),
      auditStmt(db, ctx, `campaign.${action}`, { type: 'campaign', id }, { status: before.status }, { status: TO[action] }, { name: before.name, ...meta }),
    ]);
    return done ? true : RETRY;
  });
  await invalidateActiveCampaigns(cache);
  return getCampaign(db, id);
}

/** A new DRAFT with the same content, segment and settings (nothing about deliveries is copied). A gift copy needs the owner too. */
export async function duplicateCampaign(db: Db, cache: JsonCache, ctx: AuditCtx, actor: CampaignActor, id: string): Promise<CampaignDto> {
  const source = await requireRow(db, id);
  requireOwnerForGift(actor, source.kind);
  const copyId = crypto.randomUUID();
  const suffix = ' (copy)';
  const name = source.name.length + suffix.length > NAME_MAX ? source.name.slice(0, NAME_MAX - suffix.length) + suffix : source.name + suffix;
  await assertSegmentUsable(db, source.segmentId, source.kind);
  const meta = await giftMeta(db, source);
  const done = await runAtomic(db, [
    ...segmentStillUsable(db, source.segmentId),
    db.insert(campaigns).values({
      id: copyId,
      kind: source.kind,
      name,
      status: 'draft',
      segmentId: source.segmentId,
      content: source.content,
      giftCredits: source.giftCredits,
      maxRecipients: source.maxRecipients,
      startsAt: new Date(ctx.now),
      endsAt: null,
      createdBy: actor.id,
      createdAt: new Date(ctx.now),
      updatedAt: new Date(ctx.now),
    }),
    auditStmt(db, ctx, 'campaign.duplicate', { type: 'campaign', id: copyId }, null, { name, status: 'draft' }, { copiedFrom: id, ...meta }),
  ]);
  if (!done) throw new ApiError(409, 'segment_changed', 'The segment was deleted a moment ago. Pick another one.');
  await invalidateActiveCampaigns(cache);
  return getCampaign(db, copyId);
}
