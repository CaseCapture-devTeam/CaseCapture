import { and, eq, sql } from 'drizzle-orm';
import type { AdminPaymentRequestDto } from '@casecapture/shared';
import type { Db } from '../db/client.js';
import { guard, guardExists, optimistic, queryRows, RETRY, type BatchItem } from '../db/atomic.js';
import { num } from '../db/sql.js';
import { bonusCredits, paymentRequests, subscriptions, walletLedger } from '../db/schema.js';
import { ApiError } from '../lib/errors.js';
import { auditStmt, type AuditCtx } from './audit.js';
import { emailInfo, loadRequestJoin, requestName, sendUserEmail, toAdminPaymentRequestDto, type BillingDeps, type RequestRow } from './billing.js';
import { userRejectedEmail } from './billingEmails.js';
import { notificationStmt } from './notifications.js';
import { noticePushStmt, runAtomicPush } from './pushNotify.js';
import { emitNudge } from './live.js';
import { syncBalanceStmt } from './quota.js';

/** The note the dentist and the owner see when the credits were already spent and could not be taken back. */
export const UNDO_USED_NOTE = 'auto approval undone, credits already used';
/** The note when the credits were still untouched and have been taken back. */
export const UNDO_REVERSED_NOTE = 'auto approval undone, credits taken back';

interface Plan {
  /** The statements that take the credits back; null = they were already used (or cannot be taken back cleanly), the request is only marked. */
  reverse: BatchItem<'sqlite'>[] | null;
}

/** What it takes to give back a top-up: nothing charged since, and the wallet still holds at least what the request credited. */
async function planTopup(db: Db, req: RequestRow, at: number): Promise<Plan> {
  const [credited] = await queryRows<{ n: unknown }>(db, sql`select coalesce(sum(amount), 0) as n from wallet_ledger where payment_request_id = ${req.id} and kind in ('topup', 'bonus')`);
  const total = num(credited?.n);
  const [state] = await queryRows<{ balance: unknown; charges: unknown }>(
    db,
    sql`select (select wallet_balance from users where id = ${req.userId}) as balance,
        (select count(*) from wallet_ledger where user_id = ${req.userId} and kind = 'charge' and created_at >= ${req.decidedAt?.getTime() ?? 0}) as charges`,
  );
  if (total <= 0 || num(state?.balance) < total || num(state?.charges) > 0) return { reverse: null };
  const since = req.decidedAt?.getTime() ?? 0;
  return {
    reverse: [
      // Still true when the batch runs: nothing was charged since the approval, and the wallet still holds what we take back.
      guard(db, sql`(select count(*) from wallet_ledger where user_id = ${req.userId} and kind = 'charge' and created_at >= ${since}) = 0`),
      guard(db, sql`(select wallet_balance from users where id = ${req.userId}) >= ${total}`),
      db.insert(walletLedger).values({ userId: req.userId, kind: 'adjustment', amount: -total, paymentRequestId: req.id, actorId: null, reason: 'auto approval undone', createdAt: new Date(at) }),
      syncBalanceStmt(db, req.userId),
    ],
  };
}

/** A pack is given back when no bonus case was used since the approval. */
async function planPack(db: Db, req: RequestRow): Promise<Plan> {
  const [bonus] = await db.select({ id: bonusCredits.id }).from(bonusCredits).where(eq(bonusCredits.source, `pack:${req.id}`)).limit(1);
  if (!bonus) return { reverse: null };
  const since = req.decidedAt?.getTime() ?? 0;
  const used = sql`(select count(*) from quota_ledger where user_id = ${req.userId} and source = 'bonus' and counted_at >= ${since})`;
  const [row] = await queryRows<{ n: unknown }>(db, sql`select ${used} as n`);
  if (num(row?.n) > 0) return { reverse: null };
  return { reverse: [guard(db, sql`${used} = 0`), db.delete(bonusCredits).where(eq(bonusCredits.id, bonus.id))] };
}

/**
 * A plan payment is given back when the subscription it made is still unused (no plan case counted since it started), replaced nothing (it was not an upgrade
 * or an early renewal: those ended another subscription, which we do not bring back) and nothing was queued behind it.
 */
async function planPlan(db: Db, req: RequestRow, at: number): Promise<Plan> {
  const [sub] = await db.select().from(subscriptions).where(eq(subscriptions.sourceRequestId, req.id)).limit(1);
  if (!sub || (sub.status !== 'active' && sub.status !== 'scheduled') || sub.endsAt.getTime() <= at) return { reverse: null };
  const start = sub.startsAt.getTime();
  const check = sql`(select count(*) from quota_ledger where user_id = ${req.userId} and source = 'plan' and counted_at >= ${start})
    + (select count(*) from subscriptions where user_id = ${req.userId} and id <> ${sub.id} and ((ended_reason in ('upgraded', 'renewed_early') and ends_at = ${start}) or (status in ('active', 'scheduled') and starts_at >= ${sub.endsAt.getTime()})))`;
  const [row] = await queryRows<{ n: unknown }>(db, sql`select ${check} as n`);
  if (num(row?.n) > 0) return { reverse: null };
  const endsAt = new Date(Math.max(start, Math.min(at, sub.endsAt.getTime())));
  return {
    reverse: [
      guardExists(db, sql`select 1 from ${subscriptions} where ${subscriptions.id} = ${sub.id} and ${subscriptions.status} = ${sub.status} and ${subscriptions.endsAt} = ${sub.endsAt.getTime()}`),
      guard(db, sql`(${check}) = 0`),
      db.update(subscriptions).set({ status: 'cancelled', endsAt, endedReason: 'admin_cancelled', updatedAt: new Date(at) }).where(eq(subscriptions.id, sub.id)),
    ],
  };
}

/**
 * Undo an AUTOMATIC approval, while its undo window is open (`undo_until`). ONE batch: the credits are taken back when they are still untouched,
 * the request becomes `rejected` with a note, an audit row `payment.auto_undone` and a notice to the dentist. When the credits were already used they stay
 * with the dentist: only the request is marked (`admin_note`: "auto approval undone, credits already used") so the owner sees which accounts to follow up.
 */
export async function undoAutoApproval(deps: BillingDeps, ctx: AuditCtx, requestId: string): Promise<AdminPaymentRequestDto> {
  const { db } = deps;
  const at = ctx.now;

  const done = await optimistic(async () => {
    const [req] = await db.select().from(paymentRequests).where(eq(paymentRequests.id, requestId)).limit(1);
    if (!req) throw new ApiError(404, 'not_found', 'Payment request not found.');
    if (req.status !== 'approved' || !req.autoApprovedAt) throw new ApiError(409, 'not_auto_approved', 'Only a request the system approved by itself can be undone this way.');
    if (!req.undoUntil || req.undoUntil.getTime() <= at) throw new ApiError(409, 'undo_window_over', 'The time to undo this automatic approval is over.');

    const plan = req.kind === 'topup' ? await planTopup(db, req, at) : req.kind === 'pack' ? await planPack(db, req) : await planPlan(db, req, at);
    const note = plan.reverse ? UNDO_REVERSED_NOTE : UNDO_USED_NOTE;
    const before = (await loadRequestJoin(db, req.id))!;
    const items: BatchItem<'sqlite'>[] = [
      // Still an automatic approval whose window is open, exactly as we read it.
      guardExists(db, sql`select 1 from ${paymentRequests} where ${paymentRequests.id} = ${req.id} and ${paymentRequests.status} = 'approved' and ${paymentRequests.undoUntil} = ${req.undoUntil.getTime()} and ${paymentRequests.undoUntil} > ${at}`),
      ...(plan.reverse ?? []),
      db
        .update(paymentRequests)
        .set({ status: 'rejected', adminNote: note, decidedBy: ctx.actorId, decidedAt: new Date(at), undoUntil: null, updatedAt: new Date(at) })
        .where(and(eq(paymentRequests.id, req.id), eq(paymentRequests.status, 'approved'))),
      auditStmt(
        db,
        ctx,
        'payment.auto_undone',
        { type: 'payment_request', id: req.id },
        { status: 'approved' },
        { status: 'rejected' },
        { userId: req.userId, kind: req.kind, amount: req.amount, referenceCode: req.referenceCode, reversed: plan.reverse !== null, note },
      ),
      notificationStmt(db, req.userId, 'payment_rejected', { requestId: req.id, referenceCode: req.referenceCode, kind: req.kind, name: requestName(before), amount: req.amount, note }, at),
    ];
    const ok = await runAtomicPush(db, items, noticePushStmt(db, { now: at, recipient: req.userId, types: ['payment_rejected'] }));
    if (!ok) return RETRY;
    emitNudge(req.userId, 'licence');
    const join = (await loadRequestJoin(db, req.id))!;
    return { join, note };
  });

  await sendUserEmail(deps, done.join.user.email, userRejectedEmail({ ...emailInfo(done.join), note: done.note }));
  return toAdminPaymentRequestDto(done.join);
}
