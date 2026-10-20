import { desc, eq, sql } from 'drizzle-orm';
import {
  LEVEL_IDS,
  WALLET_LEDGER_LIMIT,
  casesLeft,
  type AdminWalletLedgerEntryDto,
  type AdminWalletResponse,
  type LedgerKind,
  type LevelId,
  type ReuseFlagDto,
  type WalletAdjustInput,
  type WalletAdjustResponse,
  type WalletGiftsResponse,
  type WalletLedgerEntryDto,
  type WalletPageEntryDto,
  type WalletResponse,
} from '@casecapture/shared';
import type { Db } from '../db/client.js';
import { guard, guardExists, optimistic, queryRows, RETRY, runAtomic } from '../db/atomic.js';
import { isoOrNull, num } from '../db/sql.js';
import { users, walletLedger } from '../db/schema.js';
import { decodeOffsetCursor, encodeOffsetCursor } from '../lib/cursor.js';
import { ApiError } from '../lib/errors.js';
import { auditStmt, type AuditCtx } from './audit.js';
import { getCreditsSettings } from './consoleSettings.js';
import { syncBalanceStmt } from './quota.js';
import { getLevelInfo } from './levels.js';
import { GIFT_REASON_SQL, giftEntryOf } from './rewards.js';

type LedgerRow = typeof walletLedger.$inferSelect;

const toEntry = (r: LedgerRow): WalletLedgerEntryDto => ({
  id: r.id,
  kind: r.kind as LedgerKind,
  amount: r.amount,
  caseRef: r.caseRef,
  cycle: r.cycle,
  paymentRequestId: r.paymentRequestId,
  levelId: r.reason?.startsWith('level:') && LEVEL_IDS.includes(r.reason.slice(6) as LevelId) ? (r.reason.slice(6) as LevelId) : null,
  createdAt: r.createdAt.toISOString(),
});

/** The cached balance (piasters) of a dentist; 0 when the account does not exist. */
export async function getWalletBalance(db: Db, userId: string): Promise<number> {
  const [row] = await db.select({ balance: users.walletBalance }).from(users).where(eq(users.id, userId)).limit(1);
  return row?.balance ?? 0;
}

/**
 * The gift part of the wallet, in piasters: the 'bonus' rows that were gifts (a loyalty level, an invite, a campaign), not the
 * bonus that comes with a recharge (those rows have a payment request). One indexed SELECT on the dentist's own ledger rows.
 */
export async function giftPiasters(db: Db, userId: string): Promise<number> {
  const [row] = await queryRows<{ n: unknown }>(
    db,
    sql`select coalesce(sum(amount), 0) as n from wallet_ledger
      where user_id = ${userId} and kind = 'bonus' and payment_request_id is null
        and ${GIFT_REASON_SQL}`,
  );
  return num(row?.n);
}

/**
 * Gift CASES earned so far. The ledger keeps piasters and prices can change, so this is the gifts divided by TODAY's price per
 * case, rounded down: honest enough for "4 gift cases earned so far". 0 when the price is not above zero.
 */
export const giftCases = (piasters: number, pricePerCase: number): number => (pricePerCase > 0 && piasters > 0 ? Math.floor(piasters / pricePerCase) : 0);

/**
 * GET /v1/wallet/gifts: the newest 100 gifts (bonus rows that are not part of a recharge and have a KNOWN gift reason), each as what it was for, its size in
 * cases and when. At most two database calls (the price per case, then one select). The raw reason text is never returned: an admin adjustment's note can
 * never reach this list (adjustments are not 'bonus' rows, and a row whose reason is not a known gift kind is left out).
 */
export async function getWalletGifts(db: Db, userId: string): Promise<WalletGiftsResponse> {
  const { pricePerCase } = await getCreditsSettings(db);
  const rows = await queryRows<{ id: unknown; amount: unknown; reason: unknown; created_at: unknown }>(
    db,
    sql`select id, amount, reason, created_at from wallet_ledger
      where user_id = ${userId} and kind = 'bonus' and payment_request_id is null and ${GIFT_REASON_SQL}
      order by created_at desc, id desc limit 100`,
  );
  return {
    gifts: rows.flatMap((r) => {
      const gift = giftEntryOf(r, pricePerCase);
      return gift ? [gift] : [];
    }),
  };
}

/** What GET /v1/wallet returns: the balance, what it buys, the bonus tiers and the newest ledger rows (no admin ids or admin-written text). */
export async function getWallet(db: Db, userId: string): Promise<WalletResponse> {
  const [credits, balance, rows, level, gifts, pageRows] = await Promise.all([
    getCreditsSettings(db),
    getWalletBalance(db, userId),
    db.select().from(walletLedger).where(eq(walletLedger.userId, userId)).orderBy(desc(walletLedger.createdAt), desc(walletLedger.id)).limit(WALLET_LEDGER_LIMIT),
    getLevelInfo(db, userId),
    giftPiasters(db, userId),
    // The patient pages, shared team cases and case videos that cost no credits (a free first one, or a case of the plan, the trial or a pack): the wallet rows above list the ones it paid.
    queryRows<{ id: unknown; kind: unknown; source: unknown; counted_at: unknown }>(
      db,
      sql`select id, kind, source, counted_at from quota_ledger where user_id = ${userId} and kind in ('patient_page', 'team_case', 'video', 'video_clean', 'share_extra', 'share_download') and source in ('free_page', 'free_team', 'free_video', 'trial', 'plan', 'bonus') order by counted_at desc, id desc limit 20`,
    ),
  ]);
  return {
    balance,
    negative: balance < 0,
    pricePerCase: credits.pricePerCase,
    casesLeft: casesLeft(balance, credits.pricePerCase),
    giftsEarned: giftCases(gifts, credits.pricePerCase),
    enabled: credits.enabled,
    minTopup: credits.minTopup,
    topupAmounts: credits.topupAmounts,
    tiers: credits.tiers.map((t) => ({ pay: t.pay, bonus: t.bonus })),
    level,
    currency: 'EGP',
    ledger: rows.map(toEntry),
    pages: pageRows.map((r) => ({ id: String(r.id), kind: (r.kind === 'team_case' ? 'team_case' : r.kind === 'video' ? 'video' : r.kind === 'video_clean' ? 'video_clean' : r.kind === 'share_extra' ? 'share_extra' : r.kind === 'share_download' ? 'share_download' : 'patient_page') as 'patient_page' | 'team_case' | 'video' | 'video_clean' | 'share_extra' | 'share_download', source: String(r.source) as WalletPageEntryDto['source'], at: num(r.counted_at) })),
  };
}

/** Cycles that started because the photos were replaced ("reused case" flags) of one dentist. */
export async function reuseFlagCount(db: Db, userId: string): Promise<number> {
  const [row] = await queryRows<{ n: unknown }>(db, sql`select count(*) as n from quota_ledger where user_id = ${userId} and cycle > 1 and reason = 'photos_replaced'`);
  return num(row?.n);
}

async function reuseCases(db: Db, userId: string, limit: number): Promise<ReuseFlagDto[]> {
  const rows = await queryRows<{ case_uuid: string; cycle: unknown; at: unknown }>(
    db,
    sql`select case_uuid, cycle, coalesce(event_at, counted_at) as at from quota_ledger
      where user_id = ${userId} and cycle > 1 and reason = 'photos_replaced'
      order by counted_at desc, id desc limit ${limit}`,
  );
  return rows.map((r) => ({ caseRef: r.case_uuid, cycle: num(r.cycle), at: isoOrNull(r.at)! }));
}

/** The full wallet page of one dentist in the console: balance, reuse flags and the whole history (newest first, paged). */
export async function getAdminWallet(db: Db, userId: string, opts: { cursor?: string; limit?: number } = {}): Promise<AdminWalletResponse> {
  const limit = Math.min(Math.max(opts.limit ?? 50, 1), 100);
  const offset = decodeOffsetCursor(opts.cursor);
  const [credits, balance, flags, cases, rows] = await Promise.all([
    getCreditsSettings(db),
    getWalletBalance(db, userId),
    reuseFlagCount(db, userId),
    reuseCases(db, userId, 20),
    db
      .select({ row: walletLedger, actorName: users.name })
      .from(walletLedger)
      .leftJoin(users, eq(walletLedger.actorId, users.id))
      .where(eq(walletLedger.userId, userId))
      .orderBy(desc(walletLedger.createdAt), desc(walletLedger.id))
      .limit(limit + 1)
      .offset(offset),
  ]);
  const ledger: AdminWalletLedgerEntryDto[] = rows.slice(0, limit).map(({ row, actorName }) => ({
    ...toEntry(row),
    actor: row.actorId ? { id: row.actorId, name: actorName ?? '' } : null,
    reason: row.reason,
  }));
  return {
    balance,
    negative: balance < 0,
    pricePerCase: credits.pricePerCase,
    reuseFlags: flags,
    reuseCases: cases,
    ledger,
    nextCursor: rows.length > limit ? encodeOffsetCursor(offset + limit) : null,
  };
}

/**
 * A manual correction by staff: adds (or, with a negative amount, takes away) credit, with a reason, and records it in the
 * audit log. One guarded atomic batch: the ledger row, the cached balance and the audit row are written together or not at
 * all. A deduction can never take the balance below zero: the batch re-checks the balance itself, so a charge that lands
 * between our read and the write makes it start again on the new balance (and answer 409 if it no longer fits).
 */
export async function adjustWallet(db: Db, ctx: AuditCtx, userId: string, input: WalletAdjustInput): Promise<WalletAdjustResponse> {
  const { amount, reason } = input;
  return optimistic(async () => {
    const [user] = await db.select({ id: users.id, balance: users.walletBalance }).from(users).where(eq(users.id, userId)).limit(1);
    if (!user) throw new ApiError(404, 'not_found', 'User not found.');
    if (amount < 0 && user.balance + amount < 0) {
      throw new ApiError(409, 'insufficient_balance', 'The wallet balance is too low for this deduction.');
    }
    const entryId = crypto.randomUUID();
    const createdAt = new Date(ctx.now);
    const done = await runAtomic(db, [
      guardExists(db, sql`select 1 from ${users} where ${users.id} = ${userId}`),
      ...(amount < 0 ? [guard(db, sql`(select ${users.walletBalance} from ${users} where ${users.id} = ${userId}) + ${amount} >= 0`)] : []),
      db.insert(walletLedger).values({ id: entryId, userId, kind: 'adjustment', amount, actorId: ctx.actorId, reason, createdAt }),
      syncBalanceStmt(db, userId),
      auditStmt(db, ctx, 'wallet.adjust', { type: 'user', id: userId }, { balance: user.balance }, null, { amount, reason, entryId }),
    ]);
    if (!done) return RETRY;
    const [actor] = ctx.actorId ? await db.select({ name: users.name }).from(users).where(eq(users.id, ctx.actorId)).limit(1) : [];
    return {
      balance: await getWalletBalance(db, userId),
      entry: {
        id: entryId,
        kind: 'adjustment' as const,
        amount,
        caseRef: null,
        cycle: null,
        paymentRequestId: null,
        levelId: null,
        createdAt: createdAt.toISOString(),
        actor: ctx.actorId ? { id: ctx.actorId, name: actor?.name ?? '' } : null,
        reason,
      },
    };
  });
}
