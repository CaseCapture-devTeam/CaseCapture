import { and, asc, eq, gt, isNull, lte, inArray, sql } from 'drizzle-orm';
import type { AdminPackDto, AdminPlanDto, PackCreateInput, PackPatchInput, PlanCreateInput, PlanPatchInput } from '@casecapture/shared';
import type { Db } from '../db/client.js';
import { guard, guardExists, guardMissing, optimistic, RETRY, runAtomic } from '../db/atomic.js';
import { packs, plans, subscriptions } from '../db/schema.js';
import { ApiError } from '../lib/errors.js';
import { storedYearly, yearlyOf } from '../lib/billingMath.js';
import { auditStmt, type AuditCtx } from './audit.js';
import type { AlsoInBatch } from './adminSettings.js';
import { planFeaturesOf } from './catalog.js';

type PlanRow = typeof plans.$inferSelect;
type PackRow = typeof packs.$inferSelect;

export function toAdminPlanDto(p: PlanRow, activeSubscribers = 0): AdminPlanDto {
  return {
    code: p.code,
    name: { en: p.nameEn, ar: p.nameAr },
    description: { en: p.descEn, ar: p.descAr },
    priceMonthly: p.priceMonthly,
    priceYearly: yearlyOf(p.priceYearly),
    casesPerMonth: p.casesPerMonth,
    yearlyBonusCases: p.yearlyBonusCases,
    features: planFeaturesOf(p),
    badge: p.badge === 'popular' ? 'popular' : null,
    sort: p.sort,
    active: p.active,
    activeSubscribers,
  };
}

export function toAdminPackDto(p: PackRow): AdminPackDto {
  return { code: p.code, name: { en: p.nameEn, ar: p.nameAr }, cases: p.cases, price: p.price, sort: p.sort, active: p.active };
}

const notFound = (what: string) => new ApiError(404, 'not_found', `${what} not found.`);
const codeTaken = () => new ApiError(409, 'code_taken', 'This code is already used.');
const codeRemoved = () => new ApiError(422, 'validation_failed', 'Some fields are invalid.', [{ path: 'code', code: 'code_removed' }]);
const hasPending = () => new ApiError(409, 'has_pending_requests', 'Decide the pending payment requests for this first.');

/** Batch guards: the row is exactly as it was when we read it (nobody edited it in between). */
const planUnchanged = (db: Db, row: PlanRow) => guardExists(db, sql`select 1 from ${plans} where ${plans.id} = ${row.id} and ${plans.updatedAt} = ${row.updatedAt.getTime()}`);
const packUnchanged = (db: Db, row: PackRow) => guardExists(db, sql`select 1 from ${packs} where ${packs.id} = ${row.id} and ${packs.updatedAt} = ${row.updatedAt.getTime()}`);

// ---------------------------------------------------------------- plans

/** All plans, archived ones too, in display order, with how many dentists have each in force right now. */
export async function listPlansAdmin(db: Db, now: number): Promise<AdminPlanDto[]> {
  const rows = await db.select().from(plans).where(isNull(plans.removedAt)).orderBy(asc(plans.sort), asc(plans.code));
  const at = new Date(now);
  const counts = await db
    .select({ planId: subscriptions.planId, n: sql<number>`count(distinct ${subscriptions.userId})` })
    .from(subscriptions)
    .where(and(inArray(subscriptions.status, ['active', 'scheduled']), lte(subscriptions.startsAt, at), gt(subscriptions.endsAt, at)))
    .groupBy(subscriptions.planId);
  const byPlan = new Map(counts.map((c) => [c.planId, c.n]));
  return rows.map((r) => toAdminPlanDto(r, byPlan.get(r.id) ?? 0));
}

export async function createPlan(db: Db, ctx: AuditCtx, input: PlanCreateInput): Promise<AdminPlanDto> {
  return optimistic(async () => {
    const [existing] = await db.select({ id: plans.id, removedAt: plans.removedAt }).from(plans).where(eq(plans.code, input.code)).limit(1);
    if (existing) throw existing.removedAt ? codeRemoved() : codeTaken();
    const [top] = await db.select({ max: sql<number>`coalesce(max(${plans.sort}), 0)` }).from(plans).where(isNull(plans.removedAt));
    const topSort = top?.max ?? 0;
    const at = new Date(ctx.now);
    const row: PlanRow = {
      id: crypto.randomUUID(),
      code: input.code,
      nameEn: input.nameEn,
      nameAr: input.nameAr,
      descEn: input.descEn,
      descAr: input.descAr,
      priceMonthly: input.priceMonthly,
      priceYearly: storedYearly(input.priceYearly),
      casesPerMonth: input.casesPerMonth,
      yearlyBonusCases: input.yearlyBonusCases ?? 0,
      features: input.features,
      badge: input.badge,
      sort: topSort + 1,
      active: true,
      removedAt: null,
      createdAt: at,
      updatedAt: at,
    };
    const dto = toAdminPlanDto(row);
    const done = await runAtomic(db, [
      guardMissing(db, sql`select 1 from ${plans} where ${plans.code} = ${input.code}`),
      guard(db, sql`(select coalesce(max(${plans.sort}), 0) from ${plans} where ${plans.removedAt} is null) = ${topSort}`),
      db.insert(plans).values(row),
      auditStmt(db, ctx, 'plan.create', { type: 'plan', id: input.code }, null, dto),
    ]);
    return done ? dto : RETRY;
  });
}

export async function patchPlan(db: Db, ctx: AuditCtx, code: string, patch: PlanPatchInput, also?: AlsoInBatch): Promise<AdminPlanDto> {
  return optimistic(async () => {
    const [row] = await db.select().from(plans).where(and(eq(plans.code, code), isNull(plans.removedAt))).limit(1);
    if (!row) throw notFound('Plan');
    const set: Partial<typeof plans.$inferInsert> = { updatedAt: new Date(ctx.now) };
    if (patch.nameEn !== undefined) set.nameEn = patch.nameEn;
    if (patch.nameAr !== undefined) set.nameAr = patch.nameAr;
    if (patch.descEn !== undefined) set.descEn = patch.descEn;
    if (patch.descAr !== undefined) set.descAr = patch.descAr;
    if (patch.priceMonthly !== undefined) set.priceMonthly = patch.priceMonthly;
    if (patch.priceYearly !== undefined) set.priceYearly = storedYearly(patch.priceYearly);
    if (patch.casesPerMonth !== undefined) set.casesPerMonth = patch.casesPerMonth;
    if (patch.yearlyBonusCases !== undefined) set.yearlyBonusCases = patch.yearlyBonusCases;
    if (patch.features !== undefined) set.features = patch.features;
    if (patch.badge !== undefined) set.badge = patch.badge;
    const dto = toAdminPlanDto({ ...row, ...set } as PlanRow);
    const done = await runAtomic(db, [
      planUnchanged(db, row),
      ...(also?.guards ?? []),
      db.update(plans).set(set).where(eq(plans.id, row.id)),
      auditStmt(db, ctx, 'plan.update', { type: 'plan', id: code }, toAdminPlanDto(row), dto),
      ...(also?.items ?? []),
    ]);
    return done ? dto : RETRY;
  });
}

export async function setPlanActive(db: Db, ctx: AuditCtx, code: string, active: boolean): Promise<AdminPlanDto> {
  return optimistic(async () => {
    const [row] = await db.select().from(plans).where(and(eq(plans.code, code), isNull(plans.removedAt))).limit(1);
    if (!row) throw notFound('Plan');
    const updatedAt = new Date(ctx.now);
    const done = await runAtomic(db, [
      planUnchanged(db, row),
      db.update(plans).set({ active, updatedAt }).where(eq(plans.id, row.id)),
      auditStmt(db, ctx, active ? 'plan.restore' : 'plan.archive', { type: 'plan', id: code }, { active: row.active }, { active }),
    ]);
    return done ? toAdminPlanDto({ ...row, active, updatedAt }) : RETRY;
  });
}

export async function reorderPlans(db: Db, ctx: AuditCtx, codes: string[]): Promise<AdminPlanDto[]> {
  await optimistic(async () => {
    const rows = await db.select({ code: plans.code, sort: plans.sort }).from(plans).where(isNull(plans.removedAt));
    const known = new Set(rows.map((r) => r.code));
    if (new Set(codes).size !== codes.length || codes.length !== known.size || codes.some((c) => !known.has(c))) {
      throw new ApiError(422, 'validation_failed', 'Some fields are invalid.', [{ path: 'codes', code: 'order_mismatch' }]);
    }
    const done = await runAtomic(db, [
      guard(db, sql`(select count(*) from ${plans} where ${plans.removedAt} is null) = ${codes.length}`),
      ...codes.map((code, i) => db.update(plans).set({ sort: i + 1, updatedAt: new Date(ctx.now) }).where(eq(plans.code, code))),
      auditStmt(db, ctx, 'plan.reorder', { type: 'plan', id: '*' }, { codes: [...rows].sort((a, b) => a.sort - b.sort || a.code.localeCompare(b.code)).map((r) => r.code) }, { codes }),
    ]);
    return done ? true : RETRY;
  });
  return listPlansAdmin(db, ctx.now);
}

// ---------------------------------------------------------------- packs

export async function listPacksAdmin(db: Db): Promise<AdminPackDto[]> {
  const rows = await db.select().from(packs).where(isNull(packs.removedAt)).orderBy(asc(packs.sort), asc(packs.code));
  return rows.map(toAdminPackDto);
}

export async function createPack(db: Db, ctx: AuditCtx, input: PackCreateInput): Promise<AdminPackDto> {
  return optimistic(async () => {
    const [existing] = await db.select({ id: packs.id, removedAt: packs.removedAt }).from(packs).where(eq(packs.code, input.code)).limit(1);
    if (existing) throw existing.removedAt ? codeRemoved() : codeTaken();
    const [top] = await db.select({ max: sql<number>`coalesce(max(${packs.sort}), 0)` }).from(packs).where(isNull(packs.removedAt));
    const topSort = top?.max ?? 0;
    const at = new Date(ctx.now);
    const row: PackRow = { id: crypto.randomUUID(), code: input.code, nameEn: input.nameEn, nameAr: input.nameAr, cases: input.cases, price: input.price, active: true, sort: topSort + 1, removedAt: null, createdAt: at, updatedAt: at };
    const dto = toAdminPackDto(row);
    const done = await runAtomic(db, [
      guardMissing(db, sql`select 1 from ${packs} where ${packs.code} = ${input.code}`),
      guard(db, sql`(select coalesce(max(${packs.sort}), 0) from ${packs} where ${packs.removedAt} is null) = ${topSort}`),
      db.insert(packs).values(row),
      auditStmt(db, ctx, 'pack.create', { type: 'pack', id: input.code }, null, dto),
    ]);
    return done ? dto : RETRY;
  });
}

export async function patchPack(db: Db, ctx: AuditCtx, code: string, patch: PackPatchInput): Promise<AdminPackDto> {
  return optimistic(async () => {
    const [row] = await db.select().from(packs).where(and(eq(packs.code, code), isNull(packs.removedAt))).limit(1);
    if (!row) throw notFound('Pack');
    const set: Partial<typeof packs.$inferInsert> = { updatedAt: new Date(ctx.now) };
    if (patch.nameEn !== undefined) set.nameEn = patch.nameEn;
    if (patch.nameAr !== undefined) set.nameAr = patch.nameAr;
    if (patch.cases !== undefined) set.cases = patch.cases;
    if (patch.price !== undefined) set.price = patch.price;
    const dto = toAdminPackDto({ ...row, ...set } as PackRow);
    const done = await runAtomic(db, [
      packUnchanged(db, row),
      db.update(packs).set(set).where(eq(packs.id, row.id)),
      auditStmt(db, ctx, 'pack.update', { type: 'pack', id: code }, toAdminPackDto(row), dto),
    ]);
    return done ? dto : RETRY;
  });
}

export async function setPackActive(db: Db, ctx: AuditCtx, code: string, active: boolean): Promise<AdminPackDto> {
  return optimistic(async () => {
    const [row] = await db.select().from(packs).where(and(eq(packs.code, code), isNull(packs.removedAt))).limit(1);
    if (!row) throw notFound('Pack');
    const updatedAt = new Date(ctx.now);
    const done = await runAtomic(db, [
      packUnchanged(db, row),
      db.update(packs).set({ active, updatedAt }).where(eq(packs.id, row.id)),
      auditStmt(db, ctx, active ? 'pack.restore' : 'pack.archive', { type: 'pack', id: code }, { active: row.active }, { active }),
    ]);
    return done ? toAdminPackDto({ ...row, active, updatedAt }) : RETRY;
  });
}

export async function reorderPacks(db: Db, ctx: AuditCtx, codes: string[]): Promise<AdminPackDto[]> {
  await optimistic(async () => {
    const rows = await db.select({ code: packs.code, sort: packs.sort }).from(packs).where(isNull(packs.removedAt));
    const known = new Set(rows.map((r) => r.code));
    if (new Set(codes).size !== codes.length || codes.length !== known.size || codes.some((c) => !known.has(c))) {
      throw new ApiError(422, 'validation_failed', 'Some fields are invalid.', [{ path: 'codes', code: 'order_mismatch' }]);
    }
    const done = await runAtomic(db, [
      guard(db, sql`(select count(*) from ${packs} where ${packs.removedAt} is null) = ${codes.length}`),
      ...codes.map((code, i) => db.update(packs).set({ sort: i + 1, updatedAt: new Date(ctx.now) }).where(eq(packs.code, code))),
      auditStmt(db, ctx, 'pack.reorder', { type: 'pack', id: '*' }, { codes: [...rows].sort((a, b) => a.sort - b.sort || a.code.localeCompare(b.code)).map((r) => r.code) }, { codes }),
    ]);
    return done ? true : RETRY;
  });
  return listPacksAdmin(db);
}

// ---------------------------------------------------------------- removal (soft delete)

const pendingFor = (col: 'plan_id' | 'pack_id', id: string) => sql`select 1 from payment_requests where ${sql.raw(col)} = ${id} and status = 'pending'`;

/**
 * Remove a plan for good: hidden from the catalog and every admin list, the code can never be reused, existing
 * subscriptions keep running until they end and every history screen still shows the name. Refused (409) while a pending
 * payment request points at it. The guard "no pending request" sits in the same batch as the write, so a request created at the
 * same moment either wins (the removal starts again and is refused) or loses (its own guard fails).
 */
export async function removePlan(db: Db, ctx: AuditCtx, code: string): Promise<void> {
  await optimistic(async () => {
    const [row] = await db.select().from(plans).where(and(eq(plans.code, code), isNull(plans.removedAt))).limit(1);
    if (!row) throw notFound('Plan');
    const [pending] = await db.all<{ n: number }>(sql`select count(*) as n from payment_requests where plan_id = ${row.id} and status = 'pending'`);
    if ((pending?.n ?? 0) > 0) throw hasPending();
    const at = new Date(ctx.now);
    const done = await runAtomic(db, [
      planUnchanged(db, row),
      guardMissing(db, pendingFor('plan_id', row.id)),
      db.update(plans).set({ removedAt: at, active: false, updatedAt: at }).where(eq(plans.id, row.id)),
      auditStmt(db, ctx, 'plan.removed', { type: 'plan', id: code }, toAdminPlanDto(row), { removed: true, name: { en: row.nameEn, ar: row.nameAr } }),
    ]);
    return done ? true : RETRY;
  });
}

/** Same as `removePlan`, for an extra-case pack. */
export async function removePack(db: Db, ctx: AuditCtx, code: string): Promise<void> {
  await optimistic(async () => {
    const [row] = await db.select().from(packs).where(and(eq(packs.code, code), isNull(packs.removedAt))).limit(1);
    if (!row) throw notFound('Pack');
    const [pending] = await db.all<{ n: number }>(sql`select count(*) as n from payment_requests where pack_id = ${row.id} and status = 'pending'`);
    if ((pending?.n ?? 0) > 0) throw hasPending();
    const at = new Date(ctx.now);
    const done = await runAtomic(db, [
      packUnchanged(db, row),
      guardMissing(db, pendingFor('pack_id', row.id)),
      db.update(packs).set({ removedAt: at, active: false, updatedAt: at }).where(eq(packs.id, row.id)),
      auditStmt(db, ctx, 'pack.removed', { type: 'pack', id: code }, toAdminPackDto(row), { removed: true, name: { en: row.nameEn, ar: row.nameAr } }),
    ]);
    return done ? true : RETRY;
  });
}
