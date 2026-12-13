import { randomUUID } from 'node:crypto';
import { and, asc, eq, sql } from 'drizzle-orm';
import {
  SCENARIOS_MAX,
  goalProblems,
  scenarioInputsSchema,
  type FinanceGoalDto,
  type FinanceScenarioDto,
  type GoalInput,
  type GoalKind,
  type ScenarioInput,
} from '@casecapture/shared';
import type { Db } from '../db/client.js';
import { guard, optimistic, RETRY, runAtomic } from '../db/atomic.js';
import { financeGoals, financeScenarios } from '../db/schema.js';
import { ApiError } from '../lib/errors.js';
import { auditStmt, type AuditCtx } from './audit.js';

/** The owner's saved what-ifs of the forecast and the goals he sets. Both are PER OWNER (the signed-in owner's rows only), small, and every change is audited with its own line. */

type ScenarioRow = typeof financeScenarios.$inferSelect;
type GoalRow = typeof financeGoals.$inferSelect;

const toScenario = (r: ScenarioRow): FinanceScenarioDto => ({
  id: r.id,
  name: r.name,
  // A stored value that no longer validates reads as "as today" rather than breaking the page.
  inputs: scenarioInputsSchema.safeParse(r.inputsJson).data ?? { pricePerCase: null, planPrice: null, newPayingPerMonth: null, extraMonthlyCosts: null },
  createdAt: r.createdAt.toISOString(),
  updatedAt: r.updatedAt.toISOString(),
});

const toGoal = (r: GoalRow): FinanceGoalDto => ({ kind: r.kind as GoalKind, target: r.target, byDate: r.byDate, currency: r.currency === 'EGP' || r.currency === 'USD' ? r.currency : null, updatedAt: r.updatedAt.toISOString() });

export async function listScenarios(db: Db, ownerId: string): Promise<FinanceScenarioDto[]> {
  return (await db.select().from(financeScenarios).where(eq(financeScenarios.ownerId, ownerId)).orderBy(asc(financeScenarios.createdAt), asc(financeScenarios.id))).map(toScenario);
}

const scenarioTarget = (id: string) => ({ type: 'finance_scenario', id });

export async function createScenario(db: Db, ctx: AuditCtx, ownerId: string, input: ScenarioInput): Promise<FinanceScenarioDto> {
  const id = randomUUID();
  await optimistic(async () => {
    const mine = await listScenarios(db, ownerId);
    if (mine.length >= SCENARIOS_MAX) throw new ApiError(409, 'scenario_limit', `You can keep up to ${SCENARIOS_MAX} scenarios. Delete one first.`);
    const ok = await runAtomic(db, [
      guard(db, sql`(select count(*) from finance_scenarios where owner_id = ${ownerId}) = ${mine.length}`),
      db.insert(financeScenarios).values({ id, ownerId, name: input.name, inputsJson: input.inputs, createdAt: new Date(ctx.now), updatedAt: new Date(ctx.now) }),
      auditStmt(db, ctx, 'finance.scenario.save', scenarioTarget(id), null, input),
    ]);
    return ok ? true : RETRY;
  });
  return (await listScenarios(db, ownerId)).find((s) => s.id === id)!;
}

export async function updateScenario(db: Db, ctx: AuditCtx, ownerId: string, id: string, input: ScenarioInput): Promise<FinanceScenarioDto> {
  const [row] = await db.select().from(financeScenarios).where(and(eq(financeScenarios.id, id), eq(financeScenarios.ownerId, ownerId))).limit(1);
  if (!row) throw new ApiError(404, 'not_found', 'Scenario not found.');
  await runAtomic(db, [
    db.update(financeScenarios).set({ name: input.name, inputsJson: input.inputs, updatedAt: new Date(ctx.now) }).where(and(eq(financeScenarios.id, id), eq(financeScenarios.ownerId, ownerId))),
    auditStmt(db, ctx, 'finance.scenario.save', scenarioTarget(id), { name: row.name, inputs: row.inputsJson }, input),
  ]);
  return (await listScenarios(db, ownerId)).find((s) => s.id === id)!;
}

export async function deleteScenario(db: Db, ctx: AuditCtx, ownerId: string, id: string): Promise<void> {
  const [row] = await db.select().from(financeScenarios).where(and(eq(financeScenarios.id, id), eq(financeScenarios.ownerId, ownerId))).limit(1);
  if (!row) throw new ApiError(404, 'not_found', 'Scenario not found.');
  await runAtomic(db, [
    db.delete(financeScenarios).where(and(eq(financeScenarios.id, id), eq(financeScenarios.ownerId, ownerId))),
    auditStmt(db, ctx, 'finance.scenario.delete', scenarioTarget(id), { name: row.name, inputs: row.inputsJson }, null),
  ]);
}

// ---------------------------------------------------------------- goals

export async function listGoals(db: Db, ownerId: string): Promise<FinanceGoalDto[]> {
  return (await db.select().from(financeGoals).where(eq(financeGoals.ownerId, ownerId)).orderBy(asc(financeGoals.kind))).map(toGoal);
}

const goalTarget = (kind: GoalKind) => ({ type: 'finance_goal', id: kind });

/** Set (or change) the owner's goal of this kind: one goal per kind. */
export async function setGoal(db: Db, ctx: AuditCtx, ownerId: string, kind: GoalKind, input: GoalInput): Promise<FinanceGoalDto> {
  const problems = goalProblems(kind, input);
  if (problems.length > 0) throw new ApiError(422, 'validation_failed', 'Some fields are invalid.', problems);
  const [before] = await db.select().from(financeGoals).where(and(eq(financeGoals.ownerId, ownerId), eq(financeGoals.kind, kind))).limit(1);
  await runAtomic(db, [
    db
      .insert(financeGoals)
      .values({ id: randomUUID(), ownerId, kind, target: input.target, byDate: input.byDate, currency: input.currency, createdAt: new Date(ctx.now), updatedAt: new Date(ctx.now) })
      .onConflictDoUpdate({ target: [financeGoals.ownerId, financeGoals.kind], set: { target: input.target, byDate: input.byDate, currency: input.currency, updatedAt: new Date(ctx.now) } }),
    auditStmt(db, ctx, 'finance.goal.set', goalTarget(kind), before ? { target: before.target, byDate: before.byDate, currency: before.currency } : null, input),
  ]);
  return (await listGoals(db, ownerId)).find((g) => g.kind === kind)!;
}

export async function deleteGoal(db: Db, ctx: AuditCtx, ownerId: string, kind: GoalKind): Promise<void> {
  const [before] = await db.select().from(financeGoals).where(and(eq(financeGoals.ownerId, ownerId), eq(financeGoals.kind, kind))).limit(1);
  if (!before) throw new ApiError(404, 'not_found', 'Goal not found.');
  await runAtomic(db, [
    db.delete(financeGoals).where(and(eq(financeGoals.ownerId, ownerId), eq(financeGoals.kind, kind))),
    auditStmt(db, ctx, 'finance.goal.delete', goalTarget(kind), { target: before.target, byDate: before.byDate, currency: before.currency }, null),
  ]);
}
