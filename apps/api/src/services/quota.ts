import { sql, type SQL } from 'drizzle-orm';
import { DEFAULT_CREDITS_SETTINGS, type ChargeReason, type CreditsSettings } from '@casecapture/shared';
import type { Db } from '../db/client.js';
import { runAtomic, type BatchItem } from '../db/atomic.js';
import { bonusCredits, quotaLedger } from '../db/schema.js';
import { DAY_MS } from '../lib/billingMath.js';
import type { Entitlement } from './entitlement.js';
import type { Usage } from './usage.js';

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
 *   5. nothing covers it: still recorded, flagged `overage`. Only a charge that reached the server late (`offline`), only
 *      while pay-as-you-go is on and only for a dentist who has topped up before may take the wallet below zero (charged,
 *      flagged); otherwise nothing is taken.
 */
export function chooseCharge(
  ent: Pick<Entitlement, 'isTrial' | 'monthlyLimit' | 'trialLimit'>,
  usage: Usage,
  wallet: { balance: number; pricePerCase: number; enabled: boolean; hasToppedUp: boolean },
  offline: boolean,
): ChargeChoice {
  const free = ent.isTrial
    ? usage.trialUsed < ent.trialLimit
      ? ('trial' as const)
      : null
    : ent.monthlyLimit === null || usage.usedThisPeriod < ent.monthlyLimit
      ? ('plan' as const)
      : usage.bonusRemaining > 0
        ? ('bonus' as const)
        : null;
  if (free) return { source: free, overage: false, charged: 0 };
  const price = wallet.pricePerCase;
  if (price > 0 && wallet.balance >= price) return { source: 'wallet', overage: false, charged: price };
  if (price > 0 && wallet.enabled && wallet.hasToppedUp && offline) return { source: 'wallet', overage: true, charged: price };
  return { source: ent.isTrial ? 'trial' : 'plan', overage: true, charged: 0 };
}

/** A charge that reaches the server this long after it happened on the device counts as an offline charge. */
export const OFFLINE_CHARGE_AGE_MS = 5 * 60 * 1000;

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
  /** The charge came from a device that was offline (see `OFFLINE_CHARGE_AGE_MS`). */
  offline?: boolean;
}

/** SQL that picks the source, overage flag and wallet amount of one new charge from the rows already in the ledger. */
function chargeChoiceSql(userId: string, ctx: ChargeContext): SQL {
  const { ent, credits } = ctx;
  const ledger = (extra: SQL) => sql`(select count(*) from ${quotaLedger} where ${quotaLedger.userId} = ${userId} and ${extra})`;
  const trialUsed = ledger(sql`${quotaLedger.source} = 'trial'`);
  const planUsed = ent.isTrial
    ? sql`0`
    : ledger(sql`${quotaLedger.source} = 'plan' and ${quotaLedger.countedAt} >= ${ent.periodStart} and ${quotaLedger.countedAt} < ${ent.periodEnd}`);
  const bonusRemaining = sql`((select coalesce(sum(${bonusCredits.cases}), 0) from ${bonusCredits} where ${bonusCredits.userId} = ${userId}) - ${ledger(sql`${quotaLedger.source} = 'bonus'`)})`;
  const balance = sql`(select wallet_balance from users where id = ${userId})`;
  const price = credits.pricePerCase;

  // Stages in order: the first whose condition holds decides.
  const stages: { when: SQL; source: string; overage: number; charged: number }[] = [];
  if (ent.isTrial) {
    stages.push({ when: sql`${trialUsed} < ${ent.trialLimit}`, source: 'trial', overage: 0, charged: 0 });
  } else if (ent.monthlyLimit === null) {
    stages.push({ when: sql`1`, source: 'plan', overage: 0, charged: 0 });
  } else {
    stages.push({ when: sql`${planUsed} < ${ent.monthlyLimit}`, source: 'plan', overage: 0, charged: 0 });
    stages.push({ when: sql`${bonusRemaining} > 0`, source: 'bonus', overage: 0, charged: 0 });
  }
  stages.push({ when: sql`${balance} >= ${price}`, source: 'wallet', overage: 0, charged: price });
  if (credits.enabled && ctx.offline) {
    stages.push({ when: sql`exists (select 1 from wallet_ledger where user_id = ${userId} and kind = 'topup')`, source: 'wallet', overage: 1, charged: price });
  }
  const fallback = { source: ent.isTrial ? 'trial' : 'plan', overage: 1, charged: 0 };

  const pick = (value: (s: { source: string; overage: number; charged: number }) => string | number): SQL =>
    sql`case ${sql.join(
      stages.map((s) => sql`when ${s.when} then ${value(s)}`),
      sql` `,
    )} else ${value(fallback)} end`;
  return sql`select ${pick((s) => s.source)} as source, ${pick((s) => s.overage)} as overage, ${pick((s) => s.charged)} as charged`;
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
  const insert = sql`insert into quota_ledger (id, user_id, case_uuid, event_id, source, period_start, counted_at, overage, cycle, reason, charged, event_at)
    select ${crypto.randomUUID()}, ${userId}, ${input.caseUuid}, ${input.eventId}, c.source, ${periodStart}, ${now}, c.overage, ${cycle}, ${reason}, c.charged, ${input.at ?? now}
    from (${chargeChoiceSql(userId, ctx)}) c where true
    on conflict (user_id, case_uuid, cycle) do nothing`;
  return [db.run(insert), ...walletFollowUpStmts(db, userId, input.eventId, now)];
}

/**
 * A device exported a case (`checkAt` = when, protected against back-dating) more than `freeWindowDays` after the case's
 * latest charge: the free window is over, so this export is a NEW charge (next cycle, reason 'window_expired'). Does nothing
 * when the case was never charged or the export is still inside the window. A device cannot avoid this by claiming an old cycle.
 */
export function windowExpiryChargeStmts(db: Db, userId: string, input: { caseUuid: string; eventId: string; checkAt: number }, ctx: ChargeContext): BatchItem<'sqlite'>[] {
  const { ent, now, credits } = ctx;
  const periodStart = ent.isTrial ? sql`null` : sql`case when c.source = 'plan' then ${ent.periodStart} else null end`;
  const windowMs = credits.freeWindowDays * DAY_MS;
  const insert = sql`insert into quota_ledger (id, user_id, case_uuid, event_id, source, period_start, counted_at, overage, cycle, reason, charged, event_at)
    select ${crypto.randomUUID()}, ${userId}, ${input.caseUuid}, ${input.eventId}, c.source, ${periodStart}, ${now}, c.overage, l.cycle + 1, 'window_expired', c.charged, ${input.checkAt}
    from (select cycle, coalesce(event_at, counted_at) as t from quota_ledger where user_id = ${userId} and case_uuid = ${input.caseUuid} order by cycle desc limit 1) l,
      (${chargeChoiceSql(userId, ctx)}) c
    where ${input.checkAt} > l.t + ${windowMs}
    on conflict (user_id, case_uuid, cycle) do nothing`;
  return [db.run(insert), ...walletFollowUpStmts(db, userId, input.eventId, now)];
}

/** Steps 2 and 3 of a charge: the wallet 'charge' row for the quota row this event wrote (if it was wallet-paid), then the balance. */
function walletFollowUpStmts(db: Db, userId: string, eventId: string, now: number): BatchItem<'sqlite'>[] {
  return [
    db.run(sql`insert into wallet_ledger (id, user_id, kind, amount, case_ref, cycle, created_at)
      select ${crypto.randomUUID()}, q.user_id, 'charge', -q.charged, q.case_uuid, q.cycle, ${now}
      from quota_ledger q where q.user_id = ${userId} and q.event_id = ${eventId} and q.source = 'wallet' and q.charged > 0
      on conflict do nothing`),
    syncBalanceStmt(db, userId),
  ];
}

/** The statement that sets a user's cached wallet balance from their ledger (put it after every ledger write in the same batch). */
export function syncBalanceStmt(db: Db, userId: string): BatchItem<'sqlite'> {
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
  opts: { credits?: CreditsSettings; offline?: boolean } = {},
): Promise<boolean> {
  const stmts = chargeCaseStmts(db, userId, input, { ent, now, credits: opts.credits ?? DEFAULT_CREDITS_SETTINGS, offline: opts.offline });
  await runAtomic(db, stmts);
  const rows = await db.all<{ n: number }>(sql`select count(*) as n from quota_ledger where user_id = ${userId} and event_id = ${input.eventId}`);
  return Number(rows[0]?.n ?? 0) > 0;
}
