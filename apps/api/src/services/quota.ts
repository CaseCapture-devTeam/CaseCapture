import { addCalendarDaysSql } from '../lib/localTime.js';
import { sql, type SQL } from 'drizzle-orm';
import { DEFAULT_CREDITS_SETTINGS, SHARE_DOWNLOAD_WALLET_CYCLE, SHARE_EXTRA_WALLET_CYCLE, CASE_VIDEO_CLEAN_WALLET_CYCLE, CASE_VIDEO_WALLET_CYCLE, PATIENT_PAGE_WALLET_CYCLE, TEAM_CASE_WALLET_CYCLE, type ChargeReason, type CreditsSettings, type EngagementSettings } from '@casecapture/shared';
import type { Db } from '../db/client.js';
import { runAtomic, type BatchItem } from '../db/atomic.js';
import { bonusCredits, quotaLedger, subscriptions } from '../db/schema.js';
import { planCasesCanRunOut } from '../lib/billingMath.js';
import type { Entitlement } from './entitlement.js';
import type { Usage } from './usage.js';
import { selectCharge as selectChargeOrder } from '@casecapture/shared';
import { emitNudge } from './live.js';

export interface SourceChoice {
  source: 'trial' | 'plan' | 'bonus';
  overage: boolean;
}

/**
 * Which allowance a newly counted case is charged to when the wallet is not involved. The server is always the judge:
 * when two offline devices both went over the limit the case is still recorded (so the next licence shows 0
 * remaining), flagged `overage`. See `chooseCharge` for the full order including the wallet.
 */
export function chooseSource(ent: Entitlement, usage: Usage): SourceChoice {
  if (ent.isTrial) {
    return { source: 'trial', overage: usage.trialUsed >= ent.trialLimit };
  }
  if (ent.monthlyLimit === null || usage.usedThisPeriod < ent.monthlyLimit) {
    return { source: 'plan', overage: false };
  }
  if (usage.bonusRemaining > 0) return { source: 'bonus', overage: false };
  return { source: 'plan', overage: true };
}

export interface ChargeChoice {
  source: 'trial' | 'plan' | 'bonus' | 'wallet';
  overage: boolean;
  /** Piasters taken from the wallet (0 unless source is 'wallet'; the wallet may go below zero when overage is true). */
  charged: number;
}

/**
 * The order in which one case charge is paid, in plain TypeScript (the SQL in `chargeSql` follows exactly the same rules):
 *   1. free trial cases                     (trial dentists)
 *   2. the plan's monthly allowance         (subscribers; unlimited plans never go further)
 *   3. extra-case pack credits (bonus)      (subscribers)
 *   4. the wallet, at today's price per case, when its balance covers it
 *   5. nothing covers it: `overage`, nothing is taken (the wallet can NEVER go below zero). A charge asked for through
 *      `POST /v1/charges` is refused with 402 instead; only a legacy `case_counted` event from an old app version is still
 *      recorded as a flagged overage.
 */
export function chooseCharge(
  ent: Pick<Entitlement, 'isTrial' | 'monthlyLimit' | 'trialLimit'>,
  usage: Usage,
  wallet: { balance: number; pricePerCase: number },
): ChargeChoice {
  const result = selectChargeOrder({
    isTrial: ent.isTrial,
    trialLimit: ent.trialLimit,
    trialUsed: usage.trialUsed,
    monthlyLimit: ent.monthlyLimit,
    usedThisPeriod: usage.usedThisPeriod,
    periodEnd: 0,
    bonusRemaining: usage.bonusRemaining,
    walletBalance: wallet.balance,
    pricePerCase: wallet.pricePerCase,
    pendingLocal: 0,
    now: 0,
  });
  if (result.source) {
    return { source: result.source, overage: false, charged: result.charged };
  }
  return { source: ent.isTrial ? 'trial' : 'plan', overage: true, charged: 0 };
}

export interface ChargeInput {
  caseUuid: string;
  /** The sync event that triggers this charge (each event is processed once). */
  eventId: string;
  /** 1 = first paid export. */
  cycle?: number;
  reason?: ChargeReason;
  /** When the device says it happened (ms, already capped at the server time). Default: now. */
  at?: number;
}

export interface ChargeContext {
  ent: Entitlement;
  credits: CreditsSettings;
  now: number;
  /**
   * Write the ledger row only when a real allowance covers it (trial, plan, extra pack or wallet credit): otherwise the
   * statement writes nothing (no overage row, never a negative balance). Used by `POST /v1/charges`; legacy sync events
   * leave it off and are recorded as a flagged overage.
   */
  requireAllowance?: boolean;
  /** Loyalty levels (owner setting). When enabled, a charge that reaches a level also writes its one-time gift in the same batch. */
  levels?: EngagementSettings['levels'];
  /**
   * `POST /v1/charges` and sync: when the plan's own cases are used up and a PAID renewal waits in the queue, write NOTHING now (the charge must not
   * be taken from a pack or the wallet): the caller starts the queued renewal (`startQueuedNow`) and charges again from it. See `queuedStartDeferSql`.
   */
  startQueuedRenewal?: boolean;
  /**
   * Patient page, team case and case video charges only: how many free first ones the owner gives every dentist (`limit`) and the ledger source that marks one of
   * them (`source`: 'free_page' for a patient page, 'free_team' for a shared team case, 'free_video' for a case video). While the dentist has used fewer than `limit` (rows with that
   * source) the charge is free and nothing else is touched; it is the FIRST stage of the choice.
   */
  free?: { source: 'free_page' | 'free_team' | 'free_video'; limit: number };
}

/**
 * Can a paid renewal that waits in the queue start the moment this entitlement's plan cases run out? The same definition as the early renewal
 * at approval (`planCasesCanRunOut`): a monthly plan, or a yearly pool; a finite limit; and no long tail of extra days still to run.
 * Pure: it needs no database read, so the charge can ask it for free.
 */
export function canStartQueuedRenewal(ent: Pick<Entitlement, 'isTrial' | 'plan' | 'monthlyLimit' | 'period' | 'periodEnd' | 'subscriptionEnd'>): boolean {
  if (ent.isTrial || ent.plan.billing === null || ent.subscriptionEnd === null || ent.monthlyLimit === null) return false;
  return planCasesCanRunOut({ billing: ent.plan.billing, endsAt: ent.subscriptionEnd }, { monthlyLimit: ent.monthlyLimit, periodEnd: ent.periodEnd, pooled: ent.period === 'year' });
}

/** Plan cases counted inside the entitlement's allowance window, as SQL. */
const planUsedSql = (userId: string, ent: Pick<Entitlement, 'periodStart' | 'periodEnd'>): SQL =>
  sql`(select count(*) from ${quotaLedger} where ${quotaLedger.userId} = ${userId} and ${quotaLedger.source} = 'plan' and ${quotaLedger.countedAt} >= ${ent.periodStart} and ${quotaLedger.countedAt} < ${ent.periodEnd})`;

/**
 * SQL condition (call it only when `canStartQueuedRenewal(ent)`): "all of the plan's own cases are used up AND a paid renewal is waiting in the
 * queue". It is the `defer` column of the charge choice (evaluated BEFORE a charge's row is written, so a charge that would fall to a pack or the
 * wallet writes nothing) and the probe statement the caller reads at the END of the same batch (AFTER the charge: true when the charge took the plan's
 * last case, or found it already gone), so both always agree. Evaluated inside the charge batch, so a dentist whose cases are not used up, or who has
 * nothing queued, costs no extra database call.
 */
export function queuedStartDeferSql(userId: string, ent: Pick<Entitlement, 'monthlyLimit' | 'periodStart' | 'periodEnd'>, now: number): SQL {
  return sql`(${planUsedSql(userId, ent)} >= ${ent.monthlyLimit} and exists (select 1 from ${subscriptions} where ${subscriptions.userId} = ${userId} and ${subscriptions.status} = 'scheduled' and ${subscriptions.startsAt} > ${now}))`;
}

/** SQL that picks the source, overage flag and wallet amount of one new charge from the rows already in the ledger. */
function chargeChoiceSql(userId: string, ctx: ChargeContext): SQL {
  const { ent, credits } = ctx;
  const ledger = (extra: SQL) => sql`(select count(*) from ${quotaLedger} where ${quotaLedger.userId} = ${userId} and ${extra})`;
  const trialUsed = ledger(sql`${quotaLedger.source} = 'trial'`);
  const planUsed = ent.isTrial ? sql`0` : planUsedSql(userId, ent);
  const bonusRemaining = sql`((select coalesce(sum(${bonusCredits.cases}), 0) from ${bonusCredits} where ${bonusCredits.userId} = ${userId}) - ${ledger(sql`${quotaLedger.source} = 'bonus'`)})`;
  const balance = sql`(select wallet_balance from users where id = ${userId})`;
  const price = credits.pricePerCase;

  // Stages in order: the first whose condition holds decides.
  const stages: { when: SQL; source: string; overage: number; charged: number }[] = [];
  // A patient page, a team case or a case video: the dentist's free first ones come before every other source (the source is one of three fixed words, never user input).
  if (ctx.free && ctx.free.limit > 0) stages.push({ when: sql`${ledger(sql`${quotaLedger.source} = ${sql.raw(`'${ctx.free.source}'`)}`)} < ${ctx.free.limit}`, source: ctx.free.source, overage: 0, charged: 0 });
  if (ent.isTrial) {
    stages.push({ when: sql`${trialUsed} < ${ent.trialLimit}`, source: 'trial', overage: 0, charged: 0 });
  } else if (ent.monthlyLimit === null) {
    stages.push({ when: sql`1`, source: 'plan', overage: 0, charged: 0 });
  } else {
    stages.push({ when: sql`${planUsed} < ${ent.monthlyLimit}`, source: 'plan', overage: 0, charged: 0 });
    stages.push({ when: sql`${bonusRemaining} > 0`, source: 'bonus', overage: 0, charged: 0 });
  }
  // The wallet can never go below zero: it pays only when its balance covers the whole price.
  if (price > 0) stages.push({ when: sql`${balance} >= ${price}`, source: 'wallet', overage: 0, charged: price });
  const fallback = { source: ent.isTrial ? 'trial' : 'plan', overage: 1, charged: 0 };

  const pick = (value: (s: { source: string; overage: number; charged: number }) => string | number): SQL =>
    sql`case ${sql.join(
      stages.map((s) => sql`when ${s.when} then ${value(s)}`),
      sql` `,
    )} else ${value(fallback)} end`;
  // `defer` is only asked for by POST /v1/charges: a case that would fall to a pack or the wallet while a paid renewal waits is not written at all.
  const defer = ctx.startQueuedRenewal && canStartQueuedRenewal(ent) ? queuedStartDeferSql(userId, ent, ctx.now) : null;
  return sql`select ${pick((s) => s.source)} as source, ${pick((s) => s.overage)} as overage, ${pick((s) => s.charged)} as charged${defer ? sql`, case when ${defer} then 1 else 0 end as defer` : sql``}`;
}

/**
 * The batch statements that record one charge and, when the wallet pays, take the money:
 *   1. INSERT the quota ledger row. The source is chosen INSIDE the statement from the rows written before it in the same
 *      atomic batch, so two devices syncing at the same moment can never take the same "last free case", and the unique
 *      (user, case, cycle) index with ON CONFLICT DO NOTHING makes a charge count once however often it is sent.
 *   2. INSERT the wallet ledger 'charge' row for exactly that quota row (nothing when it was not wallet-paid or was a repeat).
 *   3. Set the cached balance from the ledger again.
 * Use `windowExpiryChargeStmts` for the server-side "the free window is over" charge.
 */
export function chargeCaseStmts(db: Db, userId: string, input: ChargeInput, ctx: ChargeContext): BatchItem<'sqlite'>[] {
  const { ent, now } = ctx;
  const periodStart = ent.isTrial ? sql`null` : sql`case when c.source = 'plan' then ${ent.periodStart} else null end`;
  const cycle = input.cycle ?? 1;
  const reason = input.reason ?? (cycle === 1 ? 'first' : 'photos_replaced');
  // With a queued renewal that may start (`startQueuedRenewal`), a deferred charge (`c.defer = 1`) writes nothing; the SQL only mentions `defer` then.
  const deferrable = !!ctx.startQueuedRenewal && canStartQueuedRenewal(ent);
  const insert = sql`insert into quota_ledger (id, user_id, case_uuid, event_id, source, period_start, counted_at, overage, cycle, reason, charged, event_at)
    select ${crypto.randomUUID()}, ${userId}, ${input.caseUuid}, ${input.eventId}, c.source, ${periodStart}, ${now}, c.overage, ${cycle}, ${reason}, c.charged, ${input.at ?? now}
    from (${chargeChoiceSql(userId, ctx)}) c where ${ctx.requireAllowance ? sql`c.overage = 0` : sql`true`}${deferrable ? sql` and c.defer = 0` : sql``}
    on conflict (user_id, case_uuid, kind, cycle) do nothing`;
  return [db.run(insert), ...walletFollowUpStmts(db, userId, input.eventId, now), ...levelGiftStmts(db, userId, input.eventId, now, ctx)];
}

/**
 * The batch statements that record the charge of a case's PATIENT PAGE (once per case, see `PATIENT_PAGE_FREE_DEFAULT`), written exactly like an export
 * charge: the source is chosen INSIDE the statement (a free first page, then trial, plan, extra pack, wallet) and a row is written only when something really
 * covers it. The unique (user, case, 'patient_page', cycle 1) index with ON CONFLICT DO NOTHING makes the same case count once however often it is sent.
 * Unlike an export it earns no level, weekly-goal or invite reward, and its wallet row carries cycle ${PATIENT_PAGE_WALLET_CYCLE} (so it cannot meet the export's).
 *
 * `legacy`: the case's page was made before pages cost a case. FIRST in the batch one unused 'grandfathered' token of this dentist is turned into the
 * case's charge (no cost); the normal insert after it then finds the row and writes nothing. With no token left nothing happens here and the page is charged.
 */
export function chargePageStmts(db: Db, userId: string, input: { caseUuid: string; eventId: string; legacy?: boolean }, ctx: ChargeContext): BatchItem<'sqlite'>[] {
  const { ent, now } = ctx;
  const periodStart = ent.isTrial ? sql`null` : sql`case when c.source = 'plan' then ${ent.periodStart} else null end`;
  const deferrable = !!ctx.startQueuedRenewal && canStartQueuedRenewal(ent);
  const out: BatchItem<'sqlite'>[] = [];
  if (input.legacy) {
    out.push(
      db.run(sql`update quota_ledger set case_uuid = ${input.caseUuid}, event_id = ${input.eventId}, counted_at = ${now}, event_at = ${now}
        where id = (select id from quota_ledger where user_id = ${userId} and kind = 'patient_page' and source = 'grandfathered' and case_uuid like 'legacy:%' order by id limit 1)
          and not exists (select 1 from quota_ledger where user_id = ${userId} and case_uuid = ${input.caseUuid} and kind = 'patient_page' and cycle = 1)`),
    );
  }
  const insert = sql`insert into quota_ledger (id, user_id, case_uuid, event_id, source, period_start, counted_at, overage, cycle, reason, charged, event_at, kind)
    select ${crypto.randomUUID()}, ${userId}, ${input.caseUuid}, ${input.eventId}, c.source, ${periodStart}, ${now}, c.overage, 1, 'first', c.charged, ${now}, 'patient_page'
    from (${chargeChoiceSql(userId, ctx)}) c where c.overage = 0${deferrable ? sql` and c.defer = 0` : sql``}
    on conflict (user_id, case_uuid, kind, cycle) do nothing`;
  out.push(db.run(insert), ...walletFollowUpStmts(db, userId, input.eventId, now, sql.raw(String(PATIENT_PAGE_WALLET_CYCLE))));
  return out;
}

/**
 * The batch statements that record the charge of a case's TEAM SHARING (the case shared with colleagues; once per case, see `TEAM_CASE_FREE_DEFAULT`), written
 * exactly like a patient page charge: the source is chosen INSIDE the statement (a free first team case, then trial, plan, extra pack, wallet) and a row is
 * written only when something really covers it. The unique (user, case, 'team_case', cycle 1) index with ON CONFLICT DO NOTHING makes the same case count
 * once however often it is sent. It earns no level, weekly-goal or invite reward, and its wallet row carries cycle ${TEAM_CASE_WALLET_CYCLE} (so it cannot
 * meet an export's (1 and up) or a page's (0) for the same case).
 */
export function chargeTeamStmts(db: Db, userId: string, input: { caseUuid: string; eventId: string }, ctx: ChargeContext): BatchItem<'sqlite'>[] {
  const { ent, now } = ctx;
  const periodStart = ent.isTrial ? sql`null` : sql`case when c.source = 'plan' then ${ent.periodStart} else null end`;
  const deferrable = !!ctx.startQueuedRenewal && canStartQueuedRenewal(ent);
  const insert = sql`insert into quota_ledger (id, user_id, case_uuid, event_id, source, period_start, counted_at, overage, cycle, reason, charged, event_at, kind)
    select ${crypto.randomUUID()}, ${userId}, ${input.caseUuid}, ${input.eventId}, c.source, ${periodStart}, ${now}, c.overage, 1, 'first', c.charged, ${now}, 'team_case'
    from (${chargeChoiceSql(userId, ctx)}) c where c.overage = 0${deferrable ? sql` and c.defer = 0` : sql``}
    on conflict (user_id, case_uuid, kind, cycle) do nothing`;
  return [db.run(insert), ...walletFollowUpStmts(db, userId, input.eventId, now, sql.raw(String(TEAM_CASE_WALLET_CYCLE)))];
}

/**
 * The batch statements that record the charge of a case's VIDEO (made on the device; once per case, see `CASE_VIDEO_FREE_DEFAULT`), written exactly like a team
 * case charge: the source is chosen INSIDE the statement (a free first video, then trial, plan, extra pack, wallet) and a row is written only when something
 * really covers it. The unique (user, case, 'video', cycle 1) index with ON CONFLICT DO NOTHING makes the same case count once however often it is sent
 * (making the video of the same case again is free). It earns no level, weekly-goal or invite reward, and its wallet row carries cycle ${CASE_VIDEO_WALLET_CYCLE}
 * (so it cannot meet an export's (1 and up), a page's (0) or a team case's (-1) for the same case).
 */
export function chargeVideoStmts(db: Db, userId: string, input: { caseUuid: string; eventId: string }, ctx: ChargeContext): BatchItem<'sqlite'>[] {
  const { ent, now } = ctx;
  const periodStart = ent.isTrial ? sql`null` : sql`case when c.source = 'plan' then ${ent.periodStart} else null end`;
  const deferrable = !!ctx.startQueuedRenewal && canStartQueuedRenewal(ent);
  const insert = sql`insert into quota_ledger (id, user_id, case_uuid, event_id, source, period_start, counted_at, overage, cycle, reason, charged, event_at, kind)
    select ${crypto.randomUUID()}, ${userId}, ${input.caseUuid}, ${input.eventId}, c.source, ${periodStart}, ${now}, c.overage, 1, 'first', c.charged, ${now}, 'video'
    from (${chargeChoiceSql(userId, ctx)}) c where c.overage = 0${deferrable ? sql` and c.defer = 0` : sql``}
    on conflict (user_id, case_uuid, kind, cycle) do nothing`;
  return [db.run(insert), ...walletFollowUpStmts(db, userId, input.eventId, now, sql.raw(String(CASE_VIDEO_WALLET_CYCLE)))];
}

/**
 * The batch statements that record the charge for REMOVING the "Made with CaseCapture" line from a case's video (made on the device; once per case, making a clean
 * video of the same case again is free). Written exactly like the video charge but WITHOUT a free first one (the caller passes no `free`): the source is chosen
 * INSIDE the statement (trial, plan, extra pack, wallet) and a row is written only when something really covers it. The unique (user, case, 'video_clean', cycle 1)
 * index with ON CONFLICT DO NOTHING makes the same case count once however often it is sent. It earns no level, weekly-goal or invite reward, and its wallet row
 * carries cycle ${CASE_VIDEO_CLEAN_WALLET_CYCLE} (so it cannot meet an export's (1 and up), a page's (0), a team case's (-1) or the video's (-2) for the same case).
 */
export function chargeVideoCleanStmts(db: Db, userId: string, input: { caseUuid: string; eventId: string }, ctx: ChargeContext): BatchItem<'sqlite'>[] {
  const { ent, now } = ctx;
  const periodStart = ent.isTrial ? sql`null` : sql`case when c.source = 'plan' then ${ent.periodStart} else null end`;
  const deferrable = !!ctx.startQueuedRenewal && canStartQueuedRenewal(ent);
  const insert = sql`insert into quota_ledger (id, user_id, case_uuid, event_id, source, period_start, counted_at, overage, cycle, reason, charged, event_at, kind)
    select ${crypto.randomUUID()}, ${userId}, ${input.caseUuid}, ${input.eventId}, c.source, ${periodStart}, ${now}, c.overage, 1, 'first', c.charged, ${now}, 'video_clean'
    from (${chargeChoiceSql(userId, { ...ctx, free: undefined })}) c where c.overage = 0${deferrable ? sql` and c.defer = 0` : sql``}
    on conflict (user_id, case_uuid, kind, cycle) do nothing`;
  return [db.run(insert), ...walletFollowUpStmts(db, userId, input.eventId, now, sql.raw(String(CASE_VIDEO_CLEAN_WALLET_CYCLE)))];
}

/**
 * The batch statements that record the charge of ONE EXTRA SHARE LINK ("One more link": 1 credit keeps one more live link for 30 days) or of one link's PDF DOWNLOAD (1 credit per link for a dentist who is not on Pro).
 * Written exactly like the clean video charge, with no free first one: the source is chosen INSIDE the statement (trial, plan, extra pack, wallet) and a row is written only when something really covers it. The
 * unique (user, case_uuid, kind, cycle 1) index with ON CONFLICT DO NOTHING makes the same extra (its own id) or the same link count once however often it is sent. The `case_uuid` is the extra's id, or a UUID made
 * from the link's id. No level, weekly-goal or invite reward. The wallet row carries cycle ${SHARE_EXTRA_WALLET_CYCLE} / ${SHARE_DOWNLOAD_WALLET_CYCLE}, distinct from every other charge of the same id.
 */
export function chargeShareStmts(db: Db, userId: string, kind: 'share_extra' | 'share_download', input: { caseUuid: string; eventId: string }, ctx: ChargeContext): BatchItem<'sqlite'>[] {
  const { ent, now } = ctx;
  const periodStart = ent.isTrial ? sql`null` : sql`case when c.source = 'plan' then ${ent.periodStart} else null end`;
  const deferrable = !!ctx.startQueuedRenewal && canStartQueuedRenewal(ent);
  const insert = sql`insert into quota_ledger (id, user_id, case_uuid, event_id, source, period_start, counted_at, overage, cycle, reason, charged, event_at, kind)
    select ${crypto.randomUUID()}, ${userId}, ${input.caseUuid}, ${input.eventId}, c.source, ${periodStart}, ${now}, c.overage, 1, 'first', c.charged, ${now}, ${kind}
    from (${chargeChoiceSql(userId, { ...ctx, free: undefined })}) c where c.overage = 0${deferrable ? sql` and c.defer = 0` : sql``}
    on conflict (user_id, case_uuid, kind, cycle) do nothing`;
  return [db.run(insert), ...walletFollowUpStmts(db, userId, input.eventId, now, sql.raw(String(kind === 'share_extra' ? SHARE_EXTRA_WALLET_CYCLE : SHARE_DOWNLOAD_WALLET_CYCLE)))];
}

/**
 * A device exported a case (`checkAt` = when, protected against back-dating) more than `freeWindowDays` after the case's
 * latest charge: the free window is over, so this export is a NEW charge (next cycle, reason 'window_expired'). Does nothing
 * when the case was never charged or the export is still inside the window. A device cannot avoid this by claiming an old cycle.
 */
export function windowExpiryChargeStmts(db: Db, userId: string, input: { caseUuid: string; eventId: string; checkAt: number }, ctx: ChargeContext): BatchItem<'sqlite'>[] {
  const { ent, now, credits } = ctx;
  const periodStart = ent.isTrial ? sql`null` : sql`case when c.source = 'plan' then ${ent.periodStart} else null end`;
  // With a queued renewal that may start (`startQueuedRenewal`), a deferred charge (`c.defer = 1`) writes nothing, exactly as in `chargeCaseStmts`.
  const deferrable = !!ctx.startQueuedRenewal && canStartQueuedRenewal(ent);
  const insert = sql`insert into quota_ledger (id, user_id, case_uuid, event_id, source, period_start, counted_at, overage, cycle, reason, charged, event_at)
    select ${crypto.randomUUID()}, ${userId}, ${input.caseUuid}, ${input.eventId}, c.source, ${periodStart}, ${now}, c.overage, l.cycle + 1, 'window_expired', c.charged, ${input.checkAt}
    from (select cycle, coalesce(event_at, counted_at) as t from quota_ledger where user_id = ${userId} and case_uuid = ${input.caseUuid} and kind = 'export' order by cycle desc limit 1) l,
      (${chargeChoiceSql(userId, ctx)}) c
    where ${input.checkAt} > ${addCalendarDaysSql(sql.raw('l.t'), credits.freeWindowDays, now)}${deferrable ? sql` and c.defer = 0` : sql``}
    on conflict (user_id, case_uuid, kind, cycle) do nothing`;
  return [db.run(insert), ...walletFollowUpStmts(db, userId, input.eventId, now), ...levelGiftStmts(db, userId, input.eventId, now, ctx)];
}

/**
 * Loyalty levels: when THIS charge (the quota row with `eventId`) leaves the dentist at or above a level, write that level's
 * one-time gift and a 'level_reached' notice, in the same batch as the charge.
 *   - The gift is a wallet 'bonus' row (reason 'level:<id>', amount = giftCredits x today's price per case). The unique index on
 *     (user, reason) for level gifts makes it count once, whatever number of charges cross the level together (batches never
 *     interleave, so the second one finds the gift already there).
 *   - The notice is written once per level (NOT EXISTS), also for levels without a gift.
 *   - A repeat of an already counted charge wrote no quota row, so nothing happens.
 * The cached balance is set again at the end.
 */
function levelGiftStmts(db: Db, userId: string, eventId: string, now: number, ctx: ChargeContext): BatchItem<'sqlite'>[] {
  const levels = ctx.levels;
  if (!levels?.enabled) return [];
  const out: BatchItem<'sqlite'>[] = [];
  const price = ctx.credits.pricePerCase;
  emitNudge(userId, 'bell');
  for (const tier of levels.tiers) {
    if (tier.minCases <= 0) continue; // the starting level is not "reached"
    const reached = sql`(select count(*) from quota_ledger where user_id = ${userId} and kind = 'export') >= ${tier.minCases}
      and exists (select 1 from quota_ledger where user_id = ${userId} and event_id = ${eventId})`;
    if (tier.giftCredits > 0 && price > 0) {
      out.push(
        db.run(sql`insert into wallet_ledger (id, user_id, kind, amount, reason, created_at)
          select ${crypto.randomUUID()}, ${userId}, 'bonus', ${tier.giftCredits * price}, ${`level:${tier.id}`}, ${now}
          where ${reached}
          on conflict do nothing`),
      );
    }
    out.push(
      db.run(sql`insert into notifications (id, user_id, type, data, created_at)
        select ${crypto.randomUUID()}, ${userId}, 'level_reached', json_object('level', ${tier.id}, 'giftCredits', ${tier.giftCredits}), ${now}
        where ${reached}
          and not exists (select 1 from notifications where user_id = ${userId} and type = 'level_reached' and json_extract(data, '$.level') = ${tier.id})`),
    );
  }
  if (out.length > 0) out.push(syncBalanceStmt(db, userId));
  return out;
}

/** Steps 2 and 3 of a charge: the wallet 'charge' row for the quota row this event wrote (if it was wallet-paid), then the balance. */
function walletFollowUpStmts(db: Db, userId: string, eventId: string, now: number, cycle: SQL = sql`q.cycle`): BatchItem<'sqlite'>[] {
  return [
    db.run(sql`insert into wallet_ledger (id, user_id, kind, amount, case_ref, cycle, created_at)
      select ${crypto.randomUUID()}, q.user_id, 'charge', -q.charged, q.case_uuid, ${cycle}, ${now}
      from quota_ledger q where q.user_id = ${userId} and q.event_id = ${eventId} and q.source = 'wallet' and q.charged > 0
      on conflict do nothing`),
    syncBalanceStmt(db, userId),
  ];
}

/** The statement that sets a user's cached wallet balance from their ledger (put it after every ledger write in the same batch). */
export function syncBalanceStmt(db: Db, userId: string): BatchItem<'sqlite'> {
  // Every writer of the wallet ledger ends with this statement, so it is where "the licence card changed" is told to the live line.
  emitNudge(userId, 'licence');
  return db.run(sql`update users set wallet_balance = (select coalesce(sum(amount), 0) from wallet_ledger where user_id = ${userId}) where id = ${userId}`);
}

/**
 * Record one charge on its own (used by tests and tools). Returns true when a new ledger row was written, false when this
 * case and cycle had been charged before. Sync uses `chargeCaseStmts` inside its own batch instead.
 */
export async function recordCountedCase(
  db: Db,
  userId: string,
  input: ChargeInput,
  ent: Entitlement,
  now: number,
  opts: { credits?: CreditsSettings; requireAllowance?: boolean } = {},
): Promise<boolean> {
  const stmts = chargeCaseStmts(db, userId, input, { ent, now, credits: opts.credits ?? DEFAULT_CREDITS_SETTINGS, requireAllowance: opts.requireAllowance });
  await runAtomic(db, stmts);
  const rows = await db.all<{ n: number }>(sql`select count(*) as n from quota_ledger where user_id = ${userId} and event_id = ${input.eventId}`);
  return Number(rows[0]?.n ?? 0) > 0;
}
