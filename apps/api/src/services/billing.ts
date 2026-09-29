import { and, desc, eq, inArray, or, sql } from 'drizzle-orm';
import { STAFF_ROLES } from '@casecapture/shared';
import type {
  AdminPaymentRequestDto,
  BillingCycle,
  CurrentPlanSnapshot,
  PaymentPreview,
  PaymentPreviewInput,
  PaymentRequestDto,
  PaymentRequestFields,
  PaymentStatus,
  ReceiptMime,
} from '@casecapture/shared';
import type { AppDeps } from '../app.js';
import type { Db, DbExecutor } from '../db/client.js';
import { lockUser, runTx } from '../db/tx.js';
import { bonusCredits, files, packs, paymentRequests, plans, subscriptions, users } from '../db/schema.js';
import { ApiError } from '../lib/errors.js';
import { planOutcome, priceFor, type CurrentSubscriptionInfo, type PlanOutcome } from '../lib/billingMath.js';
import { generateReferenceCode } from '../lib/referenceCode.js';
import { getEntitlement } from './entitlement.js';
import { getUsage } from './usage.js';
import { getAppSettings } from './settings.js';
import { adminNewRequestEmail, userApprovedEmail, userRejectedEmail, type RequestEmailInfo } from './billingEmails.js';
import { getCurrentSubscription, getQueuedSubscriptions, type PlanRow } from './subscriptions.js';
import { createNotification } from './notifications.js';
import { newStorageKey } from './files.js';
import { audit, type AuditCtx } from './audit.js';
import { getAllRolePermissions } from './permissions.js';

export type BillingDeps = Pick<AppDeps, 'db' | 'mailer' | 'config' | 'now' | 'storage'>;

type PackRow = typeof packs.$inferSelect;
type RequestRow = typeof paymentRequests.$inferSelect;
type FileRow = typeof files.$inferSelect;
type UserRow = typeof users.$inferSelect;

const iso = (ms: number) => new Date(ms).toISOString();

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

function currentInfo(sub: { planId: string; billing: string; startsAt: Date; endsAt: Date; pricePaid: number }, plan: PlanRow): CurrentSubscriptionInfo {
  return {
    planId: plan.id,
    priceMonthly: plan.priceMonthly,
    priceYearly: plan.priceYearly,
    billing: sub.billing as BillingCycle,
    startsAt: sub.startsAt.getTime(),
    endsAt: sub.endsAt.getTime(),
    pricePaid: sub.pricePaid,
  };
}

/** Work out when a plan would start/end for this dentist right now (used by both preview and approval). */
async function planOutcomeFor(conn: DbExecutor | Db, userId: string, plan: PlanRow, billing: BillingCycle, now: number) {
  const current = await getCurrentSubscription(conn, userId, now);
  const queued = await getQueuedSubscriptions(conn, userId, now);
  const lastQueuedEnd = queued.length > 0 ? Math.max(...queued.map((q) => q.sub.endsAt.getTime())) : null;
  const outcome: PlanOutcome = planOutcome({
    now,
    current: current ? currentInfo(current.sub, current.plan) : null,
    lastQueuedEnd,
    target: { planId: plan.id, priceMonthly: plan.priceMonthly, priceYearly: plan.priceYearly },
    billing,
  });
  return { current, queued, outcome };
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

  if (input.kind === 'pack') {
    const [pack] = await db.select().from(packs).where(and(eq(packs.code, input.packCode), eq(packs.active, true))).limit(1);
    if (!pack) throw fieldError('packCode', 'pack_not_found');
    return {
      preview: { kind: 'pack', amount: pack.price, isUpgrade: false, extraDays: 0, startsAt: null, endsAt: null, scheduled: false },
      snapshot,
      plan: null,
      pack,
      billing: null,
    };
  }

  const [plan] = await db.select().from(plans).where(and(eq(plans.code, input.planCode), eq(plans.active, true))).limit(1);
  if (!plan) throw fieldError('planCode', 'plan_not_found');
  const { outcome } = await planOutcomeFor(db, userId, plan, input.billing, now);
  return {
    preview: {
      kind: 'plan',
      amount: priceFor(plan, input.billing),
      isUpgrade: outcome.isUpgrade,
      extraDays: outcome.extraDays,
      startsAt: iso(outcome.startsAt),
      endsAt: iso(outcome.endsAt),
      scheduled: outcome.scheduled,
    },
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

function selectRequests(conn: DbExecutor) {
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

async function loadRequestJoin(conn: DbExecutor | Db, id: string): Promise<RequestJoin | undefined> {
  const rows = await selectRequests(conn as DbExecutor).where(eq(paymentRequests.id, id)).limit(1);
  return rows[0] as RequestJoin | undefined;
}

/** Own requests, newest first. */
export async function listOwnRequests(db: Db, userId: string, limit = 100): Promise<PaymentRequestDto[]> {
  const rows = await selectRequests(db as DbExecutor)
    .where(eq(paymentRequests.userId, userId))
    .orderBy(desc(paymentRequests.createdAt), desc(paymentRequests.id))
    .limit(limit);
  return (rows as RequestJoin[]).map(toPaymentRequestDto);
}

/** A dentist's payment requests for the console's user page, newest first. */
export async function listRequestsForUserAdmin(db: Db, userId: string, limit = 100): Promise<AdminPaymentRequestDto[]> {
  const rows = await selectRequests(db as DbExecutor)
    .where(eq(paymentRequests.userId, userId))
    .orderBy(desc(paymentRequests.createdAt), desc(paymentRequests.id))
    .limit(limit);
  return (rows as RequestJoin[]).map(toAdminPaymentRequestDto);
}

export interface AdminListOptions {
  status: PaymentStatus | 'all';
  /** Reference code, sender phone, transaction reference, or the dentist's name, email or phone. */
  q?: string;
  method?: 'instapay' | 'vodafone_cash';
  planCode?: string;
  cursor?: string;
  limit?: number;
}

/** Escape LIKE wildcards so a search for "50%" finds "50%" and not everything. */
export function likePattern(q: string): string {
  return `%${q.trim().replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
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
export async function listAdminRequests(db: Db, opts: AdminListOptions): Promise<{ items: AdminPaymentRequestDto[]; nextCursor: string | null }> {
  const limit = Math.min(Math.max(opts.limit ?? 20, 1), 100);
  const conditions = [];
  if (opts.status !== 'all') conditions.push(eq(paymentRequests.status, opts.status));
  if (opts.method) conditions.push(eq(paymentRequests.method, opts.method));
  if (opts.planCode) conditions.push(eq(plans.code, opts.planCode));
  if (opts.q && opts.q.trim()) {
    const like = likePattern(opts.q);
    conditions.push(
      or(
        sql`${paymentRequests.referenceCode} ilike ${like}`,
        sql`${paymentRequests.senderPhone} ilike ${like}`,
        sql`${paymentRequests.transactionRef} ilike ${like}`,
        sql`${users.name} ilike ${like}`,
        sql`${users.email} ilike ${like}`,
        sql`${users.phone} ilike ${like}`,
      )!,
    );
  }
  if (opts.cursor) {
    const c = decodeCursor(opts.cursor);
    conditions.push(sql`(${paymentRequests.createdAt}, ${paymentRequests.id}) < (${c.createdAt}::timestamptz, ${c.id}::uuid)`);
  }
  const rows = (await selectRequests(db as DbExecutor)
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(desc(paymentRequests.createdAt), desc(paymentRequests.id))
    .limit(limit + 1)) as RequestJoin[];
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  return {
    items: page.map(toAdminPaymentRequestDto),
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
  return { en: prepared.pack!.nameEn, ar: prepared.pack!.nameAr };
}

/** Thrown inside the create transaction when another submission with the same clientRequestId won the race. */
class DuplicateClientRequest extends Error {}

/** The dentist's earlier request made with this clientRequestId, if any. */
async function findByClientRequestId(conn: DbExecutor | Db, userId: string, clientRequestId: string): Promise<string | undefined> {
  const [row] = await (conn as DbExecutor)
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
 */
export async function createPaymentRequest(deps: BillingDeps, user: UserRow, fields: PaymentRequestFields, receipt: ReceiptUpload): Promise<CreatedPaymentRequest> {
  const { db, storage, now, config, mailer } = deps;
  const at = now();

  const existingId = await findByClientRequestId(db, user.id, fields.clientRequestId);
  if (existingId) return { request: toPaymentRequestDto((await loadRequestJoin(db, existingId))!), created: false };

  const prepared = await previewRequest(db, user.id, fields.kind === 'plan' ? { kind: 'plan', planCode: fields.planCode, billing: fields.billing } : { kind: 'pack', packCode: fields.packCode }, at);

  const storageKey = newStorageKey();
  await storage.put(storageKey, receipt.bytes, receipt.mime);

  let requestId: string;
  let referenceCode = '';
  try {
    requestId = await runTx(db, async (tx) => {
      const [file] = await tx
        .insert(files)
        .values({ ownerUserId: user.id, purpose: 'receipt', mime: receipt.mime, size: receipt.size, sha256: receipt.sha256, storageKey, createdAt: new Date(at) })
        .returning({ id: files.id });

      let inserted: { id: string; referenceCode: string } | undefined;
      for (let attempt = 0; attempt < 8 && !inserted; attempt++) {
        const [row] = await tx
          .insert(paymentRequests)
          .values({
            userId: user.id,
            kind: fields.kind,
            planId: prepared.plan?.id ?? null,
            billing: prepared.billing,
            packId: prepared.pack?.id ?? null,
            amount: prepared.preview.amount,
            method: fields.method,
            referenceCode: generateReferenceCode(),
            clientRequestId: fields.clientRequestId,
            senderPhone: fields.senderPhone,
            transactionRef: fields.transactionRef,
            receiptFileId: file!.id,
            currentPlanSnapshot: prepared.snapshot,
            preview: prepared.preview,
            createdAt: new Date(at),
            updatedAt: new Date(at),
          })
          // No conflict target: covers both the unique reference code and the unique (user, clientRequestId).
          .onConflictDoNothing()
          .returning({ id: paymentRequests.id, referenceCode: paymentRequests.referenceCode });
        inserted = row;
        // Nothing inserted: either a reference-code clash (try another code) or a concurrent twin won the race.
        if (!inserted && (await findByClientRequestId(tx, user.id, fields.clientRequestId))) throw new DuplicateClientRequest();
      }
      if (!inserted) throw new Error('Could not generate a unique reference code.');
      referenceCode = inserted.referenceCode;

      // Tell every active staff member whose role may decide payments (the owner-edited role permissions decide who that is).
      const rolePerms = await getAllRolePermissions(tx);
      const deciderRoles = STAFF_ROLES.filter((role) => rolePerms[role].includes('requests.decide'));
      const admins = await tx
        .select({ id: users.id })
        .from(users)
        .where(and(inArray(users.role, deciderRoles), eq(users.status, 'active')));
      const name = targetName(prepared);
      for (const admin of admins) {
        await createNotification(
          tx,
          admin.id,
          'payment_request_submitted',
          { requestId: inserted.id, referenceCode, kind: fields.kind, name: name.en, billing: prepared.billing, amount: prepared.preview.amount, userId: user.id, userName: user.name },
          at,
        );
      }
      return inserted.id;
    });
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
    const name = targetName(prepared);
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
  const updated = await (db as DbExecutor)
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
  email: { to: string; body: ReturnType<typeof userApprovedEmail> };
}

async function lockPendingRequest(tx: DbExecutor, requestId: string): Promise<RequestRow> {
  const [row] = await tx.select().from(paymentRequests).where(eq(paymentRequests.id, requestId)).for('update');
  if (!row) throw new ApiError(404, 'not_found', 'Payment request not found.');
  if (row.status !== 'pending') throw new ApiError(409, 'request_not_pending', 'This request has already been decided.');
  return row;
}

function emailInfo(join: RequestJoin): RequestEmailInfo {
  const kind = join.r.kind as 'plan' | 'pack';
  return {
    referenceCode: join.r.referenceCode,
    amount: join.r.amount,
    kind,
    nameEn: (join.plan?.nameEn ?? join.pack?.nameEn) as string,
    nameAr: (join.plan?.nameAr ?? join.pack?.nameAr) as string,
    billing: join.r.billing as BillingCycle | null,
  };
}

async function sendUserEmail(deps: BillingDeps, to: string, body: { subject: string; text: string; html: string }): Promise<void> {
  await deps.mailer.send({ to, ...body }).catch((err) => console.error('Could not email the dentist about a payment decision', err));
}

/**
 * Approve a pending payment in ONE transaction: lock the request, apply the money rules (upgrade / renewal / pack),
 * write the audit log and the dentist's notification. The email goes out after the data is committed.
 *
 * Rules are evaluated at approval time (not request time): the dentist's plan may have changed while the request waited.
 * - Upgrade: the old subscription ends now ('cancelled', reason 'upgraded'); the new plan starts now with the leftover value as extra
 *   days; renewals that were queued behind the old plan are re-queued behind the new one (their paid days are kept).
 * - Renewal / same or cheaper plan: queued to start when the current (and any queued) subscription ends.
 * - Pack: adds never-expiring bonus cases.
 */
export async function approveRequest(deps: BillingDeps, ctx: AuditCtx, requestId: string, meta: Record<string, unknown> = {}): Promise<AdminPaymentRequestDto> {
  const { db, now } = deps;
  const at = now();

  const decided: Decided = await runTx(db, async (tx) => {
    const req = await lockPendingRequest(tx, requestId);
    await lockUser(tx, req.userId);
    const applied: Record<string, unknown> = {};
    let notice: Record<string, unknown>;
    let mailExtra: { startsAt: string | null; endsAt: string | null; extraDays: number; scheduled: boolean; cases: number | null };

    if (req.kind === 'pack') {
      const [pack] = await tx.select().from(packs).where(eq(packs.id, req.packId!)).limit(1);
      if (!pack) throw new ApiError(409, 'pack_missing', 'The pack no longer exists.');
      await tx.insert(bonusCredits).values({ userId: req.userId, cases: pack.cases, source: `pack:${req.id}`, createdAt: new Date(at) });
      Object.assign(applied, { cases: pack.cases });
      notice = { requestId: req.id, referenceCode: req.referenceCode, kind: 'pack', name: { en: pack.nameEn, ar: pack.nameAr }, cases: pack.cases, amount: req.amount };
      mailExtra = { startsAt: null, endsAt: null, extraDays: 0, scheduled: false, cases: pack.cases };
    } else {
      const [plan] = await tx.select().from(plans).where(eq(plans.id, req.planId!)).limit(1);
      if (!plan) throw new ApiError(409, 'plan_missing', 'The plan no longer exists.');
      const billing = req.billing as BillingCycle;
      const { current, queued, outcome } = await planOutcomeFor(tx, req.userId, plan, billing, at);

      if (outcome.isUpgrade && current) {
        await tx
          .update(subscriptions)
          .set({ status: 'cancelled', endsAt: new Date(at), endedReason: 'upgraded', updatedAt: new Date(at) })
          .where(eq(subscriptions.id, current.sub.id));
        // Renewals that were waiting behind the old plan keep their length but now wait behind the new one.
        let cursor = outcome.endsAt;
        for (const q of queued) {
          const length = q.sub.endsAt.getTime() - q.sub.startsAt.getTime();
          await tx
            .update(subscriptions)
            .set({ startsAt: new Date(cursor), endsAt: new Date(cursor + length), updatedAt: new Date(at) })
            .where(eq(subscriptions.id, q.sub.id));
          cursor += length;
        }
      }

      const [sub] = await tx
        .insert(subscriptions)
        .values({
          userId: req.userId,
          planId: plan.id,
          billing,
          status: outcome.scheduled ? 'scheduled' : 'active',
          source: 'payment',
          startsAt: new Date(outcome.startsAt),
          endsAt: new Date(outcome.endsAt),
          pricePaid: req.amount,
          extraDays: outcome.extraDays,
          sourceRequestId: req.id,
          createdAt: new Date(at),
          updatedAt: new Date(at),
        })
        .returning({ id: subscriptions.id });

      Object.assign(applied, {
        subscriptionId: sub!.id,
        isUpgrade: outcome.isUpgrade,
        extraDays: outcome.extraDays,
        startsAt: iso(outcome.startsAt),
        endsAt: iso(outcome.endsAt),
        scheduled: outcome.scheduled,
        replacedSubscriptionId: outcome.isUpgrade && current ? current.sub.id : null,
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
      };
      mailExtra = { startsAt: iso(outcome.startsAt), endsAt: iso(outcome.endsAt), extraDays: outcome.extraDays, scheduled: outcome.scheduled, cases: null };
    }

    await tx
      .update(paymentRequests)
      .set({ status: 'approved', decidedBy: ctx.actorId, decidedAt: new Date(at), updatedAt: new Date(at) })
      .where(eq(paymentRequests.id, req.id));
    await audit(
      tx,
      { ...ctx, now: at },
      'payment_request.approve',
      { type: 'payment_request', id: req.id },
      { status: 'pending' },
      { status: 'approved' },
      { userId: req.userId, kind: req.kind, amount: req.amount, referenceCode: req.referenceCode, ...applied, ...meta },
    );
    await createNotification(tx, req.userId, 'payment_approved', notice, at);

    const join = (await loadRequestJoin(tx, req.id))!;
    return { join, email: { to: join.user.email, body: userApprovedEmail({ ...emailInfo(join), ...mailExtra }) } };
  });

  await sendUserEmail(deps, decided.email.to, decided.email.body);
  return toAdminPaymentRequestDto(decided.join);
}

/** Reject a pending payment with a reason the dentist will see. One transaction: status, audit log and notification. */
export async function rejectRequest(deps: BillingDeps, ctx: AuditCtx, requestId: string, note: string): Promise<AdminPaymentRequestDto> {
  const { db, now } = deps;
  const at = now();

  const decided = await runTx(db, async (tx) => {
    const req = await lockPendingRequest(tx, requestId);
    await tx
      .update(paymentRequests)
      .set({ status: 'rejected', adminNote: note, decidedBy: ctx.actorId, decidedAt: new Date(at), updatedAt: new Date(at) })
      .where(eq(paymentRequests.id, req.id));
    await audit(
      tx,
      { ...ctx, now: at },
      'payment_request.reject',
      { type: 'payment_request', id: req.id },
      { status: 'pending' },
      { status: 'rejected' },
      { userId: req.userId, kind: req.kind, amount: req.amount, referenceCode: req.referenceCode, note },
    );
    const join = (await loadRequestJoin(tx, req.id))!;
    await createNotification(
      tx,
      req.userId,
      'payment_rejected',
      {
        requestId: req.id,
        referenceCode: req.referenceCode,
        kind: req.kind,
        name: { en: join.plan?.nameEn ?? join.pack?.nameEn, ar: join.plan?.nameAr ?? join.pack?.nameAr },
        amount: req.amount,
        note,
      },
      at,
    );
    return { join, email: { to: join.user.email, body: userRejectedEmail({ ...emailInfo(join), note }) } };
  });

  await sendUserEmail(deps, decided.email.to, decided.email.body);
  return toAdminPaymentRequestDto(decided.join);
}
