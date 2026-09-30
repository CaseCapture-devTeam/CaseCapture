import { sql, type SQL } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { bonusCredits, quotaLedger } from '../db/schema.js';
import type { Entitlement } from './entitlement.js';
import type { Usage } from './usage.js';

export interface SourceChoice {
  source: 'trial' | 'plan' | 'bonus';
  overage: boolean;
}

/**
 * Which allowance a newly counted case is charged to. The server is always the judge:
 * when two offline devices both went over the limit the case is still recorded (so the
 * next licence shows 0 remaining), flagged `overage`.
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

/**
 * The SQL that records a counted case, choosing the allowance INSIDE the statement (the same rules as `chooseSource`).
 * Because the running totals are counted by the statement itself, in the same atomic batch that wrote the earlier
 * rows, two devices syncing at the same moment can never pick the same "last free case": each insert sees every row
 * written before it. `ON CONFLICT DO NOTHING` on (user, case) means a case counts once, ever.
 */
function countedCaseSql(userId: string, input: { caseUuid: string; eventId: string }, ent: Entitlement, now: number): SQL {
  const ledger = (extra: SQL) => sql`(select count(*) from ${quotaLedger} where ${quotaLedger.userId} = ${userId} and ${extra})`;
  const trialUsed = ledger(sql`${quotaLedger.source} = 'trial'`);
  const planUsed = ent.isTrial
    ? sql`0`
    : ledger(sql`${quotaLedger.source} = 'plan' and ${quotaLedger.countedAt} >= ${ent.periodStart} and ${quotaLedger.countedAt} < ${ent.periodEnd}`);
  const bonusRemaining = sql`((select coalesce(sum(${bonusCredits.cases}), 0) from ${bonusCredits} where ${bonusCredits.userId} = ${userId}) - ${ledger(sql`${quotaLedger.source} = 'bonus'`)})`;

  let choice: SQL;
  if (ent.isTrial) {
    choice = sql`select 'trial' as source, case when ${trialUsed} >= ${ent.trialLimit} then 1 else 0 end as overage`;
  } else if (ent.monthlyLimit === null) {
    choice = sql`select 'plan' as source, 0 as overage`;
  } else {
    choice = sql`select
      case when ${planUsed} < ${ent.monthlyLimit} then 'plan' when ${bonusRemaining} > 0 then 'bonus' else 'plan' end as source,
      case when ${planUsed} < ${ent.monthlyLimit} then 0 when ${bonusRemaining} > 0 then 0 else 1 end as overage`;
  }
  const periodStart = ent.isTrial ? sql`null` : sql`case when c.source = 'plan' then ${ent.periodStart} else null end`;
  // "where true" keeps SQLite from reading ON as part of the SELECT.
  return sql`insert into quota_ledger (id, user_id, case_uuid, event_id, source, period_start, counted_at, overage)
    select ${crypto.randomUUID()}, ${userId}, ${input.caseUuid}, ${input.eventId}, c.source, ${periodStart}, ${now}, c.overage
    from (${choice}) c where true
    on conflict (user_id, case_uuid) do nothing`;
}

/** The batch statement that records a counted case (see `countedCaseSql`). */
export function countCaseStmt(db: Db, userId: string, input: { caseUuid: string; eventId: string }, ent: Entitlement, now: number) {
  return db.run(countedCaseSql(userId, input, ent, now));
}

/** Record that a case consumed quota. Idempotent (a case counts once, ever). Returns true when a new ledger row was written. */
export async function recordCountedCase(
  db: Db,
  userId: string,
  input: { caseUuid: string; eventId: string },
  ent: Entitlement,
  now: number,
): Promise<boolean> {
  const rows = await db.all<{ id: string }>(sql`${countedCaseSql(userId, input, ent, now)} returning id`);
  return rows.length > 0;
}
