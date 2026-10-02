import { and, eq, sql, type SQL } from 'drizzle-orm';
import {
  DEFAULT_CREDITS_SETTINGS,
  creditsSettingsSchema,
  isOpportunityId,
  type AnnouncementDto,
  type AnnouncementEventType,
  type OpportunityId,
} from '@casecapture/shared';
import type { Db } from '../db/client.js';
import { guard, isGuardFailure, rowsOfBatchEntry, type BatchItem } from '../db/atomic.js';
import { campaignDeliveries } from '../db/schema.js';
import { num } from '../db/sql.js';
import type { JsonCache } from './cache.js';
import { isLive, loadActiveCampaigns, type ActiveCampaign } from './campaigns.js';
import type { OpportunityContext } from './insightOpportunities.js';
import { builtinFlagsFromRow, factsFromRow, factsSql, matches } from './segmentSql.js';
import { syncBalanceStmt } from './quota.js';

/**
 * DELIVERY OF CAMPAIGNS, WITHOUT A SCHEDULED JOB
 * ==============================================
 * A dentist's app calls POST /v1/sync regularly. `deliverAnnouncements` runs inside it:
 *   1. The live campaigns come from the cache (KV on Cloudflare, 60 s; a campaign write deletes it). With NONE live this function
 *      costs no database call at all.
 *   2. Otherwise ONE batched read (a single D1 call) gets: the credits setting as stored (the gift price), this dentist's facts (the
 *      same definitions as Insights, see segmentSql.ts), the campaigns they already have, and the campaigns that are already full.
 *   3. For each live campaign the dentist matches and does not have yet, ONE guarded batch (a second D1 call) writes the delivery
 *      row and, for a gift, the wallet row. It ends with a select, so the answer (which campaigns the dentist now has) needs no
 *      third call.
 * The response carries the messages the dentist has and has not dismissed. Because this runs BEFORE the licence is signed, a gift is
 * already in the wallet (and in the licence) of the same response.
 *
 * THE GIFT BATCH (everything is decided inside the database, in one atomic unit)
 *   guard   the credits setting is still exactly the text we read (the price per case cannot have moved)      [gifts only]
 *   insert  campaign_deliveries (id made now) ... select from campaigns where status 'active', started, not ended, and the dentist
 *           is an active 'user', and the number of deliveries is below max_recipients; ON CONFLICT DO NOTHING (one per dentist)
 *   insert  wallet_ledger 'bonus' reason 'campaign:<id>' ... select from campaigns where THE DELIVERY ROW WITH THE ID MADE NOW EXISTS
 *           (so only the batch that really wrote the delivery pays, however many devices sync at once); the amount is read from the
 *           campaign row inside the database (gift_credits x price per case)
 *   update  users.wallet_balance from the ledger
 *   select  this dentist's deliveries (the answer)
 * A guard that trips (the owner changed the price a moment ago) rolls everything back; the whole flow runs again (`ATTEMPTS`).
 */

const ATTEMPTS = 3;

/** What the sync already knows from the settings it loaded for the quota step (no extra read). */
export interface DeliveryContext {
  trialCases: number;
  pricePerCase: number;
  levelTiers: readonly { id: string; minCases: number }[] | null;
}

interface DeliveryRow {
  campaignId: string;
  dismissed: boolean;
  gifted: boolean;
  deliveredAt: number;
}

const toDto = (c: ActiveCampaign, d: DeliveryRow): AnnouncementDto => {
  const { content } = c;
  return {
    id: c.id,
    display: content.display,
    title: { en: content.titleEn, ar: content.titleAr },
    body: { en: content.bodyEn, ar: content.bodyAr },
    cta: content.cta
      ? {
          kind: content.cta.kind,
          ...(content.cta.labelEn && content.cta.labelAr ? { label: { en: content.cta.labelEn, ar: content.cta.labelAr } } : {}),
          ...(content.cta.kind === 'link' && content.cta.url ? { url: content.cta.url } : {}),
        }
      : null,
    dismissible: content.dismissible,
    gift: c.kind === 'gift' && d.gifted ? { credits: c.giftCredits } : null,
    deliveredAt: d.deliveredAt,
  };
};

/** The price per case out of the credits setting exactly as stored (null when the wallet is switched off or unusable). */
function giftPrice(rawCredits: unknown): number {
  let value: unknown = rawCredits;
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value);
    } catch {
      value = undefined;
    }
  }
  const merged = typeof value === 'object' && value !== null && !Array.isArray(value) ? { ...DEFAULT_CREDITS_SETTINGS, ...value } : DEFAULT_CREDITS_SETTINGS;
  const parsed = creditsSettingsSchema.safeParse(merged);
  const credits = parsed.success ? parsed.data : DEFAULT_CREDITS_SETTINGS;
  return credits.enabled ? credits.pricePerCase : 0;
}

/** Does this dentist belong to the campaign's segment? (Everyone when it has none.) */
function inSegment(c: ActiveCampaign, row: Record<string, unknown>, facts: ReturnType<typeof factsFromRow>): boolean {
  if (!c.segment) return true;
  if (c.segment.builtinId) {
    const id = c.segment.builtinId;
    return isOpportunityId(id) ? builtinFlagsFromRow(row)[id as OpportunityId] : false;
  }
  if (!c.segment.rule) return false;
  try {
    return matches(c.segment.rule, facts);
  } catch {
    // A rule that no longer validates (should be impossible) matches nobody rather than everybody.
    return false;
  }
}

const deliveriesOf = (rows: Record<string, unknown>[]): Map<string, DeliveryRow> =>
  new Map(
    rows.map((r) => [
      String(r.campaign_id),
      { campaignId: String(r.campaign_id), dismissed: r.dismissed_at !== null && r.dismissed_at !== undefined, gifted: r.gifted_at !== null && r.gifted_at !== undefined, deliveredAt: num(r.delivered_at) },
    ]),
  );

const DELIVERIES_SQL = (userId: string) =>
  sql`select d.campaign_id as campaign_id, d.dismissed_at as dismissed_at, d.gifted_at as gifted_at, d.delivered_at as delivered_at
    from campaign_deliveries d where d.user_id = ${userId} and d.campaign_id in (select id from campaigns where status = 'active')`;

/**
 * The messages for this dentist's sync response (see the top of the file). `now` is the request time. Never throws for a
 * campaign problem: a broken delivery must not break the sync, so the caller treats a failure as "no announcements".
 */
export async function deliverAnnouncements(db: Db, cache: JsonCache, userId: string, dctx: DeliveryContext, now: number): Promise<AnnouncementDto[]> {
  const live = (await loadActiveCampaigns(db, cache, now)).filter((c) => isLive(c, now));
  if (live.length === 0) return [];
  const ctx: OpportunityContext = { now, trialCases: dctx.trialCases, pricePerCase: dctx.pricePerCase, levelTiers: dctx.levelTiers };

  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const raw = (await db.batch([
      db.all(sql`select value from app_settings where key = 'credits'`),
      db.all(factsSql(userId, ctx)),
      db.all(DELIVERIES_SQL(userId)),
      db.all(sql`select c.id as id from campaigns c where c.status = 'active' and c.max_recipients is not null and (select count(*) from campaign_deliveries x where x.campaign_id = c.id) >= c.max_recipients`),
    ] as unknown as [BatchItem<'sqlite'>, ...BatchItem<'sqlite'>[]])) as unknown as unknown[];
    const [creditsRows, factRows, deliveryRows, fullRows] = raw.map(rowsOfBatchEntry) as [Record<string, unknown>[], Record<string, unknown>[], Record<string, unknown>[], Record<string, unknown>[]];

    const factRow = factRows[0];
    // Not an active dentist (a suspended or staff account): no messages, nothing written.
    if (!factRow) return [];
    const facts = factsFromRow(factRow);
    const rawCredits = creditsRows[0]?.value ?? null;
    const price = giftPrice(rawCredits);
    const full = new Set(fullRows.map((r) => String(r.id)));
    let delivered = deliveriesOf(deliveryRows);

    const todo = live.filter((c) => {
      if (delivered.has(c.id) || full.has(c.id)) return false;
      if (c.kind === 'gift' && (price <= 0 || c.giftCredits < 1)) return false;
      return inSegment(c, factRow, facts);
    });

    if (todo.length > 0) {
      const gifts = todo.some((c) => c.kind === 'gift');
      const items: BatchItem<'sqlite'>[] = [];
      // The price we read is still the stored one (otherwise the owner changed it a moment ago: start again).
      if (gifts) items.push(guard(db, sql`(select value from app_settings where key = 'credits') is ${typeof rawCredits === 'string' ? rawCredits : null}`));
      for (const c of todo) {
        const deliveryId = crypto.randomUUID();
        const isGift = c.kind === 'gift';
        items.push(
          db.run(sql`insert into campaign_deliveries (id, campaign_id, user_id, delivered_at, gifted_at, gift_amount)
            select ${deliveryId}, c.id, ${userId}, ${now}, ${isGift ? now : null}, ${isGift ? sql`c.gift_credits * ${price}` : sql`0`}
            from campaigns c
            where c.id = ${c.id} and c.status = 'active' and c.starts_at <= ${now} and (c.ends_at is null or c.ends_at > ${now})
              and exists (select 1 from users where id = ${userId} and status = 'active' and role = 'user')
              and (c.max_recipients is null or (select count(*) from campaign_deliveries x where x.campaign_id = c.id) < c.max_recipients)
            on conflict do nothing`),
        );
        if (isGift) {
          items.push(
            db.run(sql`insert into wallet_ledger (id, user_id, kind, amount, reason, created_at)
              select ${crypto.randomUUID()}, ${userId}, 'bonus', c.gift_credits * ${price}, ${`campaign:${c.id}`}, ${now}
              from campaigns c
              where c.id = ${c.id} and c.kind = 'gift' and c.gift_credits > 0 and exists (select 1 from campaign_deliveries d where d.id = ${deliveryId})
              on conflict do nothing`),
          );
        }
      }
      if (gifts) items.push(syncBalanceStmt(db, userId));
      items.push(db.all(DELIVERIES_SQL(userId)) as unknown as BatchItem<'sqlite'>);

      let results: unknown[];
      try {
        results = (await db.batch(items as [BatchItem<'sqlite'>, ...BatchItem<'sqlite'>[]])) as unknown as unknown[];
      } catch (err) {
        if (isGuardFailure(err)) continue;
        throw err;
      }
      delivered = deliveriesOf(rowsOfBatchEntry(results[results.length - 1]));
    }

    return live.flatMap((c) => {
      const d = delivered.get(c.id);
      return d && !d.dismissed ? [toDto(c, d)] : [];
    });
  }
  // The price kept moving for three tries in a row: give no message this time; the next sync tries again.
  return [];
}

// ---------------------------------------------------------------- seen / clicked / dismissed

const EVENT_COLUMN: Record<AnnouncementEventType, 'seenAt' | 'clickedAt' | 'dismissedAt'> = { seen: 'seenAt', clicked: 'clickedAt', dismissed: 'dismissedAt' };

/**
 * Record that the dentist saw / clicked / dismissed a message. ONE conditional write: the first time wins (`coalesce`), a repeat
 * changes nothing. Clicking or dismissing also counts as seeing it. Returns false when the dentist was never given this campaign
 * (the caller answers 404, the same as for an id that does not exist).
 */
export async function recordAnnouncementEvent(db: Db, userId: string, campaignId: string, type: AnnouncementEventType, now: number): Promise<boolean> {
  const at = new Date(now);
  const column = EVENT_COLUMN[type];
  const set: Partial<Record<'seenAt' | 'clickedAt' | 'dismissedAt', SQL>> = { seenAt: sql`coalesce(${campaignDeliveries.seenAt}, ${at.getTime()})` };
  if (column !== 'seenAt') set[column] = sql`coalesce(${campaignDeliveries[column]}, ${at.getTime()})`;
  const updated = await db
    .update(campaignDeliveries)
    .set(set)
    .where(and(eq(campaignDeliveries.campaignId, campaignId), eq(campaignDeliveries.userId, userId)))
    .returning({ id: campaignDeliveries.id });
  return updated.length > 0;
}
