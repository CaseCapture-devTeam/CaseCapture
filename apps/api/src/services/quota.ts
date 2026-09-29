import { and, eq } from 'drizzle-orm';
import type { DbExecutor } from '../db/client.js';
import { quotaLedger } from '../db/schema.js';
import type { Entitlement } from './entitlement.js';
import { getUsage, type Usage } from './usage.js';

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
 * Record that a case consumed quota. Idempotent: UNIQUE(user, case) means a case is
 * counted once, ever. Returns true when a new ledger row was written.
 */
export async function recordCountedCase(
  tx: DbExecutor,
  userId: string,
  input: { caseUuid: string; eventId: string },
  ent: Entitlement,
  now: number,
): Promise<boolean> {
  const existing = await tx
    .select({ id: quotaLedger.id })
    .from(quotaLedger)
    .where(and(eq(quotaLedger.userId, userId), eq(quotaLedger.caseUuid, input.caseUuid)))
    .limit(1);
  if (existing.length > 0) return false;

  const usage = await getUsage(tx, userId, ent);
  const { source, overage } = chooseSource(ent, usage);
  const inserted = await tx
    .insert(quotaLedger)
    .values({
      userId,
      caseUuid: input.caseUuid,
      eventId: input.eventId,
      source,
      periodStart: source === 'plan' && !ent.isTrial ? new Date(ent.periodStart) : null,
      countedAt: new Date(now),
      overage,
    })
    .onConflictDoNothing({ target: [quotaLedger.userId, quotaLedger.caseUuid] })
    .returning({ id: quotaLedger.id });
  return inserted.length > 0;
}
