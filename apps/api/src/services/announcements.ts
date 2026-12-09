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
import { DAY_MS, ownerMonthStart } from '../lib/billingMath.js';
import type { JsonCache } from './cache.js';
import { parseMessagingSettings } from './autopilot.js';
import { isLive, loadActiveCampaigns, type ActiveCampaign } from './campaigns.js';
import type { OpportunityContext } from './insightOpportunities.js';
import { builtinFlagsFromRow, factsFromRow, factsSql, matches } from './segmentSql.js';
import { syncBalanceStmt } from './quota.js';

/**
 * DELIVERY OF CAMPAIGNS AND AUTOPILOT RULES, WITHOUT A SCHEDULED JOB
 * ==================================================================
 * A dentist's app calls POST /v1/sync regularly. `deliverAnnouncements` runs inside it:
 *   1. The live campaigns come from the cache (KV on Cloudflare, 60 s; a campaign or rule write deletes it). An enabled Autopilot rule is
 *      just a live campaign (its hidden 'autopilot' campaign), so it costs exactly what a campaign costs. With NONE live this function
 *      costs no database call at all.
 *   2. Otherwise ONE batched read (a single D1 call) gets: the credits and messaging settings as stored, this dentist's facts (the same
 *      definitions as Insights, see segmentSql.ts), their recent deliveries (every campaign and rule: needed for the frequency cap) and the
 *      campaigns that are already full.
 *   3. For each live campaign or rule the dentist matches and may get now, ONE guarded batch (a second D1 call) writes the delivery row
 *      and, for a gift, the wallet row. It ends with a select, so the answer needs no third call.
 * Because this runs BEFORE the licence is signed, a gift is already in the wallet (and in the licence) of the same response.
 *
 * WHO MAY GET WHAT, AND WHEN (decided in JavaScript to keep the batch small, then decided AGAIN inside the database, atomically)
 *   - A campaign is delivered once per dentist. An Autopilot rule is delivered again once its cooldown has passed since the last delivery
 *     (a rule with a gift only once ever: the gift is once per dentist). A disabled rule is not in the live list at all.
 *   - FREQUENCY CAP: within `frequencyHours` (default 24) a dentist gets at most `maxPopups` new pop-ups (default 1) and `maxBanners` new
 *     banners (default 1), counted over ALL campaigns and rules from the dentist's own delivery rows. A message that is already
 *     delivered keeps showing until closed; the cap only limits NEW ones. Gifts go first, then campaigns, then Autopilot.
 *   - A gift pays only while the campaign / rule is live, the dentist is an active 'user', the campaign is under its cap (max_recipients)
 *     or the rule under its monthly cap of gifts, and nobody else's batch took the last place (the counts are inside the SQL).
 *
 * THE DELIVERY BATCH (everything is decided inside the database, in one atomic unit)
 *   guard   the credits setting is still exactly the text we read (the price per case cannot have moved)      [gifts only]
 *   insert  campaign_deliveries (id made now) ... select from campaigns (left join the rule) where it is live, the dentist is an active
 *           'user', the campaign / monthly cap has room, the cooldown has passed, and the frequency cap has room; ON CONFLICT DO NOTHING
 *   insert  wallet_ledger 'bonus' reason 'campaign:<id>' ... where THE DELIVERY ROW WITH THE ID MADE NOW EXISTS (only the batch that really
 *           wrote it pays, however many devices sync at once); the amount is read inside the database (credits x price per case)
 *   update  users.wallet_balance from the ledger
 *   select  this dentist's deliveries (the answer)
 * A guard that trips (the owner changed the price a moment ago) rolls everything back; the whole flow runs again (`ATTEMPTS`).
 */

const ATTEMPTS = 3;
/** Longest frequency window the setting allows (7 days): the recent-deliveries read always covers it. */
const MAX_WINDOW_MS = 168 * 3_600_000;

/** What the sync already knows from the settings it loaded for the quota step (no extra read). */
export interface DeliveryContext {
  trialCases: number;
  pricePerCase: number;
  levelTiers: readonly { id: string; minCases: number }[] | null;
  /** The owner has "invite a colleague" switched on (a rule whose button is "invite" is skipped otherwise). */
  referralsEnabled: boolean;
}

interface DeliveryRow {
  campaignId: string;
  dismissed: boolean;
  gifted: boolean;
  deliveredAt: number;
  display: 'banner' | 'popup' | null;
  kind: string;
}

const isGiftCampaign = (c: ActiveCampaign): boolean => (c.kind === 'gift' || c.kind === 'autopilot') && c.giftCredits > 0;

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
    gift: isGiftCampaign(c) && d.gifted ? { credits: c.giftCredits } : null,
    deliveredAt: d.deliveredAt,
  };
};

/** The price per case out of the credits setting exactly as stored (0 when the wallet is switched off or unusable). */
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

/** Every delivery row of this dentist, newest first per campaign (an Autopilot rule can have several: one per cooldown window). */
const rowsOf = (rows: Record<string, unknown>[]): DeliveryRow[] =>
  rows.map((r) => ({
    campaignId: String(r.campaign_id),
    dismissed: r.dismissed_at !== null && r.dismissed_at !== undefined,
    gifted: r.gifted_at !== null && r.gifted_at !== undefined,
    deliveredAt: num(r.delivered_at),
    display: r.display === 'popup' ? 'popup' : r.display === 'banner' ? 'banner' : null,
    kind: String(r.kind ?? ''),
  }));

/** The newest delivery of each campaign. */
function latestByCampaign(rows: readonly DeliveryRow[]): Map<string, DeliveryRow> {
  const out = new Map<string, DeliveryRow>();
  for (const r of rows) {
    const cur = out.get(r.campaignId);
    if (!cur || r.deliveredAt > cur.deliveredAt) out.set(r.campaignId, r);
  }
  return out;
}

const DELIVERY_KINDS = sql`('announcement', 'gift', 'autopilot')`;

/** The dentist's deliveries that matter: those of live campaigns (any age) and anything delivered within the longest frequency window. */
const DELIVERIES_SQL = (userId: string, since: number): SQL =>
  sql`select d.campaign_id as campaign_id, d.dismissed_at as dismissed_at, d.gifted_at as gifted_at, d.delivered_at as delivered_at, c.kind as kind,
      json_extract(c.content, '$.display') as display
    from campaign_deliveries d join campaigns c on c.id = d.campaign_id
    where d.user_id = ${userId} and c.kind in ${DELIVERY_KINDS} and (c.status = 'active' or d.delivered_at >= ${since})`;

/** Priority when the frequency cap leaves room for only some: gifts first, then campaigns, then Autopilot rules; the newest first inside each. */
const PRIORITY: Record<string, number> = { gift: 0, announcement: 1, autopilot: 2 };

/**
 * The messages for this dentist's sync response (see the top of the file). `now` is the request time. A failure here must not break the
 * sync: the caller treats it as "no announcements".
 */
export async function deliverAnnouncements(db: Db, cache: JsonCache, userId: string, dctx: DeliveryContext, now: number): Promise<AnnouncementDto[]> {
  const live = (await loadActiveCampaigns(db, cache, now)).filter((c) => isLive(c, now));
  if (live.length === 0) return [];
  const ctx: OpportunityContext = { now, trialCases: dctx.trialCases, pricePerCase: dctx.pricePerCase, levelTiers: dctx.levelTiers };

  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const raw = (await db.batch([
      db.all(sql`select key, value from app_settings where key in ('credits', 'messaging')`),
      db.all(factsSql(userId, ctx)),
      db.all(DELIVERIES_SQL(userId, now - MAX_WINDOW_MS)),
      db.all(sql`select c.id as id from campaigns c where c.status = 'active' and c.max_recipients is not null and (select count(*) from campaign_deliveries x where x.campaign_id = c.id) >= c.max_recipients`),
    ] as unknown as [BatchItem<'sqlite'>, ...BatchItem<'sqlite'>[]])) as unknown as unknown[];
    const [settingRows, factRows, deliveryRows, fullRows] = raw.map(rowsOfBatchEntry) as [Record<string, unknown>[], Record<string, unknown>[], Record<string, unknown>[], Record<string, unknown>[]];

    const factRow = factRows[0];
    // Not an active dentist (a suspended or staff account): no messages, nothing written.
    if (!factRow) return [];
    const facts = factsFromRow(factRow);
    const rawCredits = settingRows.find((r) => r.key === 'credits')?.value ?? null;
    const limits = parseMessagingSettings(settingRows.find((r) => r.key === 'messaging')?.value);
    const price = giftPrice(rawCredits);
    const full = new Set(fullRows.map((r) => String(r.id)));
    let history = rowsOf(deliveryRows);
    let latest = latestByCampaign(history);

    // The frequency cap: new messages this dentist already got inside the window, by how they show.
    const windowMs = limits.frequencyHours * 3_600_000;
    const recent = history.filter((r) => r.deliveredAt > now - windowMs);
    const slots = { popup: limits.maxPopups - recent.filter((r) => r.display === 'popup').length, banner: limits.maxBanners - recent.filter((r) => r.display === 'banner').length };

    const eligible = live
      .filter((c) => {
        const mine = latest.get(c.id);
        if (full.has(c.id)) return false;
        if (c.autopilot) {
          if (c.content.cta?.kind === 'invite' && !dctx.referralsEnabled) return false;
          // A rule comes again after its cooldown; a rule with a gift only once ever (the gift is once per dentist).
          if (mine && (isGiftCampaign(c) || mine.deliveredAt > now - c.autopilot.cooldownDays * DAY_MS)) return false;
        } else if (mine) return false;
        if (isGiftCampaign(c) && (price <= 0 || c.giftCredits < 1)) return false;
        return inSegment(c, factRow, facts);
      })
      .sort((a, b) => (PRIORITY[a.kind] ?? 9) - (PRIORITY[b.kind] ?? 9) || b.startsAt - a.startsAt);

    const todo = eligible.filter((c) => {
      if (slots[c.content.display] <= 0) return false;
      slots[c.content.display] -= 1;
      return true;
    });

    if (todo.length > 0) {
      const gifts = todo.some(isGiftCampaign);
      const items: BatchItem<'sqlite'>[] = [];
      // The price we read is still the stored one (otherwise the owner changed it a moment ago: start again).
      if (gifts) items.push(guard(db, sql`(select value from app_settings where key = 'credits') is ${typeof rawCredits === 'string' ? rawCredits : null}`));
      for (const c of todo) {
        const deliveryId = crypto.randomUUID();
        const cooldownMs = (c.autopilot?.cooldownDays ?? 0) * DAY_MS;
        const windowStart = cooldownMs > 0 ? Math.floor(now / cooldownMs) * cooldownMs : 0;
        const capFor = c.content.display === 'popup' ? limits.maxPopups : limits.maxBanners;
        items.push(
          db.run(sql`insert into campaign_deliveries (id, campaign_id, user_id, delivered_at, gifted_at, gift_amount, window_start)
            select ${deliveryId}, c.id, ${userId}, ${now},
              case when coalesce(r.gift_credits, c.gift_credits) > 0 then ${now} end,
              coalesce(r.gift_credits, c.gift_credits) * ${price}, ${windowStart}
            from campaigns c left join automation_rules r on r.campaign_id = c.id and c.kind = 'autopilot'
            where c.id = ${c.id} and c.status = 'active' and c.starts_at <= ${now} and (c.ends_at is null or c.ends_at > ${now})
              and (c.kind <> 'autopilot' or r.enabled = 1)
              and exists (select 1 from users where id = ${userId} and status = 'active' and role = 'user')
              and (c.max_recipients is null or (select count(*) from campaign_deliveries x where x.campaign_id = c.id) < c.max_recipients)
              and (r.id is null or not exists (
                select 1 from campaign_deliveries y where y.campaign_id = c.id and y.user_id = ${userId}
                  and (r.gift_credits > 0 or y.delivered_at > ${now} - r.cooldown_days * ${DAY_MS})))
              and (r.id is null or r.gift_credits = 0 or r.monthly_gift_cap is null
                or (select count(*) from campaign_deliveries g where g.campaign_id = c.id and g.gifted_at >= ${ownerMonthStart(now)}) < r.monthly_gift_cap)
              and (select count(*) from campaign_deliveries z join campaigns k on k.id = z.campaign_id
                    where z.user_id = ${userId} and z.delivered_at > ${now - windowMs} and k.kind in ${DELIVERY_KINDS}
                      and json_extract(k.content, '$.display') = ${c.content.display}) < ${capFor}
            on conflict do nothing`),
        );
        if (isGiftCampaign(c)) {
          items.push(
            db.run(sql`insert into wallet_ledger (id, user_id, kind, amount, reason, created_at)
              select ${crypto.randomUUID()}, ${userId}, 'bonus', coalesce(r.gift_credits, c.gift_credits) * ${price}, ${`campaign:${c.id}`}, ${now}
              from campaigns c left join automation_rules r on r.campaign_id = c.id and c.kind = 'autopilot'
              where c.id = ${c.id} and coalesce(r.gift_credits, c.gift_credits) > 0 and exists (select 1 from campaign_deliveries d where d.id = ${deliveryId})
              on conflict do nothing`),
          );
        }
      }
      if (gifts) items.push(syncBalanceStmt(db, userId));
      items.push(db.all(DELIVERIES_SQL(userId, now - MAX_WINDOW_MS)) as unknown as BatchItem<'sqlite'>);

      let results: unknown[];
      try {
        results = (await db.batch(items as [BatchItem<'sqlite'>, ...BatchItem<'sqlite'>[]])) as unknown as unknown[];
      } catch (err) {
        if (isGuardFailure(err)) continue;
        throw err;
      }
      history = rowsOf(rowsOfBatchEntry(results[results.length - 1]));
      latest = latestByCampaign(history);
    }

    return live.flatMap((c) => {
      const d = latest.get(c.id);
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
 * changes nothing. Clicking or dismissing also counts as seeing it. It applies to the dentist's NEWEST delivery of that campaign (an
 * Autopilot rule can have one per cooldown window). Returns false when the dentist was never given this campaign (the caller answers 404,
 * the same as for an id that does not exist).
 */
export async function recordAnnouncementEvent(db: Db, userId: string, campaignId: string, type: AnnouncementEventType, now: number): Promise<boolean> {
  const at = new Date(now);
  const column = EVENT_COLUMN[type];
  const set: Partial<Record<'seenAt' | 'clickedAt' | 'dismissedAt', SQL>> = { seenAt: sql`coalesce(${campaignDeliveries.seenAt}, ${at.getTime()})` };
  if (column !== 'seenAt') set[column] = sql`coalesce(${campaignDeliveries[column]}, ${at.getTime()})`;
  const updated = await db
    .update(campaignDeliveries)
    .set(set)
    .where(
      and(
        eq(campaignDeliveries.campaignId, campaignId),
        eq(campaignDeliveries.userId, userId),
        sql`${campaignDeliveries.deliveredAt} = (select max(y.delivered_at) from campaign_deliveries y where y.campaign_id = ${campaignId} and y.user_id = ${userId})`,
        // WhatsApp lists keep their marks in the same table; a dentist never has an id for those, and they never count as a delivery.
        sql`${campaignDeliveries.campaignId} in (select id from campaigns where kind in ('announcement', 'gift', 'autopilot'))`,
      ),
    )
    .returning({ id: campaignDeliveries.id });
  return updated.length > 0;
}
