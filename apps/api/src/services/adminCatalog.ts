import { and, asc, eq, gt, lte, inArray, sql } from 'drizzle-orm';
import type { AdminPackDto, AdminPlanDto, PackCreateInput, PackPatchInput, PlanCreateInput, PlanPatchInput } from '@casecapture/shared';
import type { Db } from '../db/client.js';
import { runTx } from '../db/tx.js';
import { packs, plans, subscriptions } from '../db/schema.js';
import { ApiError } from '../lib/errors.js';
import { audit, type AuditCtx } from './audit.js';
import { planFeaturesOf } from './catalog.js';

type PlanRow = typeof plans.$inferSelect;
type PackRow = typeof packs.$inferSelect;

export function toAdminPlanDto(p: PlanRow, activeSubscribers = 0): AdminPlanDto {
  return {
    code: p.code,
    name: { en: p.nameEn, ar: p.nameAr },
    description: { en: p.descEn, ar: p.descAr },
    priceMonthly: p.priceMonthly,
    priceYearly: p.priceYearly,
    casesPerMonth: p.casesPerMonth,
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

// ---------------------------------------------------------------- plans

/** All plans, archived ones too, in display order, with how many dentists have each in force right now. */
export async function listPlansAdmin(db: Db, now: number): Promise<AdminPlanDto[]> {
  const rows = await db.select().from(plans).orderBy(asc(plans.sort), asc(plans.code));
  const at = new Date(now);
  const counts = await db
    .select({ planId: subscriptions.planId, n: sql<number>`count(distinct ${subscriptions.userId})::int` })
    .from(subscriptions)
    .where(and(inArray(subscriptions.status, ['active', 'scheduled']), lte(subscriptions.startsAt, at), gt(subscriptions.endsAt, at)))
    .groupBy(subscriptions.planId);
  const byPlan = new Map(counts.map((c) => [c.planId, c.n]));
  return rows.map((r) => toAdminPlanDto(r, byPlan.get(r.id) ?? 0));
}

export async function createPlan(db: Db, ctx: AuditCtx, input: PlanCreateInput): Promise<AdminPlanDto> {
  return runTx(db, async (tx) => {
    const [existing] = await tx.select({ id: plans.id }).from(plans).where(eq(plans.code, input.code)).limit(1);
    if (existing) throw codeTaken();
    const [top] = await tx.select({ max: sql<number>`coalesce(max(${plans.sort}), 0)::int` }).from(plans);
    const [row] = await tx
      .insert(plans)
      .values({
        code: input.code,
        nameEn: input.nameEn,
        nameAr: input.nameAr,
        descEn: input.descEn,
        descAr: input.descAr,
        priceMonthly: input.priceMonthly,
        priceYearly: input.priceYearly,
        casesPerMonth: input.casesPerMonth,
        features: input.features,
        badge: input.badge,
        sort: (top?.max ?? 0) + 1,
        createdAt: new Date(ctx.now),
        updatedAt: new Date(ctx.now),
      })
      .returning();
    const dto = toAdminPlanDto(row!);
    await audit(tx, ctx, 'plan.create', { type: 'plan', id: input.code }, null, dto);
    return dto;
  });
}

export async function patchPlan(db: Db, ctx: AuditCtx, code: string, patch: PlanPatchInput): Promise<AdminPlanDto> {
  return runTx(db, async (tx) => {
    const [row] = await tx.select().from(plans).where(eq(plans.code, code)).for('update');
    if (!row) throw notFound('Plan');
    const set: Partial<typeof plans.$inferInsert> = { updatedAt: new Date(ctx.now) };
    if (patch.nameEn !== undefined) set.nameEn = patch.nameEn;
    if (patch.nameAr !== undefined) set.nameAr = patch.nameAr;
    if (patch.descEn !== undefined) set.descEn = patch.descEn;
    if (patch.descAr !== undefined) set.descAr = patch.descAr;
    if (patch.priceMonthly !== undefined) set.priceMonthly = patch.priceMonthly;
    if (patch.priceYearly !== undefined) set.priceYearly = patch.priceYearly;
    if (patch.casesPerMonth !== undefined) set.casesPerMonth = patch.casesPerMonth;
    if (patch.features !== undefined) set.features = patch.features;
    if (patch.badge !== undefined) set.badge = patch.badge;
    const [updated] = await tx.update(plans).set(set).where(eq(plans.id, row.id)).returning();
    const dto = toAdminPlanDto(updated!);
    await audit(tx, ctx, 'plan.update', { type: 'plan', id: code }, toAdminPlanDto(row), dto);
    return dto;
  });
}

export async function setPlanActive(db: Db, ctx: AuditCtx, code: string, active: boolean): Promise<AdminPlanDto> {
  return runTx(db, async (tx) => {
    const [row] = await tx.select().from(plans).where(eq(plans.code, code)).for('update');
    if (!row) throw notFound('Plan');
    const [updated] = await tx.update(plans).set({ active, updatedAt: new Date(ctx.now) }).where(eq(plans.id, row.id)).returning();
    await audit(tx, ctx, active ? 'plan.restore' : 'plan.archive', { type: 'plan', id: code }, { active: row.active }, { active });
    return toAdminPlanDto(updated!);
  });
}

export async function reorderPlans(db: Db, ctx: AuditCtx, codes: string[]): Promise<AdminPlanDto[]> {
  await runTx(db, async (tx) => {
    const rows = await tx.select({ code: plans.code, sort: plans.sort }).from(plans);
    const known = new Set(rows.map((r) => r.code));
    if (new Set(codes).size !== codes.length || codes.length !== known.size || codes.some((c) => !known.has(c))) {
      throw new ApiError(422, 'validation_failed', 'Some fields are invalid.', [{ path: 'codes', code: 'order_mismatch' }]);
    }
    for (const [i, code] of codes.entries()) await tx.update(plans).set({ sort: i + 1, updatedAt: new Date(ctx.now) }).where(eq(plans.code, code));
    await audit(tx, ctx, 'plan.reorder', { type: 'plan', id: '*' }, { codes: [...rows].sort((a, b) => a.sort - b.sort || a.code.localeCompare(b.code)).map((r) => r.code) }, { codes });
  });
  return listPlansAdmin(db, ctx.now);
}

// ---------------------------------------------------------------- packs

export async function listPacksAdmin(db: Db): Promise<AdminPackDto[]> {
  const rows = await db.select().from(packs).orderBy(asc(packs.sort), asc(packs.code));
  return rows.map(toAdminPackDto);
}

export async function createPack(db: Db, ctx: AuditCtx, input: PackCreateInput): Promise<AdminPackDto> {
  return runTx(db, async (tx) => {
    const [existing] = await tx.select({ id: packs.id }).from(packs).where(eq(packs.code, input.code)).limit(1);
    if (existing) throw codeTaken();
    const [top] = await tx.select({ max: sql<number>`coalesce(max(${packs.sort}), 0)::int` }).from(packs);
    const [row] = await tx
      .insert(packs)
      .values({ code: input.code, nameEn: input.nameEn, nameAr: input.nameAr, cases: input.cases, price: input.price, sort: (top?.max ?? 0) + 1, createdAt: new Date(ctx.now), updatedAt: new Date(ctx.now) })
      .returning();
    const dto = toAdminPackDto(row!);
    await audit(tx, ctx, 'pack.create', { type: 'pack', id: input.code }, null, dto);
    return dto;
  });
}

export async function patchPack(db: Db, ctx: AuditCtx, code: string, patch: PackPatchInput): Promise<AdminPackDto> {
  return runTx(db, async (tx) => {
    const [row] = await tx.select().from(packs).where(eq(packs.code, code)).for('update');
    if (!row) throw notFound('Pack');
    const set: Partial<typeof packs.$inferInsert> = { updatedAt: new Date(ctx.now) };
    if (patch.nameEn !== undefined) set.nameEn = patch.nameEn;
    if (patch.nameAr !== undefined) set.nameAr = patch.nameAr;
    if (patch.cases !== undefined) set.cases = patch.cases;
    if (patch.price !== undefined) set.price = patch.price;
    const [updated] = await tx.update(packs).set(set).where(eq(packs.id, row.id)).returning();
    await audit(tx, ctx, 'pack.update', { type: 'pack', id: code }, toAdminPackDto(row), toAdminPackDto(updated!));
    return toAdminPackDto(updated!);
  });
}

export async function setPackActive(db: Db, ctx: AuditCtx, code: string, active: boolean): Promise<AdminPackDto> {
  return runTx(db, async (tx) => {
    const [row] = await tx.select().from(packs).where(eq(packs.code, code)).for('update');
    if (!row) throw notFound('Pack');
    const [updated] = await tx.update(packs).set({ active, updatedAt: new Date(ctx.now) }).where(eq(packs.id, row.id)).returning();
    await audit(tx, ctx, active ? 'pack.restore' : 'pack.archive', { type: 'pack', id: code }, { active: row.active }, { active });
    return toAdminPackDto(updated!);
  });
}

export async function reorderPacks(db: Db, ctx: AuditCtx, codes: string[]): Promise<AdminPackDto[]> {
  await runTx(db, async (tx) => {
    const rows = await tx.select({ code: packs.code, sort: packs.sort }).from(packs);
    const known = new Set(rows.map((r) => r.code));
    if (new Set(codes).size !== codes.length || codes.length !== known.size || codes.some((c) => !known.has(c))) {
      throw new ApiError(422, 'validation_failed', 'Some fields are invalid.', [{ path: 'codes', code: 'order_mismatch' }]);
    }
    for (const [i, code] of codes.entries()) await tx.update(packs).set({ sort: i + 1, updatedAt: new Date(ctx.now) }).where(eq(packs.code, code));
    await audit(tx, ctx, 'pack.reorder', { type: 'pack', id: '*' }, { codes: [...rows].sort((a, b) => a.sort - b.sort || a.code.localeCompare(b.code)).map((r) => r.code) }, { codes });
  });
  return listPacksAdmin(db);
}
