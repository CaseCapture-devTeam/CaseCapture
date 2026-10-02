import { and, desc, eq, sql } from 'drizzle-orm';
import type { ChargeReason, ChargeRequest, NoAllowanceReason } from '@casecapture/shared';
import type { Db } from '../db/client.js';
import { optimistic, runAtomicProbe, RETRY, type BatchItem } from '../db/atomic.js';
import { quotaLedger } from '../db/schema.js';
import { DAY_MS } from '../lib/billingMath.js';
import { getAppSettings } from './settings.js';
import { getEntitlementDetail } from './entitlement.js';
import { getCreditsSettings, getEngagementSettings } from './consoleSettings.js';
import { canStartQueuedRenewal, chargeCaseStmts, queuedStartDeferSql } from './quota.js';
import { startQueuedNow } from './queuedStart.js';
import { referralRewardOnChargeStmts } from './referrals.js';

export type OnlineChargeResult =
  | { ok: true; alreadyCharged: boolean; source: 'trial' | 'plan' | 'bonus' | 'wallet'; charged: number; cycle: number; reason: ChargeReason; chargedAt: number }
  | { ok: false; reason: NoAllowanceReason; canTopUp: boolean };

type LedgerRow = typeof quotaLedger.$inferSelect;

const toOk = (row: LedgerRow, alreadyCharged: boolean): OnlineChargeResult => ({
  ok: true,
  alreadyCharged,
  source: row.source as 'trial' | 'plan' | 'bonus' | 'wallet',
  charged: row.charged,
  cycle: row.cycle,
  reason: (row.reason as ChargeReason | null) ?? (row.cycle === 1 ? 'first' : 'photos_replaced'),
  chargedAt: (row.eventAt ?? row.countedAt).getTime(),
});

/**
 * A device asks the server to authorise a NEW case (a new charge cycle) while it is online (`POST /v1/charges`).
 *
 *  1. READ (plain selects): the case's latest charge. Decide which cycle this is:
 *       - never charged: the cycle the device asked for;
 *       - the device asks for the next cycle ('photos_replaced'): charge latest + 1. A 'window_expired' request is only
 *         believed when the server's own clock agrees (a wrong device clock cannot cost a case);
 *       - the device asks for a cycle that was already charged (a retry, or another device did it): a repeat, nothing is
 *         taken, unless the free window of that charge is over, in which case the server moves on to latest + 1
 *         ('window_expired'), whatever cycle the device claimed.
 *  2. WRITE: ONE batch. The ledger row is chosen INSIDE the statement (trial, plan, extra pack, wallet, in that order) and
 *     is written only when a real allowance covers it (`requireAllowance`): never an overage row, never a negative wallet.
 *     The wallet charge row and the cached balance are written in the same batch. The unique (user, case, cycle) index with
 *     ON CONFLICT DO NOTHING makes the same case and cycle count once however many requests arrive together, and because
 *     statements of different requests never interleave, two requests competing for the last allowance cannot both win.
 *     When the owner pays the invite reward on the first export and this is the invited dentist's first charge, the invite reward statements (`referralRewardOnChargeStmts`) are appended
 *     to the SAME batch, so the charge and the reward are written together or not at all. Those statements carry settings guards:
 *     when one trips (the owner saved the settings in between) nothing was written, and the whole flow starts again (`optimistic`).
 *  3. READ the row for that case and cycle back: ours = charged now; another event id = somebody else got there first
 *     (a repeat); nothing = no allowance (402).
 */
export function chargeOnline(db: Db, userId: string, input: ChargeRequest, now: number): Promise<OnlineChargeResult> {
  return optimistic(() => chargeOnlineOnce(db, userId, input, now));
}

async function chargeOnlineOnce(db: Db, userId: string, input: ChargeRequest, now: number): Promise<OnlineChargeResult | typeof RETRY> {
  const settings = await getAppSettings(db);
  const credits = await getCreditsSettings(db);
  const engagement = await getEngagementSettings(db);
  const { levels } = engagement;
  const windowMs = credits.freeWindowDays * DAY_MS;

  const [latest] = await db
    .select()
    .from(quotaLedger)
    .where(and(eq(quotaLedger.userId, userId), eq(quotaLedger.caseUuid, input.caseRef)))
    .orderBy(desc(quotaLedger.cycle))
    .limit(1);

  let cycle = input.cycle;
  let reason: ChargeReason = input.reason;
  if (latest) {
    const expired = now > (latest.eventAt ?? latest.countedAt).getTime() + windowMs;
    if (input.cycle > latest.cycle) {
      if (input.reason === 'window_expired' && !expired) return toOk(latest, true);
      cycle = latest.cycle + 1;
    } else if (expired) {
      cycle = latest.cycle + 1;
      reason = 'window_expired';
    } else {
      return toOk(latest, true);
    }
  }

  let { ent, current } = await getEntitlementDetail(db, userId, now, settings);
  // Two rounds at most: the first charges from what the dentist has now; when a paid renewal had to be started first, the second charges from it.
  for (let round = 0; round < 2; round++) {
    const eventId = crypto.randomUUID();
    // A paid renewal waiting in the queue starts the moment the plan's own cases run out (see `startQueuedNow`). Whether that COULD apply is known
    // from the entitlement alone; whether it DOES (cases all used AND a renewal waits) is decided inside the charge batch, so the normal charge
    // costs no extra database call. When it does apply, the charge writes nothing and the probe (the first statement) tells us so.
    const startQueued = canStartQueuedRenewal(ent);
    const probe = startQueued ? [db.all(sql`select 1 as deferred where ${queuedStartDeferSql(userId, ent, now)}`) as unknown as BatchItem<'sqlite'>] : [];
    const items: BatchItem<'sqlite'>[] = [
      ...probe,
      ...chargeCaseStmts(db, userId, { caseUuid: input.caseRef, eventId, cycle, reason, at: now }, { ent, credits, now, requireAllowance: true, levels, startQueuedRenewal: startQueued }),
      ...(await referralRewardOnChargeStmts(db, userId, eventId, now, engagement)),
    ];
    // not ok = a settings guard tripped and NOTHING was written (not even the charge): start again with the new settings.
    const written = await runAtomicProbe(db, items, startQueued ? 0 : null);
    if (!written.ok) return RETRY;

    const [row] = await db
      .select()
      .from(quotaLedger)
      .where(and(eq(quotaLedger.userId, userId), eq(quotaLedger.caseUuid, input.caseRef), eq(quotaLedger.cycle, cycle)))
      .limit(1);
    if (row) return toOk(row, row.eventId !== eventId);
    if (!startQueued || written.probe.length === 0) {
      return { ok: false, reason: ent.isTrial ? 'trial_exhausted' : 'limit_reached', canTopUp: credits.enabled && credits.pricePerCase > 0 };
    }
    // Nothing was written because the plan's cases are used up and a paid renewal waits: start it, then charge again from the NEW subscription
    // (never from a pack or the wallet). If somebody else changed the dentist's subscriptions at the same moment (an approval, a console action,
    // another charge that started the same renewal), the state is new: start the whole flow again.
    if (round > 0 || !current) return RETRY;
    const started = await startQueuedNow(db, userId, now, current, settings, ent.trialLimit);
    if (!started) return RETRY;
    ent = started;
    current = undefined;
  }
  return RETRY;
}
