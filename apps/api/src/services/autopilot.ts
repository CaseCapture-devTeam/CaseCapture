import { and, eq, sql } from 'drizzle-orm';
import {
  AUTOPILOT_KEYS,
  AUTOPILOT_TEMPLATES,
  DEFAULT_MESSAGING_SETTINGS,
  MESSAGING_SETTINGS_KEY,
  WHATSAPP_ONLY_BUILTINS,
  autopilotProblems,
  campaignContentSchema,
  giftCostPiasters,
  isAutopilotKey,
  messagingSettingsSchema,
  type AutopilotKey,
  type AutopilotPatchInput,
  type AutopilotResponse,
  type AutopilotRuleDto,
  type CampaignContent,
  type CampaignStats,
  type MessagingSettings,
  type OpportunityId,
  type SegmentRule,
  type StaffRole,
} from '@casecapture/shared';
import type { Db } from '../db/client.js';
import { guard, guardExists, optimistic, queryRows, RETRY, runAtomic, selectBatch, type BatchItem } from '../db/atomic.js';
import { num } from '../db/sql.js';
import { automationRules, campaigns } from '../db/schema.js';
import { DAY_MS } from '../lib/billingMath.js';
import { ApiError } from '../lib/errors.js';
import { readInsightSettings } from './adminInsights.js';
import { auditStmt, type AuditCtx } from './audit.js';
import type { JsonCache } from './cache.js';
import { invalidateActiveCampaigns } from './campaigns.js';
import { getCreditsSettings, getEngagementSettings, setSettingStmt } from './consoleSettings.js';
import { opportunityCountsSql, type OpportunityContext } from './insightOpportunities.js';
import { countRuleSql } from './segmentSql.js';
import { getSetting } from './settings.js';

/**
 * AUTOPILOT
 * =========
 * A rule is a row of `automation_rules` plus a HIDDEN campaign row (kind 'autopilot') it delivers through. The campaign row is what makes
 * everything else work unchanged: the sync reads the live list from the same cache, deliveries land in `campaign_deliveries`, the dentist's
 * seen / clicked / dismissed events and the gift's wallet row (`campaign:<campaign id>`, once per dentist ever) all key on it.
 *   - rule enabled  <=>  campaign 'active' (and started); rule off  <=>  campaign 'paused'. They change together in one batch.
 *   - the rule row holds what a campaign row cannot: cooldown, gift credits (a campaign row of this kind must have 0), the monthly gift cap,
 *     and the audience (a built-in group id, or a small rule as JSON).
 * The rules are created on first use (`ensureAutopilotRules`, idempotent), because on Cloudflare only SQL migrations run, not code seeds.
 */

type RuleRow = typeof automationRules.$inferSelect;


/**
 * The `messaging` settings row holds two groups side by side: the frequency limits (here) and the email settings (emailCampaigns.ts).
 * Each reader picks only its own keys, and each writer keeps the other group's keys as they are.
 */
export function messagingRowObject(raw: unknown): Record<string, unknown> {
  let value: unknown = raw;
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value);
    } catch {
      value = undefined;
    }
  }
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? { ...(value as Record<string, unknown>) } : {};
}

const LIMIT_KEYS = Object.keys(messagingSettingsSchema.shape);

const pick = (source: Record<string, unknown>, keys: readonly string[]): Record<string, unknown> => Object.fromEntries(keys.filter((k) => k in source).map((k) => [k, source[k]]));

/** The messaging limits as stored (falls back to the defaults for anything missing or malformed). Pure: the sync parses the raw text it already read. */
export function parseMessagingSettings(raw: unknown): MessagingSettings {
  const parsed = messagingSettingsSchema.safeParse({ ...DEFAULT_MESSAGING_SETTINGS, ...pick(messagingRowObject(raw), LIMIT_KEYS) });
  return parsed.success ? parsed.data : DEFAULT_MESSAGING_SETTINGS;
}

export async function getMessagingSettings(db: Db): Promise<MessagingSettings> {
  return parseMessagingSettings(await getSetting(db, MESSAGING_SETTINGS_KEY));
}

/**
 * Read-modify-write of the `messaging` row, safe against another save of the other group at the same moment: the batch starts with a guard
 * ("the row is still exactly as read"), and the whole step runs again when the guard trips.
 */
export async function writeMessagingRow(
  db: Db,
  now: number,
  build: (current: Record<string, unknown>) => { next: Record<string, unknown>; audit: BatchItem<'sqlite'> },
): Promise<void> {
  await optimistic(async () => {
    const rows = await queryRows<{ value: string }>(db, sql`select value from app_settings where key = ${MESSAGING_SETTINGS_KEY}`);
    const text = rows[0]?.value ?? null;
    const { next, audit } = build(messagingRowObject(text));
    const done = await runAtomic(db, [guard(db, sql`(select value from app_settings where key = ${MESSAGING_SETTINGS_KEY}) is ${text}`), setSettingStmt(db, MESSAGING_SETTINGS_KEY, next, now), audit]);
    return done ? true : RETRY;
  });
}

export async function updateMessagingSettings(db: Db, ctx: AuditCtx, input: MessagingSettings): Promise<MessagingSettings> {
  await writeMessagingRow(db, ctx.now, (current) => ({
    // The email settings stored in the same row are kept exactly as they are.
    next: { ...current, ...input },
    audit: auditStmt(db, ctx, 'messaging.settings', { type: 'settings', id: MESSAGING_SETTINGS_KEY }, parseMessagingSettings(current), input),
  }));
  return input;
}

// ---------------------------------------------------------------- creating the rules

/** Make sure every template has its rule and hidden campaign. A re-run (or a race) changes nothing. */
export async function ensureAutopilotRules(db: Db, now: number): Promise<void> {
  const have = new Set((await queryRows<{ key: string }>(db, sql`select key from automation_rules`)).map((r) => r.key));
  const missing = AUTOPILOT_KEYS.filter((k) => !have.has(k));
  if (missing.length === 0) return;
  const items: BatchItem<'sqlite'>[] = [];
  for (const key of missing) {
    const t = AUTOPILOT_TEMPLATES[key];
    const campaignId = crypto.randomUUID();
    // The campaign is written only while the rule does not exist yet, so two requests at once leave exactly one pair.
    items.push(
      db.run(sql`insert into campaigns (id, kind, name, status, segment_id, content, gift_credits, starts_at, created_at, updated_at)
        select ${campaignId}, 'autopilot', ${`Autopilot: ${key}`}, 'paused', null, ${JSON.stringify(t.content)}, 0, ${now}, ${now}, ${now}
        where not exists (select 1 from automation_rules where key = ${key})`),
      db.run(sql`insert into automation_rules (id, key, enabled, builtin_id, kind, content, gift_credits, cooldown_days, audience_rule, monthly_gift_cap, campaign_id, created_at, updated_at)
        select ${crypto.randomUUID()}, ${key}, 0, ${t.audience.builtinId ?? null}, 'announcement', ${JSON.stringify(t.content)}, 0, ${t.cooldownDays}, ${t.audience.rule ? JSON.stringify(t.audience.rule) : null}, null, ${campaignId}, ${now}, ${now}
        where exists (select 1 from campaigns where id = ${campaignId})
        on conflict do nothing`),
    );
  }
  await runAtomic(db, items);
}

// ---------------------------------------------------------------- reading

const parseJson = <T>(raw: unknown): T => (typeof raw === 'string' ? (JSON.parse(raw) as T) : (raw as T));
const EMPTY_STATS: CampaignStats = { delivered: 0, seen: 0, clicked: 0, dismissed: 0, gifted: 0, giftTotal: 0 };

function sameContent(a: CampaignContent, b: CampaignContent): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

export function toRuleDto(row: RuleRow, audienceCount: number, stats: CampaignStats): AutopilotRuleDto {
  const key = row.key as AutopilotKey;
  const template = AUTOPILOT_TEMPLATES[key];
  const content = row.content as CampaignContent;
  return {
    key,
    enabled: row.enabled,
    builtinId: (row.builtinId as OpportunityId | null) ?? null,
    content,
    cooldownDays: row.cooldownDays,
    giftCredits: row.giftCredits,
    monthlyGiftCap: row.monthlyGiftCap,
    needsInvites: content.cta?.kind === 'invite',
    audienceCount,
    stats,
    isDefault: !!template && sameContent(content, template.content) && row.cooldownDays === template.cooldownDays && row.giftCredits === 0 && row.monthlyGiftCap === null,
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** The rules with their audience size now and what they did in the last 30 days. */
export async function listAutopilot(db: Db, now: number): Promise<AutopilotResponse> {
  await ensureAutopilotRules(db, now);
  const rows = await db.select().from(automationRules);
  const ordered = AUTOPILOT_KEYS.map((k) => rows.find((r) => r.key === k)).filter((r): r is RuleRow => !!r);
  const ctx: OpportunityContext = { now, ...(await readInsightSettings(db)) };
  const ruleBased = ordered.filter((r) => !r.builtinId);
  const since = now - 30 * DAY_MS;
  const [builtinRows, statsRows, ...ruleCounts] = await selectBatch(db, [
    opportunityCountsSql(ctx),
    sql`select d.campaign_id as campaign_id, count(*) as delivered, count(d.seen_at) as seen, count(d.clicked_at) as clicked, count(d.dismissed_at) as dismissed,
        count(d.gifted_at) as gifted, coalesce(sum(d.gift_amount), 0) as gift_total
      from campaign_deliveries d where d.delivered_at >= ${since} and d.campaign_id in (select campaign_id from automation_rules where campaign_id is not null) group by d.campaign_id`,
    ...ruleBased.map((r) => countRuleSql(parseJson<SegmentRule>(r.audienceRule), ctx)),
  ]);
  const stats = new Map((statsRows ?? []).map((r) => [String(r.campaign_id), { delivered: num(r.delivered), seen: num(r.seen), clicked: num(r.clicked), dismissed: num(r.dismissed), gifted: num(r.gifted), giftTotal: num(r.gift_total) }]));
  const counts = builtinRows?.[0] ?? {};
  const dto = ordered.map((r) => {
    const audience = r.builtinId ? num(counts[r.builtinId]) : num(ruleCounts[ruleBased.indexOf(r)]?.[0]?.n);
    return toRuleDto(r, audience, (r.campaignId ? stats.get(r.campaignId) : undefined) ?? EMPTY_STATS);
  });
  const { referrals } = await getEngagementSettings(db);
  const { pricePerCase } = await getCreditsSettings(db);
  return {
    rules: dto,
    whatsappOnly: WHATSAPP_ONLY_BUILTINS.map((id) => ({ id, count: num(counts[id]) })),
    referralsEnabled: referrals.enabled,
    pricePerCase,
    settings: await getMessagingSettings(db),
  };
}

// ---------------------------------------------------------------- changing a rule

export interface AutopilotActor {
  id: string;
  role: StaffRole;
}

const problemsToError = (problems: { path: string; code: string }[]) => new ApiError(422, 'validation_failed', 'Some fields are invalid.', problems);

/**
 * Edit a rule and/or switch it on or off: ONE guarded batch (rule row + hidden campaign + audit row), then the live list is forgotten.
 * Money decisions are the owner's: changing the gift or its monthly cap, and switching on a rule that gives a gift. Text, button,
 * cooldown and switching a rule OFF are open to anyone with `messaging.send`.
 */
export async function updateAutopilotRule(db: Db, cache: JsonCache, ctx: AuditCtx, actor: AutopilotActor, key: string, patch: AutopilotPatchInput): Promise<AutopilotRuleDto> {
  if (!isAutopilotKey(key)) throw new ApiError(404, 'not_found', 'Rule not found.');
  await ensureAutopilotRules(db, ctx.now);
  await optimistic(async () => {
    const [before] = await db.select().from(automationRules).where(eq(automationRules.key, key)).limit(1);
    if (!before || !before.campaignId) throw new ApiError(404, 'not_found', 'Rule not found.');

    const next = {
      enabled: patch.enabled ?? before.enabled,
      content: patch.content ?? (before.content as CampaignContent),
      cooldownDays: patch.cooldownDays ?? before.cooldownDays,
      giftCredits: patch.giftCredits ?? before.giftCredits,
      monthlyGiftCap: patch.monthlyGiftCap === undefined ? before.monthlyGiftCap : patch.monthlyGiftCap,
    };
    // A gift rule's monthly cap goes away with the gift (sending credits 0 alone is enough).
    if (next.giftCredits === 0 && patch.monthlyGiftCap === undefined) next.monthlyGiftCap = null;

    const giftChanged = next.giftCredits !== before.giftCredits || next.monthlyGiftCap !== before.monthlyGiftCap;
    const switchingOnGift = next.enabled && next.giftCredits > 0 && (!before.enabled || giftChanged);
    if ((giftChanged || switchingOnGift) && actor.role !== 'owner') throw new ApiError(403, 'owner_required', 'Only the owner can turn on or change a gift.');

    const problems = autopilotProblems(next);
    if (problems.length > 0) throw problemsToError(problems);
    if (!campaignContentSchema.safeParse(next.content).success) throw problemsToError([{ path: 'content', code: 'content_invalid' }]);
    if (next.enabled && next.giftCredits > 0) {
      const credits = await getCreditsSettings(db);
      if (!credits.enabled || credits.pricePerCase <= 0) throw new ApiError(409, 'credits_disabled', 'Turn the wallet on in Settings before giving credits.');
    }

    const { pricePerCase } = await getCreditsSettings(db);
    const action = patch.enabled !== undefined && patch.enabled !== before.enabled && Object.keys(patch).length === 1 ? (patch.enabled ? 'autopilot.enable' : 'autopilot.disable') : 'autopilot.update';
    const meta = { key, ...(next.giftCredits > 0 ? { giftCredits: next.giftCredits, monthlyGiftCap: next.monthlyGiftCap, pricePerCase, maxMonthlyCost: giftCostPiasters(next.giftCredits, next.monthlyGiftCap ?? 0, pricePerCase) } : {}) };
    const done = await runAtomic(db, [
      guardExists(db, sql`select 1 from ${automationRules} where ${automationRules.id} = ${before.id} and ${automationRules.updatedAt} = ${before.updatedAt.getTime()}`),
      db
        .update(automationRules)
        .set({ enabled: next.enabled, content: next.content, cooldownDays: next.cooldownDays, giftCredits: next.giftCredits, monthlyGiftCap: next.monthlyGiftCap, updatedAt: new Date(ctx.now) })
        .where(eq(automationRules.id, before.id)),
      // The hidden campaign follows: live exactly while the rule is on (and started now, so "starts_at <= now" holds at once).
      db
        .update(campaigns)
        .set({ status: next.enabled ? 'active' : 'paused', content: next.content, ...(next.enabled ? { startsAt: new Date(ctx.now) } : {}), updatedAt: new Date(ctx.now) })
        .where(and(eq(campaigns.id, before.campaignId), eq(campaigns.kind, 'autopilot'))),
      auditStmt(
        db,
        ctx,
        action,
        { type: 'autopilot', id: key },
        { enabled: before.enabled, cooldownDays: before.cooldownDays, giftCredits: before.giftCredits, monthlyGiftCap: before.monthlyGiftCap, content: before.content },
        { enabled: next.enabled, cooldownDays: next.cooldownDays, giftCredits: next.giftCredits, monthlyGiftCap: next.monthlyGiftCap, content: next.content },
        meta,
      ),
    ]);
    return done ? true : RETRY;
  });
  await invalidateActiveCampaigns(cache);
  const all = await listAutopilot(db, ctx.now);
  return all.rules.find((r) => r.key === key)!;
}
