import { and, eq, gte, lt, sql } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { bonusCredits, quotaLedger } from '../db/schema.js';
import type { Entitlement } from './entitlement.js';

export interface Usage {
  /** Ledger rows counted against the free trial. */
  trialUsed: number;
  /** Ledger rows counted against the plan inside the current period. */
  usedThisPeriod: number;
  /** Purchased extra cases not yet consumed. */
  bonusRemaining: number;
}

/** Cases charged to the PLAN allowance (not pack cases, not wallet credits) with `counted_at` in [start, end). A new subscription means a new window, so its count starts at 0. */
export async function countPlanCases(conn: Db, userId: string, start: number, end: number): Promise<number> {
  const [row] = await conn
    .select({ n: sql<number>`count(*)` })
    .from(quotaLedger)
    .where(and(eq(quotaLedger.userId, userId), eq(quotaLedger.source, 'plan'), gte(quotaLedger.countedAt, new Date(start)), lt(quotaLedger.countedAt, new Date(end))));
  return Number(row?.n ?? 0);
}

/** Read a user's quota consumption from the ledger.  */
export async function getUsage(conn: Db, userId: string, ent: Entitlement): Promise<Usage> {
  const db = conn;
  const [trial] = await db
    .select({ n: sql<number>`count(*)` })
    .from(quotaLedger)
    .where(and(eq(quotaLedger.userId, userId), eq(quotaLedger.source, 'trial')));

  let usedThisPeriod = 0;
  if (!ent.isTrial) {
    const [row] = await db
      .select({ n: sql<number>`count(*)` })
      .from(quotaLedger)
      .where(
        and(
          eq(quotaLedger.userId, userId),
          eq(quotaLedger.source, 'plan'),
          gte(quotaLedger.countedAt, new Date(ent.periodStart)),
          lt(quotaLedger.countedAt, new Date(ent.periodEnd)),
        ),
      );
    usedThisPeriod = row?.n ?? 0;
  }

  const [granted] = await db
    .select({ n: sql<number>`coalesce(sum(${bonusCredits.cases}), 0)` })
    .from(bonusCredits)
    .where(eq(bonusCredits.userId, userId));
  const [consumed] = await db
    .select({ n: sql<number>`count(*)` })
    .from(quotaLedger)
    .where(and(eq(quotaLedger.userId, userId), eq(quotaLedger.source, 'bonus')));

  return {
    trialUsed: trial?.n ?? 0,
    usedThisPeriod,
    bonusRemaining: Math.max(0, (granted?.n ?? 0) - (consumed?.n ?? 0)),
  };
}
