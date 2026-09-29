import { and, eq, gte, lt, sql } from 'drizzle-orm';
import type { Db, DbExecutor } from '../db/client.js';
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

/** Read a user's quota consumption from the ledger. Accepts a transaction as `db`. */
export async function getUsage(conn: Db | DbExecutor, userId: string, ent: Entitlement): Promise<Usage> {
  // Db and DbExecutor share the same select() surface; the union itself is not callable in TypeScript.
  const db = conn as DbExecutor;
  const [trial] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(quotaLedger)
    .where(and(eq(quotaLedger.userId, userId), eq(quotaLedger.source, 'trial')));

  let usedThisPeriod = 0;
  if (!ent.isTrial) {
    const [row] = await db
      .select({ n: sql<number>`count(*)::int` })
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
    .select({ n: sql<number>`coalesce(sum(${bonusCredits.cases}), 0)::int` })
    .from(bonusCredits)
    .where(eq(bonusCredits.userId, userId));
  const [consumed] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(quotaLedger)
    .where(and(eq(quotaLedger.userId, userId), eq(quotaLedger.source, 'bonus')));

  return {
    trialUsed: trial?.n ?? 0,
    usedThisPeriod,
    bonusRemaining: Math.max(0, (granted?.n ?? 0) - (consumed?.n ?? 0)),
  };
}
