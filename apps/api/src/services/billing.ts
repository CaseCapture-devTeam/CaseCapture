import { and, desc, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import { STAFF_ROLES, topupCredit, yearlyPoolCases } from '@casecapture/shared';
import type {
  AdminPaymentRequestDto,
  BillingCycle,
  CurrentPlanSnapshot,
  PaymentPreview,
  PaymentPreviewInput,
  PaymentRequestDto,
  PaymentKind,
  PaymentRequestFields,
  PaymentStatus,
  ReceiptMime,
} from '@casecapture/shared';
import type { AppDeps } from '../app.js';
import type { Db } from '../db/client.js';
import { guard, guardExists, guardMissing, isGuardFailure, isUniqueViolation, optimistic, RETRY, type BatchItem } from '../db/atomic.js';
import { likeCi, likePattern } from '../db/sql.js';
import { bonusCredits, files, packs, paymentRequests, plans, quotaLedger, subscriptions, users, walletLedger } from '../db/schema.js';
import { ApiError } from '../lib/errors.js';
import { offersBilling, planCasesCanRunOut, planCasesUsedUp, planOutcome, priceFor, type CurrentSubscriptionInfo, type PlanOutcome } from '../lib/billingMath.js';
import { allowanceWindow } from '../lib/period.js';
import { retryClock } from '../lib/clock.js';
import { generateReferenceCode } from '../lib/referenceCode.js';
import { getEntitlement } from './entitlement.js';
import { countPlanCases, getUsage } from './usage.js';
import { getAppSettings } from './settings.js';
import { adminNewRequestEmail, userApprovedEmail, userRejectedEmail, type RequestEmailInfo } from './billingEmails.js';
import { getCurrentSubscription, getQueuedSubscriptions, planCasesStartedBefore, settleAndFingerprint, subscriptionsFingerprintSql, type PlanRow } from './subscriptions.js';
import { notificationStmt } from './notifications.js';
import { noticePushStmt, runAtomicPush } from './pushNotify.js';
import { newStorageKey } from './files.js';
import { auditStmt, type AuditCtx } from './audit.js';
import { getAllRolePermissions } from './permissions.js';
import { getCreditsSettings, groupGuards } from './consoleSettings.js';
import { syncBalanceStmt } from './quota.js';
import { emitNudge } from './live.js';
import { referralRewardOnPaymentStmts } from './referrals.js';
import { getWalletBalance } from './wallet.js';

export type BillingDeps = Pick<AppDeps, 'db' | 'mailer' | 'config' | 'now' | 'storage'>;

type PackRow = typeof packs.$inferSelect;
type RequestRow = typeof paymentRequests.$inferSelect;
type FileRow = typeof files.$inferSelect;
type UserRow = typeof users.$inferSelect;

const iso = (ms: number) => new Date(ms).toISOString();

/** How a wallet top-up is named in notices and emails. */
const TOPUP_NAME = { en: 'Credit recharge', ar: 'شحن رصيد' } as const;

function fieldError(path: string, code: string): ApiError {
  return new ApiError(422, 'validation_failed', 'Some fields are invalid.', [{ path, code }]);
}

// ---------------------------------------------------------------- preview

export interface PreparedRequest {
  preview: PaymentPreview;
  snapshot: CurrentPlanSnapshot;
  plan: PlanRow | null;
  pack: PackRow | null;
  billing: BillingCycle | null;
}

function currentInfo(sub: { planId: string; billing: string; startsAt: Date; endsAt: Date; pricePaid: number }, plan: PlanRow, allowance: CurrentAllowance | null): CurrentSubscriptionInfo {
  return {
    planId: plan.id,
    priceMonthly: plan.priceMonthly,
    priceYearly: plan.priceYearly,
    billing: sub.billing as BillingCycle,
    startsAt: sub.startsAt.getTime(),
    endsAt: sub.endsAt.getTime(),
    pricePaid: sub.pricePaid,
    // A yearly pool: what is left of it decides how much an upgrade converts (the smaller of the time left and the cases left).
    pool: allowance?.pooled && allowance.limit !== null ? { cases: allowance.limit, left: Math.max(0, allowance.limit - allowance.used) } : null,
  };
}

/** The plan allowance of the subscription in force: its limit and what was used inside the current allowance window. */
interface CurrentAllowance {
  /** Cases of the window: the plan's cases per month, or the yearly pool; null = unlimited. */
  limit: number | null;
  /** Plan cases (never pack cases or wallet credits) counted in [periodStart, periodEnd). */
  used: number;
  periodStart: number;
  periodEnd: number;
  /** true = a yearly pool (one window for the whole subscription). */
  pooled: boolean;
}

/**
 * The cases of a YEARLY plan payment as ONE pool: the size promised when the dentist asked (`stored`, from the saved preview) when there is
 * one, otherwise worked out from the plan now (a request made before pools existed). null = no pool (monthly billing, or an unlimited plan).
 */
function poolFor(plan: PlanRow, billing: BillingCycle, stored?: number | null): number | null {
  if (billing !== 'yearly' || plan.casesPerMonth === null) return null;
  if (typeof stored === 'number' && Number.isInteger(stored) && stored > 0) return stored;
  return yearlyPoolCases(plan.casesPerMonth, plan.yearlyBonusCases);
}

/** The pool a saved request promised (null when it promised none or was made before pools existed). */
const storedPoolOf = (preview: unknown): number | null => {
  const value = (preview as { poolCases?: unknown } | null)?.poolCases;
  return typeof value === 'number' ? value : null;
};

/**
 * Work out when a plan would start/end for this dentist right now (used by both preview and approval).
 * Besides the dates it reads how much of the current plan's allowance is used (this month's cases, or a yearly pool): when it is ALL used
 * (and the rules of `planCasesUsedUp` hold) a renewal starts now instead of waiting for the current period to end.
 * `settled: true` = the caller has just run `settleAndFingerprint` for this `now` (approval: the fingerprint is read BEFORE these reads).
 */
async function planOutcomeFor(conn: Db, userId: string, plan: PlanRow, billing: BillingCycle, now: number, opts: { settled?: boolean } = {}) {
  const current = await getCurrentSubscription(conn, userId, now, opts);
  const queued = await getQueuedSubscriptions(conn, userId, now);
  const lastQueuedEnd = queued.length > 0 ? Math.max(...queued.map((q) => q.sub.endsAt.getTime())) : null;
  let allowance: CurrentAllowance | null = null;
  if (current) {
    // The same window the licence uses (see getEntitlement and `allowanceWindow`): the month, or the whole year of a yearly pool.
    const window = allowanceWindow(current.sub, current.plan.casesPerMonth, now);
    allowance = { limit: window.limit, used: await countPlanCases(conn, userId, window.start, window.end), periodStart: window.start, periodEnd: window.end, pooled: window.pooled };
  }
  const info = current ? currentInfo(current.sub, current.plan, allowance) : null;
  const currentUsedUp = !!info && !!allowance && planCasesUsedUp(info, { monthlyLimit: allowance.limit, usedThisPeriod: allowance.used, periodEnd: allowance.periodEnd, pooled: allowance.pooled });
  // COULD the current plan's cases run out in a way that starts a waiting renewal early (a monthly plan or a pool, a finite limit, no long tail of extra days)?
  const canRunOut = !!info && !!allowance && planCasesCanRunOut(info, { monthlyLimit: allowance.limit, periodEnd: allowance.periodEnd, pooled: allowance.pooled });
  const outcome: PlanOutcome = planOutcome({
    now,
    current: info,
    lastQueuedEnd,
    target: { planId: plan.id, priceMonthly: plan.priceMonthly, priceYearly: plan.priceYearly },
    billing,
    currentUsedUp,
  });
  return { current, queued, outcome, allowance, currentUsedUp, canRunOut };
}

/**
 * The `PaymentPreview` of a plan payment: dates, upgrade / early-renewal flags, (queued renewals) the plan cases still left, and for a yearly
 * payment on a limited plan the pool. `fixedPool` = the pool a saved request promised (see `poolFor`); without it the pool is worked out from the plan now.
 */
function planPreview(
  plan: PlanRow,
  billing: BillingCycle,
  found: { current: { sub: { billing: string } } | undefined; outcome: PlanOutcome; allowance: CurrentAllowance | null; canRunOut: boolean },
  fixedPool?: number | null,
): PaymentPreview {
  const { current, outcome, allowance, canRunOut } = found;
  // "You still have N cases until then (and if you use them all first it starts right away)" is only true while the renewal waits behind a plan whose
  // cases CAN run out in the way that starts it (a monthly plan or a pool, a finite limit, no long tail of extra days: `planCasesCanRunOut`).
  // Otherwise the number is not sent, so no screen can promise an early start the server will not give.
  const casesLeft = outcome.scheduled && canRunOut && (current?.sub.billing === 'monthly' || allowance?.pooled) && allowance && allowance.limit !== null ? Math.max(0, allowance.limit - allowance.used) : null;
  return {
    kind: 'plan',
    amount: priceFor(plan, billing),
    isUpgrade: outcome.isUpgrade,
    extraDays: outcome.extraDays,
    startsAt: iso(outcome.startsAt),
    endsAt: iso(outcome.endsAt),
    scheduled: outcome.scheduled,
    renewsNow: outcome.renewedEarly,
    casesLeft,
    poolCases: poolFor(plan, billing, fixedPool),
  };
}

/**
 * What a dentist would pay and get for a plan (or pack) right now. The price always comes from our own plans/packs
 * tables - never from the client. Inactive or unknown plans/packs are rejected.
 */
export async function previewRequest(db: Db, userId: string, input: PaymentPreviewInput, now: number): Promise<PreparedRequest> {
  const settings = await getAppSettings(db);
  const ent = await getEntitlement(db, userId, now, settings);
  const usage = await getUsage(db, userId, ent);
  const snapshot: CurrentPlanSnapshot = {
    planId: ent.isTrial ? 'trial' : ent.plan.id,
    name: ent.plan.name,
    billing: ent.plan.billing,
    endsAt: ent.subscriptionEnd === null ? null : iso(ent.subscriptionEnd),
    trialRemaining: Math.max(0, ent.trialLimit - usage.trialUsed),
  };

  if (input.kind === 'topup') {
    const credits = await getCreditsSettings(db);
    if (!credits.enabled) throw new ApiError(409, 'credits_disabled', 'Pay-as-you-go top-ups are switched off.');
    if (input.topupAmount < credits.minTopup) throw fieldError('topupAmount', 'topup_below_minimum');
    return {
      preview: {
        kind: 'topup',
        amount: input.topupAmount,
        isUpgrade: false,
        extraDays: 0,
        startsAt: null,
        endsAt: null,
        scheduled: false,
        topup: topupCredit(input.topupAmount, credits.tiers),
      },
      snapshot,
      plan: null,
      pack: null,
      billing: null,
    };
  }

  if (input.kind === 'pack') {
    const [pack] = await db.select().from(packs).where(and(eq(packs.code, input.packCode), eq(packs.active, true), isNull(packs.removedAt))).limit(1);
    if (!pack) throw fieldError('packCode', 'pack_not_found');
    return {
      preview: { kind: 'pack', amount: pack.price, isUpgrade: false, extraDays: 0, startsAt: null, endsAt: null, scheduled: false },
      snapshot,
      plan: null,
      pack,
      billing: null,
    };
  }

  const [plan] = await db.select().from(plans).where(and(eq(plans.code, input.planCode), eq(plans.active, true), isNull(plans.removedAt))).limit(1);
  if (!plan) throw fieldError('planCode', 'plan_not_found');
  if (!offersBilling(plan, input.billing)) throw fieldError('billing', 'yearly_not_offered');
  const found = await planOutcomeFor(db, userId, plan, input.billing, now);
  return {
    preview: planPreview(plan, input.billing, found),
    snapshot,
    plan,
    pack: null,
    billing: input.billing,
  };
}

// ---------------------------------------------------------------- DTOs

interface RequestJoin {
  r: RequestRow;
  plan: PlanRow | null;
  pack: PackRow | null;
  file: FileRow;
  user: UserRow;
}

function selectRequests(conn: Db) {
  return conn
    .select({ r: paymentRequests, plan: plans, pack: packs, file: files, user: users })
    .from(paymentRequests)
    .leftJoin(plans, eq(paymentRequests.planId, plans.id))
    .leftJoin(packs, eq(paymentRequests.packId, packs.id))
    .innerJoin(files, eq(paymentRequests.receiptFileId, files.id))
    .innerJoin(users, eq(paymentRequests.userId, users.id));
}

export function toPaymentRequestDto({ r, plan, pack, file }: RequestJoin): PaymentRequestDto {
  return {
    id: r.id,
    kind: r.kind as PaymentRequestDto['kind'],
    planCode: plan?.code ?? null,
    planName: plan ? { en: plan.nameEn, ar: plan.nameAr } : null,
    billing: r.billing as BillingCycle | null,
    packCode: pack?.code ?? null,
    packName: pack ? { en: pack.nameEn, ar: pack.nameAr } : null,
    packCases: pack?.cases ?? null,
    topupAmount: r.topupAmount,
    topupBonus: r.topupBonus,
    amount: r.amount,
    method: r.method as PaymentRequestDto['method'],
    referenceCode: r.referenceCode,
    senderPhone: r.senderPhone,
    transactionRef: r.transactionRef,
    status: r.status as PaymentStatus,
    adminNote: r.adminNote,
    decidedAt: r.decidedAt ? r.decidedAt.toISOString() : null,
    createdAt: r.createdAt.toISOString(),
    preview: r.preview as PaymentPreview,
    receiptUrl: `/v1/payment-requests/${r.id}/receipt`,
    receiptMime: file.mime as ReceiptMime,
  };
}

export function toAdminPaymentRequestDto(row: RequestJoin): AdminPaymentRequestDto {
  return {
    ...toPaymentRequestDto(row),
    user: { id: row.user.id, name: row.user.name, phone: row.user.phone, email: row.user.email },
    currentPlan: row.r.currentPlanSnapshot as CurrentPlanSnapshot,
  };
}

async function loadRequestJoin(conn: Db, id: string): Promise<RequestJoin | undefined> {
  const rows = await selectRequests(conn).where(eq(paymentRequests.id, id)).limit(1);
  return rows[0] as RequestJoin | undefined;
}

/**
 * For every PENDING plan request in `rows`: what approving it would do right now (`outcome`), worked out from the dentist's data at
 * `now`. The stored `preview` stays as it was when they asked; it can be out of date (they may have used their last case since).
 * Without `now` nothing is added (callers that do not show dates, e.g. support, skip the extra reads).
 */
async function withOutcomeNow<T extends PaymentRequestDto>(db: Db, rows: RequestJoin[], dtos: T[], now: number | undefined): Promise<T[]> {
  if (now === undefined) return dtos;
  const out: T[] = [];
  for (const [i, dto] of dtos.entries()) {
    const row = rows[i]!;
    if (row.r.status !== 'pending' || row.r.kind !== 'plan' || !row.plan || !row.r.billing) {
      out.push(dto);
      continue;
    }
    const billing = row.r.billing as BillingCycle;
    if (!offersBilling(row.plan, billing)) {
      out.push(dto);
      continue;
    }
    const found = await planOutcomeFor(db, row.r.userId, row.plan, billing, now);
    // The pool is the one promised when the dentist asked, not today's plan: a console edit never changes a request that was already made.
    out.push({ ...dto, outcome: planPreview(row.plan, billing, found, storedPoolOf(row.r.preview)) });
  }
  return out;
}

/** Own requests, newest first. Pass `now` to get `outcome` on the pending plan requests. */
export async function listOwnRequests(db: Db, userId: string, limit = 100, now?: number): Promise<PaymentRequestDto[]> {
  const rows = (await selectRequests(db)
    .where(eq(paymentRequests.userId, userId))
    .orderBy(desc(paymentRequests.createdAt), desc(paymentRequests.id))
    .limit(limit)) as RequestJoin[];
  return withOutcomeNow(db, rows, rows.map(toPaymentRequestDto), now);
}

/** A dentist's payment requests for the console's user page, newest first. */
export async function listRequestsForUserAdmin(db: Db, userId: string, limit = 100, now?: number): Promise<AdminPaymentRequestDto[]> {
  const rows = (await selectRequests(db)
    .where(eq(paymentRequests.userId, userId))
    .orderBy(desc(paymentRequests.createdAt), desc(paymentRequests.id))
    .limit(limit)) as RequestJoin[];
  return withOutcomeNow(db, rows, rows.map(toAdminPaymentRequestDto), now);
}

export interface AdminListOptions {
  status: PaymentStatus | 'all';
  /** Reference code, sender phone, transaction reference, or the dentist's name, email or phone. */
  q?: string;
  method?: 'instapay' | 'vodafone_cash';
  /** Only plan payments, only pack payments or only wallet top-ups. */
  kind?: PaymentKind;
  planCode?: string;
  cursor?: string;
  limit?: number;
}

function encodeCursor(createdAt: Date, id: string): string {
  return Buffer.from(JSON.stringify([createdAt.toISOString(), id])).toString('base64url');
}

function decodeCursor(cursor: string): { createdAt: string; id: string } {
  try {
    const parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as unknown;
    if (Array.isArray(parsed) && typeof parsed[0] === 'string' && typeof parsed[1] === 'string' && !Number.isNaN(Date.parse(parsed[0])) && /^[0-9a-f-]{36}$/i.test(parsed[1])) {
      return { createdAt: parsed[0], id: parsed[1] };
    }
  } catch {
    // fall through
  }
  throw new ApiError(422, 'invalid_cursor', 'The cursor is not valid.');
}

/** Admin queue: newest first, keyset-paginated by (created_at, id). */
export async function listAdminRequests(db: Db, opts: AdminListOptions, now?: number): Promise<{ items: AdminPaymentRequestDto[]; nextCursor: string | null }> {
  const limit = Math.min(Math.max(opts.limit ?? 20, 1), 100);
  const conditions = [];
  if (opts.status !== 'all') conditions.push(eq(paymentRequests.status, opts.status));
  if (opts.method) conditions.push(eq(paymentRequests.method, opts.method));
  if (opts.kind) conditions.push(eq(paymentRequests.kind, opts.kind));
  if (opts.planCode) conditions.push(eq(plans.code, opts.planCode));
  if (opts.q && opts.q.trim()) {
    const like = likePattern(opts.q);
    conditions.push(
      or(
        likeCi(paymentRequests.referenceCode, like),
        likeCi(paymentRequests.senderPhone, like),
        likeCi(paymentRequests.transactionRef, like),
        likeCi(users.name, like),
        likeCi(users.email, like),
        likeCi(users.phone, like),
      )!,
    );
  }
  if (opts.cursor) {
    const c = decodeCursor(opts.cursor);
    conditions.push(sql`(${paymentRequests.createdAt}, ${paymentRequests.id}) < (${Date.parse(c.createdAt)}, ${c.id})`);
  }
  const rows = (await selectRequests(db)
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(desc(paymentRequests.createdAt), desc(paymentRequests.id))
    .limit(limit + 1)) as RequestJoin[];
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  return {
    items: await withOutcomeNow(db, page, page.map(toAdminPaymentRequestDto), now),
    nextCursor: rows.length > limit && last ? encodeCursor(last.r.createdAt, last.r.id) : null,
  };
}

/** A request with its receipt, if `viewer` may see it (the dentist who sent it, or staff who may view requests). */
export async function getRequestForReceipt(db: Db, requestId: string, viewer: { id: string; canViewAll: boolean }): Promise<{ storageKey: string; mime: string } | undefined> {
  const row = await loadRequestJoin(db, requestId);
  if (!row) return undefined;
  if (!viewer.canViewAll && row.r.userId !== viewer.id) return undefined;
  return { storageKey: row.file.storageKey, mime: row.file.mime };
}

// ---------------------------------------------------------------- create

export interface ReceiptUpload {
  bytes: Uint8Array;
  mime: ReceiptMime;
  sha256: string;
  size: number;
}

function targetName(prepared: PreparedRequest): { en: string; ar: string } {
  if (prepared.plan) return { en: prepared.plan.nameEn, ar: prepared.plan.nameAr };
  if (prepared.pack) return { en: prepared.pack.nameEn, ar: prepared.pack.nameAr };
  return TOPUP_NAME;
}

/** Plan name, pack name or "Credit recharge". */
function requestName(join: RequestJoin): { en: string; ar: string } {
  if (join.plan) return { en: join.plan.nameEn, ar: join.plan.nameAr };
  if (join.pack) return { en: join.pack.nameEn, ar: join.pack.nameAr };
  return TOPUP_NAME;
}

/** Raised when another submission with the same clientRequestId won the race. */
class DuplicateClientRequest extends Error {}

/** The dentist's earlier request made with this clientRequestId, if any. */
async function findByClientRequestId(conn: Db, userId: string, clientRequestId: string): Promise<string | undefined> {
  const [row] = await conn
    .select({ id: paymentRequests.id })
    .from(paymentRequests)
    .where(and(eq(paymentRequests.userId, userId), eq(paymentRequests.clientRequestId, clientRequestId)))
    .limit(1);
  return row?.id;
}

export interface CreatedPaymentRequest {
  request: PaymentRequestDto;
  /** false = this clientRequestId was already saved earlier: nothing new was stored and nobody was notified again. */
  created: boolean;
}

/**
 * Save a payment request: recompute the price on the server, store the receipt, keep a snapshot of what the
 * dentist has today, and notify every admin (in-app now, email to ADMIN_EMAIL after the data is safely saved).
 *
 * Idempotent per (user, clientRequestId): a repeat (the first response was lost, the phone re-sent it) returns the
 * request that already exists with `created: false` - no second row, receipt file or admin notification.
 * The receipt row, the request and the notifications are ONE atomic batch; the unique indexes on the reference code and
 * on (user, clientRequestId) are the guards (a clash rolls the batch back: a new code is tried, or the twin's result is returned).
 */
export async function createPaymentRequest(deps: BillingDeps, user: UserRow, fields: PaymentRequestFields, receipt: ReceiptUpload): Promise<CreatedPaymentRequest> {
  const { db, storage, now, config, mailer } = deps;
  const at = now();

  const existingId = await findByClientRequestId(db, user.id, fields.clientRequestId);
  if (existingId) return { request: toPaymentRequestDto((await loadRequestJoin(db, existingId))!), created: false };

  const prepared = await previewRequest(
    db,
    user.id,
    fields.kind === 'plan'
      ? { kind: 'plan', planCode: fields.planCode, billing: fields.billing }
      : fields.kind === 'pack'
        ? { kind: 'pack', packCode: fields.packCode }
        : { kind: 'topup', topupAmount: fields.topupAmount },
    at,
  );

  // Tell every active staff member whose role may decide payments (the owner-edited role permissions decide who that is).
  const rolePerms = await getAllRolePermissions(db);
  const deciderRoles = STAFF_ROLES.filter((role) => rolePerms[role].includes('requests.decide'));
  const admins = deciderRoles.length === 0 ? [] : await db.select({ id: users.id }).from(users).where(and(inArray(users.role, deciderRoles), eq(users.status, 'active')));
  const name = targetName(prepared);

  const storageKey = newStorageKey();
  await storage.put(storageKey, receipt.bytes, receipt.mime);

  const fileId = crypto.randomUUID();
  const requestId = crypto.randomUUID();
  let referenceCode = '';
  try {
    let saved = false;
    for (let attempt = 0; attempt < 8 && !saved; attempt++) {
      referenceCode = generateReferenceCode();
      const items: BatchItem<'sqlite'>[] = [
        // A plan or pack removed since we read it can no longer be bought (removal and this insert can never interleave).
        ...(prepared.plan ? [guardMissing(db, sql`select 1 from ${plans} where ${plans.id} = ${prepared.plan.id} and ${plans.removedAt} is not null`)] : []),
        ...(prepared.pack ? [guardMissing(db, sql`select 1 from ${packs} where ${packs.id} = ${prepared.pack.id} and ${packs.removedAt} is not null`)] : []),
        db.insert(files).values({ id: fileId, ownerUserId: user.id, purpose: 'receipt', mime: receipt.mime, size: receipt.size, sha256: receipt.sha256, storageKey, createdAt: new Date(at) }),
        db.insert(paymentRequests).values({
          id: requestId,
          userId: user.id,
          kind: fields.kind,
          planId: prepared.plan?.id ?? null,
          billing: prepared.billing,
          packId: prepared.pack?.id ?? null,
          amount: prepared.preview.amount,
          topupAmount: fields.kind === 'topup' ? prepared.preview.amount : null,
          method: fields.method,
          referenceCode,
          clientRequestId: fields.clientRequestId,
          senderPhone: fields.senderPhone,
          transactionRef: fields.transactionRef,
          receiptFileId: fileId,
          currentPlanSnapshot: prepared.snapshot,
          preview: prepared.preview,
          createdAt: new Date(at),
          updatedAt: new Date(at),
        }),
        ...admins.map((admin) =>
          notificationStmt(
            db,
            admin.id,
            'payment_request_submitted',
            { requestId, referenceCode, kind: fields.kind, name: name.en, billing: prepared.billing, amount: prepared.preview.amount, userId: user.id, userName: user.name },
            at,
          ),
        ),
      ];
      try {
        await db.batch(items as [BatchItem<'sqlite'>, ...BatchItem<'sqlite'>[]]);
        saved = true;
      } catch (err) {
        if (isUniqueViolation(err, 'payment_requests.reference_code')) continue; // a clash with another code: try a new one
        if (isUniqueViolation(err, 'payment_requests.client_request_id')) throw new DuplicateClientRequest(); // a twin request won the race
        if (isGuardFailure(err)) throw fieldError(fields.kind === 'pack' ? 'packCode' : 'planCode', fields.kind === 'pack' ? 'pack_not_found' : 'plan_not_found');
        throw err;
      }
    }
    if (!saved) throw new Error('Could not generate a unique reference code.');
  } catch (err) {
    // Rolled back: the just-stored receipt file is an orphan either way.
    await storage.delete(storageKey).catch(() => undefined);
    if (err instanceof DuplicateClientRequest) {
      const winner = await findByClientRequestId(db, user.id, fields.clientRequestId);
      if (winner) return { request: toPaymentRequestDto((await loadRequestJoin(db, winner))!), created: false };
    }
    throw err;
  }

  if (config.ADMIN_EMAIL) {
    const mail = adminNewRequestEmail({
      referenceCode,
      amount: prepared.preview.amount,
      kind: fields.kind,
      nameEn: name.en,
      nameAr: name.ar,
      billing: prepared.billing,
      userName: user.name,
      userPhone: user.phone,
      method: fields.method,
      appUrl: config.APP_URL,
    });
    await mailer.send({ to: config.ADMIN_EMAIL, ...mail }).catch((err) => console.error('Could not email the admin about a new payment request', err));
  }

  const row = await loadRequestJoin(db, requestId);
  return { request: toPaymentRequestDto(row!), created: true };
}

// ---------------------------------------------------------------- cancel

/** A dentist withdraws their own request (only while it is still pending). */
export async function cancelRequest(deps: BillingDeps, userId: string, requestId: string): Promise<PaymentRequestDto> {
  const { db, now } = deps;
  const at = new Date(now());
  // A conditional update: it only changes a request that is still pending, so it can never undo a decision.
  const updated = await db
    .update(paymentRequests)
    .set({ status: 'cancelled', updatedAt: at })
    .where(and(eq(paymentRequests.id, requestId), eq(paymentRequests.userId, userId), eq(paymentRequests.status, 'pending')))
    .returning({ id: paymentRequests.id });
  if (updated.length === 0) {
    const [existing] = await db
      .select({ id: paymentRequests.id })
      .from(paymentRequests)
      .where(and(eq(paymentRequests.id, requestId), eq(paymentRequests.userId, userId)))
      .limit(1);
    if (!existing) throw new ApiError(404, 'not_found', 'Payment request not found.');
    throw new ApiError(409, 'request_not_pending', 'Only a pending request can be cancelled.');
  }
  const row = await loadRequestJoin(db, requestId);
  return toPaymentRequestDto(row!);
}

// ---------------------------------------------------------------- approve / reject

interface Decided {
  join: RequestJoin;
  /** What the approval really did (plan payments), see `PaymentRequestDto.outcome`. */
  outcome: PaymentPreview | null;
  email: { to: string; body: ReturnType<typeof userApprovedEmail> };
}

async function loadPendingRequest(db: Db, requestId: string): Promise<RequestRow> {
  const [row] = await db.select().from(paymentRequests).where(eq(paymentRequests.id, requestId)).limit(1);
  if (!row) throw new ApiError(404, 'not_found', 'Payment request not found.');
  if (row.status !== 'pending') throw new ApiError(409, 'request_not_pending', 'This request has already been decided.');
  return row;
}

/** Batch guard: the request is still pending (nobody decided it since we read it). */
const stillPending = (db: Db, requestId: string) =>
  guardExists(db, sql`select 1 from ${paymentRequests} where ${paymentRequests.id} = ${requestId} and ${paymentRequests.status} = 'pending'`);

function emailInfo(join: RequestJoin): RequestEmailInfo {
  const name = requestName(join);
  return {
    referenceCode: join.r.referenceCode,
    amount: join.r.amount,
    kind: join.r.kind as PaymentKind,
    nameEn: name.en,
    nameAr: name.ar,
    billing: join.r.billing as BillingCycle | null,
  };
}

async function sendUserEmail(deps: BillingDeps, to: string, body: { subject: string; text: string; html: string }): Promise<void> {
  await deps.mailer.send({ to, ...body }).catch((err) => console.error('Could not email the dentist about a payment decision', err));
}

/**
 * Approve a pending payment as ONE atomic batch: apply the money rules (upgrade / renewal / pack), mark the request
 * approved, write the audit log and the dentist's notification. The email goes out after the data is saved.
 *
 * Race safety: the batch starts with two guards - "the request is still pending" and "the dentist's subscriptions are
 * exactly as we read them". Two approvals of the same request: the loser's guard fails and it answers 409. Two approvals
 * of DIFFERENT requests of the same dentist (a renewal and an upgrade at once): the loser starts again on the new state.
 *
 * Rules are evaluated at approval time (not request time): the dentist's plan may have changed while the request waited.
 * - Upgrade: the old subscription ends now ('cancelled', reason 'upgraded'); the new plan starts now with the leftover value as extra
 *   days; renewals that were queued behind the old plan are re-queued behind the new one (their paid days are kept).
 * - Renewal / same or cheaper plan, the dentist STILL HAS plan cases (this month's, or the yearly pool's), or is on an unlimited plan, or on a
 *   yearly subscription from before pools existed: queued to start when the current (and any queued) subscription ends - or sooner, when the
 *   cases of the current plan run out first (`startQueuedNow`, in the charge or sync that takes the plan's last case) - so nothing they paid for is lost.
 * - Renewal / same or cheaper plan, the cases of the current plan are USED UP (`planCasesUsedUp`: this month's cases, or the whole yearly pool): an
 *   "early renewal". The old subscription ends now ('cancelled', reason 'renewed_early'), the new one is active now with a full allowance and a
 *   fresh period (usage starts at 0 because the allowance window is anchored on the new subscription's start); renewals queued behind are
 *   re-queued behind it. The decision uses the data at approval time, and two extra guards (the limit of the current allowance, cases charged inside
 *   its window) make the batch start again if a case is charged - or the owner edits the limit - between our read and the write. The notice, the
 *   email and the answer (`outcome`) always describe what really happened, even when it differs from the request-time preview.
 * - A YEARLY payment on a limited plan writes the subscription's pool (`pool_cases`): the pool promised when the dentist asked (saved in the
 *   preview), or - for a request made before pools existed - worked out from the plan at approval.
 * - Pack: adds never-expiring bonus cases.
 */
export async function approveRequest(deps: BillingDeps, ctx: AuditCtx, requestId: string, meta: Record<string, unknown> = {}): Promise<AdminPaymentRequestDto> {
  const { db, now } = deps;
  const time = retryClock(now);

  const decided = await optimistic<Decided>(async () => {
    // One moment per attempt, later than the attempt before it (see `retryClock`); a plan payment raises it to the start of the newest subscription already running.
    let at = time.next();
    const req = await loadPendingRequest(db, requestId);
    const items: BatchItem<'sqlite'>[] = [stillPending(db, req.id)];
    const applied: Record<string, unknown> = {};
    let notice: Record<string, unknown>;
    let mailExtra: {
      startsAt: string | null;
      endsAt: string | null;
      extraDays: number;
      scheduled: boolean;
      renewedEarly?: boolean;
      monthlyCases?: number | null;
      poolCases?: number | null;
      replacedPool?: boolean;
      startsWhenUsedUp?: boolean;
      cases: number | null;
      topup: { amount: number; bonus: number } | null;
    };
    // What really happened (plan payments): can differ from the preview the dentist saw if their cases were used up in between.
    let appliedOutcome: PaymentPreview | null = null;
    let topupBonus: number | null = null;

    if (req.kind === 'topup') {
      // The bonus is the one the tiers give NOW (not when the dentist asked); the guards make the batch start again if the
      // owner saves new credit settings between our read and the write.
      items.push(...(await groupGuards(db, 'credits')));
      const credits = await getCreditsSettings(db);
      const amount = req.topupAmount ?? req.amount;
      const credit = topupCredit(amount, credits.tiers);
      topupBonus = credit.bonus;
      items.push(db.insert(walletLedger).values({ userId: req.userId, kind: 'topup', amount, paymentRequestId: req.id, createdAt: new Date(at) }));
      if (credit.bonus > 0) {
        items.push(db.insert(walletLedger).values({ userId: req.userId, kind: 'bonus', amount: credit.bonus, paymentRequestId: req.id, createdAt: new Date(at) }));
      }
      items.push(syncBalanceStmt(db, req.userId));
      Object.assign(applied, { topupAmount: amount, bonus: credit.bonus, credited: credit.total });
      notice = { requestId: req.id, referenceCode: req.referenceCode, kind: 'topup', name: TOPUP_NAME, amount: req.amount, bonus: credit.bonus, credited: credit.total };
      mailExtra = { startsAt: null, endsAt: null, extraDays: 0, scheduled: false, cases: null, topup: { amount, bonus: credit.bonus } };
    } else if (req.kind === 'pack') {
      const [pack] = await db.select().from(packs).where(eq(packs.id, req.packId!)).limit(1);
      if (!pack) throw new ApiError(409, 'pack_missing', 'The pack no longer exists.');
      items.push(db.insert(bonusCredits).values({ userId: req.userId, cases: pack.cases, source: `pack:${req.id}`, createdAt: new Date(at) }));
      Object.assign(applied, { cases: pack.cases });
      notice = { requestId: req.id, referenceCode: req.referenceCode, kind: 'pack', name: { en: pack.nameEn, ar: pack.nameAr }, cases: pack.cases, amount: req.amount };
      mailExtra = { startsAt: null, endsAt: null, extraDays: 0, scheduled: false, cases: pack.cases, topup: null };
    } else {
      const [plan] = await db.select().from(plans).where(eq(plans.id, req.planId!)).limit(1);
      if (!plan) throw new ApiError(409, 'plan_missing', 'The plan no longer exists.');
      const billing = req.billing as BillingCycle;
      // The fingerprint of the dentist's subscriptions is read FIRST, then the subscriptions: a change that lands between our reads (another request
      // started the waiting renewal, the owner moved or cancelled one) is caught by the guard below instead of being read as if it had always been so.
      const snapshot = await settleAndFingerprint(db, req.userId, at);
      const seen = snapshot.seen;
      at = snapshot.at;
      const found = await planOutcomeFor(db, req.userId, plan, billing, at, { settled: true });
      const { current, queued, outcome, allowance, canRunOut } = found;
      items.push(guard(db, sql`${subscriptionsFingerprintSql(req.userId)} = ${seen}`));
      // A YEARLY payment on a limited plan becomes a pool: the one promised when the dentist asked (the saved preview), or - for a request made before
      // pools existed - worked out from the plan now. Either way it is written once and never edited. The decision to give a pool at all depends on the
      // plan row we read (limited or unlimited), so the batch starts again if the owner edits the plan between our read and the write.
      const poolCases = poolFor(plan, billing, storedPoolOf(req.preview));
      if (billing === 'yearly') {
        items.push(guardExists(db, sql`select 1 from ${plans} where ${plans.id} = ${plan.id} and ${plans.updatedAt} = ${plan.updatedAt.getTime()}`));
      }
      if (current && allowance) {
        // The early-renewal decision ("are the plan's cases used up?") rests on two more facts that are not in the subscriptions:
        // the limit of the current allowance and the cases charged inside the current window. If the owner edits the limit, or a case is
        // charged so that the answer would change, between our read and this write, the batch is rolled back and we decide again.
        if (allowance.pooled) {
          // A pool is its own subscription's number (never edited); only the plan turning unlimited would change the window.
          items.push(
            guardExists(
              db,
              sql`select 1 from ${subscriptions} s join ${plans} p on p.id = s.plan_id where s.id = ${current.sub.id} and s.pool_cases is ${allowance.limit} and p.cases_per_month is not null`,
            ),
          );
        } else {
          items.push(guard(db, sql`(select ${plans.casesPerMonth} from ${plans} where ${plans.id} = ${current.plan.id}) is ${allowance.limit}`));
        }
        if (outcome.isUpgrade && allowance.pooled) {
          // Leaving a yearly pool: the old year is worth the smaller of the time left and the cases left (`extraDaysFor`), so the credit rests on the EXACT number of
          // cases used in the pool. A case charged between our read and this write must make the batch start again, or the credit would be for a case that is gone.
          items.push(
            guard(
              db,
              sql`(select count(*) from ${quotaLedger} where ${quotaLedger.userId} = ${req.userId} and ${quotaLedger.source} = 'plan' and ${quotaLedger.countedAt} >= ${allowance.periodStart} and ${quotaLedger.countedAt} < ${allowance.periodEnd}) = ${allowance.used}`,
            ),
          );
        } else if (allowance.limit !== null && (current.sub.billing === 'monthly' || allowance.pooled) && !outcome.isUpgrade) {
          // The raw fact "all of the allowance is used" must not flip between our read and the write. (It is NOT the same as the early-renewal
          // decision `currentUsedUp`: a subscription with a long tail of extra days has all its cases used but is still queued.)
          items.push(
            guard(
              db,
              sql`((select count(*) from ${quotaLedger} where ${quotaLedger.userId} = ${req.userId} and ${quotaLedger.source} = 'plan' and ${quotaLedger.countedAt} >= ${allowance.periodStart} and ${quotaLedger.countedAt} < ${allowance.periodEnd}) >= ${allowance.limit}) = ${allowance.used >= allowance.limit ? 1 : 0}`,
            ),
          );
        }
      }

      // A subscription that starts now (nothing was running, an upgrade, an early renewal) starts after every plan case counted so far.
      if (outcome.startsAt === at) items.push(planCasesStartedBefore(db, req.userId, at));
      if ((outcome.isUpgrade || outcome.renewedEarly) && current) {
        // An upgrade ends the old plan now ('upgraded'); so does an early renewal ('renewed_early'): its cases are all used, so the new
        // period starts now. Nothing from the old period is carried over (an upgrade is the only case that converts leftover days).
        items.push(
          db
            .update(subscriptions)
            .set({ status: 'cancelled', endsAt: new Date(at), endedReason: outcome.isUpgrade ? 'upgraded' : 'renewed_early', updatedAt: new Date(at) })
            .where(eq(subscriptions.id, current.sub.id)),
        );
        // Renewals that were waiting behind the old plan keep their length but now wait behind the new one.
        let cursor = outcome.endsAt;
        for (const q of queued) {
          const length = q.sub.endsAt.getTime() - q.sub.startsAt.getTime();
          items.push(
            db
              .update(subscriptions)
              .set({ startsAt: new Date(cursor), endsAt: new Date(cursor + length), updatedAt: new Date(at) })
              .where(eq(subscriptions.id, q.sub.id)),
          );
          cursor += length;
        }
      }

      const subscriptionId = crypto.randomUUID();
      items.push(
        db.insert(subscriptions).values({
          id: subscriptionId,
          userId: req.userId,
          planId: plan.id,
          billing,
          status: outcome.scheduled ? 'scheduled' : 'active',
          source: 'payment',
          startsAt: new Date(outcome.startsAt),
          endsAt: new Date(outcome.endsAt),
          pricePaid: req.amount,
          extraDays: outcome.extraDays,
          poolCases,
          sourceRequestId: req.id,
          createdAt: new Date(at),
          updatedAt: new Date(at),
        }),
      );

      Object.assign(applied, {
        subscriptionId,
        isUpgrade: outcome.isUpgrade,
        extraDays: outcome.extraDays,
        startsAt: iso(outcome.startsAt),
        endsAt: iso(outcome.endsAt),
        scheduled: outcome.scheduled,
        renewedEarly: outcome.renewedEarly,
        poolCases,
        replacedSubscriptionId: (outcome.isUpgrade || outcome.renewedEarly) && current ? current.sub.id : null,
      });
      notice = {
        requestId: req.id,
        referenceCode: req.referenceCode,
        kind: 'plan',
        name: { en: plan.nameEn, ar: plan.nameAr },
        planCode: plan.code,
        billing,
        amount: req.amount,
        startsAt: iso(outcome.startsAt),
        endsAt: iso(outcome.endsAt),
        extraDays: outcome.extraDays,
        scheduled: outcome.scheduled,
        renewedEarly: outcome.renewedEarly,
        monthlyCases: plan.casesPerMonth,
        // The whole year's cases when this is a yearly pool ("Your new year started with 180 cases"); null otherwise.
        poolCases,
        // A paid renewal that waits also starts as soon as the current plan's cases run out (the same definition the server starts it by).
        startsWhenUsedUp: outcome.scheduled && canRunOut,
      };
      mailExtra = {
        startsAt: iso(outcome.startsAt),
        endsAt: iso(outcome.endsAt),
        extraDays: outcome.extraDays,
        scheduled: outcome.scheduled,
        renewedEarly: outcome.renewedEarly,
        monthlyCases: plan.casesPerMonth,
        poolCases,
        // The old subscription was a yearly pool: its cases were what ran out.
        replacedPool: outcome.renewedEarly && !!allowance?.pooled,
        // A paid renewal that is waiting also starts as soon as the current plan's cases run out (not only on the date).
        // (the same definition the server uses to start it: a monthly plan or a pool that can run out; NOT a plan with a long tail of extra days still to come)
        startsWhenUsedUp: outcome.scheduled && canRunOut,
        cases: null,
        topup: null,
      };
      appliedOutcome = planPreview(plan, billing, found, poolCases);
    }

    // "Invite a colleague": when the owner pays the reward on the first payment, the invitee's FIRST approved payment pays it (a no-op in every other case).
    items.push(...(await referralRewardOnPaymentStmts(db, { id: req.id, userId: req.userId }, at)));
    items.push(
      db
        .update(paymentRequests)
        .set({ status: 'approved', decidedBy: ctx.actorId, decidedAt: new Date(at), updatedAt: new Date(at), ...(topupBonus !== null ? { topupBonus } : {}) })
        .where(and(eq(paymentRequests.id, req.id), eq(paymentRequests.status, 'pending'))),
      auditStmt(
        db,
        { ...ctx, now: at },
        'payment_request.approve',
        { type: 'payment_request', id: req.id },
        { status: 'pending' },
        { status: 'approved' },
        { userId: req.userId, kind: req.kind, amount: req.amount, referenceCode: req.referenceCode, ...applied, ...meta },
      ),
      notificationStmt(db, req.userId, 'payment_approved', notice, at),
    );

    // The phone notices of this approval ride in the same batch (`approved` for the dentist, the invite reward for the invitee and the inviter): see pushNotify.ts.
    const buzz = noticePushStmt(db, { now: at, types: ['payment_approved', 'referral_reward'], recipientIn: sql`select ${req.userId} union select referred_by from users where id = ${req.userId}` });
    if (!(await runAtomicPush(db, items, buzz))) return RETRY;
    emitNudge(req.userId, 'licence');
    const join = (await loadRequestJoin(db, req.id))!;
    const balance = mailExtra.topup ? await getWalletBalance(db, req.userId) : 0;
    return { join, outcome: appliedOutcome, email: { to: join.user.email, body: userApprovedEmail({ ...emailInfo(join), ...mailExtra, topup: mailExtra.topup ? { ...mailExtra.topup, balance } : null }) } };
  });

  await sendUserEmail(deps, decided.email.to, decided.email.body);
  return { ...toAdminPaymentRequestDto(decided.join), ...(decided.outcome ? { outcome: decided.outcome } : {}) };
}

/** Reject a pending payment with a reason the dentist will see. One atomic batch: status, audit log and notification. */
export async function rejectRequest(deps: BillingDeps, ctx: AuditCtx, requestId: string, note: string): Promise<AdminPaymentRequestDto> {
  const { db, now } = deps;
  const at = now();

  const decided = await optimistic<Decided>(async () => {
    const req = await loadPendingRequest(db, requestId);
    const before = (await loadRequestJoin(db, req.id))!;
    // The phone notice rides in the same batch: it carries ONLY the type (never the note, the amount or the plan), see pushNotify.ts.
    const done = await runAtomicPush(
      db,
      [
        stillPending(db, req.id),
        db
          .update(paymentRequests)
          .set({ status: 'rejected', adminNote: note, decidedBy: ctx.actorId, decidedAt: new Date(at), updatedAt: new Date(at) })
          .where(and(eq(paymentRequests.id, req.id), eq(paymentRequests.status, 'pending'))),
        auditStmt(
          db,
          { ...ctx, now: at },
          'payment_request.reject',
          { type: 'payment_request', id: req.id },
          { status: 'pending' },
          { status: 'rejected' },
          { userId: req.userId, kind: req.kind, amount: req.amount, referenceCode: req.referenceCode, note },
        ),
        notificationStmt(
          db,
          req.userId,
          'payment_rejected',
          {
            requestId: req.id,
            referenceCode: req.referenceCode,
            kind: req.kind,
            name: requestName(before),
            amount: req.amount,
            note,
          },
          at,
        ),
      ],
      noticePushStmt(db, { now: at, recipient: req.userId, types: ['payment_rejected'] }),
    );
    if (!done) return RETRY;
    const join = (await loadRequestJoin(db, req.id))!;
    return { join, outcome: null, email: { to: join.user.email, body: userRejectedEmail({ ...emailInfo(join), note }) } };
  });

  await sendUserEmail(deps, decided.email.to, decided.email.body);
  return toAdminPaymentRequestDto(decided.join);
}
