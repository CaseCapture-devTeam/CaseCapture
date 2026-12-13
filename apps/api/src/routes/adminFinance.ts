import { Hono } from 'hono';
import { every } from 'hono/combine';
import type { Context, MiddlewareHandler } from 'hono';
import {
  categoryInputSchema,
  expenseInputSchema,
  financeExportQuerySchema,
  financeSummaryQuerySchema,
  GOAL_KINDS,
  goalInputSchema,
  proposalApproveSchema,
  proposalCreateSchema,
  proposalNoticePutSchema,
  scenarioInputSchema,
  type GoalKind,
  isFinanceMonth,
  rateInputSchema,
  type FinanceCategoriesResponse,
  type FinanceExpensesResponse,
} from '@casecapture/shared';
import type { AppDeps } from '../ports.js';
import { getStaff, requirePermission } from '../lib/authMiddleware.js';
import { csvResponse } from '../lib/csv.js';
import { ApiError, sendError } from '../lib/errors.js';
import { parseJsonBody } from '../lib/validate.js';
import { audit, auditCtx } from '../services/audit.js';
import { approveProposal, cancelProposal, createProposal, listProposals, putProposalNotice, rejectProposal, undoProposal } from '../services/financeProposals.js';
import { getFinanceFacts } from '../services/financeFacts.js';
import { createScenario, deleteGoal, deleteScenario, listGoals, listScenarios, setGoal, updateScenario } from '../services/financeScenarios.js';
import { createCategory, createExpense, deleteExpense, financeCsv, getFinanceSummary, getRate, listCategories, listExpenses, setRate, updateExpense } from '../services/finance.js';
import { parseQuery } from './adminHelpers.js';

const ID_RE = /^[A-Za-z0-9-]{1,40}$/;

/**
 * Owner Console "Finance": income, expenses, profit, the monthly exchange rate and the CSV the owner opens in Excel.
 * OWNER ONLY: any staff member who is signed in with two-step login passes `requirePermission`, then the role itself must be `owner`
 * (the role is read from the database on every request, so a demoted owner loses access at once). No permission is added to the roles editor.
 */
export function createAdminFinanceRoutes(deps: AppDeps): Hono {
  const app = new Hono();
  const { db, now } = deps;
  const ownerOnly: MiddlewareHandler = every(requirePermission(deps.config, db), async (c, next) => {
    if (getStaff(c).role !== 'owner') return sendError(c, 403, 'forbidden', 'Only the owner can open Finance.');
    await next();
  });
  const ctxOf = (c: Parameters<typeof getStaff>[0]) => auditCtx(c, getStaff(c).userId, now());
  const idParam = (c: Context, what: string): string => {
    const id = c.req.param('id') ?? '';
    if (!ID_RE.test(id)) throw new ApiError(404, 'not_found', `${what} not found.`);
    return id;
  };
  const monthParam = (c: Context): string => {
    const month = c.req.param('month') ?? '';
    if (!isFinanceMonth(month)) throw new ApiError(404, 'not_found', 'Month not found.');
    return month;
  };

  app.get('/admin/finance/summary', ownerOnly, async (c) => c.json(await getFinanceSummary(db, now(), parseQuery(c, financeSummaryQuerySchema))));

  // ---- expenses
  app.get('/admin/finance/expenses', ownerOnly, async (c) => c.json({ expenses: await listExpenses(db) } satisfies FinanceExpensesResponse));
  app.post('/admin/finance/expenses', ownerOnly, async (c) => c.json({ expense: await createExpense(db, ctxOf(c), await parseJsonBody(c, expenseInputSchema)) }, 201));
  app.put('/admin/finance/expenses/:id', ownerOnly, async (c) => c.json({ expense: await updateExpense(db, ctxOf(c), idParam(c, 'Expense'), await parseJsonBody(c, expenseInputSchema)) }));
  app.delete('/admin/finance/expenses/:id', ownerOnly, async (c) => c.json(await deleteExpense(db, ctxOf(c), idParam(c, 'Expense'))));

  // ---- exchange rate per month
  app.get('/admin/finance/rates/:month', ownerOnly, async (c) => c.json(await getRate(db, monthParam(c))));
  app.put('/admin/finance/rates/:month', ownerOnly, async (c) => {
    const month = monthParam(c);
    const { egpPerUsd } = await parseJsonBody(c, rateInputSchema);
    return c.json(await setRate(db, ctxOf(c), month, egpPerUsd));
  });

  // ---- expense groups
  app.get('/admin/finance/categories', ownerOnly, async (c) => c.json({ categories: await listCategories(db) } satisfies FinanceCategoriesResponse));
  app.post('/admin/finance/categories', ownerOnly, async (c) => c.json({ category: await createCategory(db, ctxOf(c), await parseJsonBody(c, categoryInputSchema)) }, 201));

  // ---- the decisions: readings, proposals the owner approves, saved what-ifs and goals (see services/financeProposals.ts)
  app.get('/admin/finance/facts', ownerOnly, async (c) => c.json(await getFinanceFacts(db, now())));
  // Opening the list also starts any scheduled change whose day has come (the daily job is the other place).
  app.get('/admin/finance/proposals', ownerOnly, async (c) => c.json(await listProposals(deps, getStaff(c).userId, now())));
  app.post('/admin/finance/proposals', ownerOnly, async (c) => c.json({ proposal: await createProposal(db, ctxOf(c), await parseJsonBody(c, proposalCreateSchema)) }, 201));
  app.post('/admin/finance/proposals/:id/approve', ownerOnly, async (c) => c.json({ proposal: await approveProposal(deps, ctxOf(c), idParam(c, 'Proposal'), await parseJsonBody(c, proposalApproveSchema)) }));
  app.post('/admin/finance/proposals/:id/reject', ownerOnly, async (c) => c.json({ proposal: await rejectProposal(db, ctxOf(c), idParam(c, 'Proposal')) }));
  app.post('/admin/finance/proposals/:id/cancel', ownerOnly, async (c) => c.json({ proposal: await cancelProposal(deps, ctxOf(c), idParam(c, 'Proposal')) }));
  app.put('/admin/finance/proposals/:id/notice', ownerOnly, async (c) => c.json({ proposal: await putProposalNotice(deps, ctxOf(c), idParam(c, 'Proposal'), await parseJsonBody(c, proposalNoticePutSchema)) }));
  app.post('/admin/finance/proposals/:id/undo', ownerOnly, async (c) => c.json({ proposal: await undoProposal(deps, ctxOf(c), idParam(c, 'Proposal')) }));

  app.get('/admin/finance/scenarios', ownerOnly, async (c) => c.json({ scenarios: await listScenarios(db, getStaff(c).userId) }));
  app.post('/admin/finance/scenarios', ownerOnly, async (c) => c.json({ scenario: await createScenario(db, ctxOf(c), getStaff(c).userId, await parseJsonBody(c, scenarioInputSchema)) }, 201));
  app.put('/admin/finance/scenarios/:id', ownerOnly, async (c) => c.json({ scenario: await updateScenario(db, ctxOf(c), getStaff(c).userId, idParam(c, 'Scenario'), await parseJsonBody(c, scenarioInputSchema)) }));
  app.delete('/admin/finance/scenarios/:id', ownerOnly, async (c) => {
    await deleteScenario(db, ctxOf(c), getStaff(c).userId, idParam(c, 'Scenario'));
    return c.json({ ok: true });
  });

  const goalKind = (c: Context): GoalKind => {
    const kind = c.req.param('kind') ?? '';
    if (!(GOAL_KINDS as readonly string[]).includes(kind)) throw new ApiError(404, 'not_found', 'Goal not found.');
    return kind as GoalKind;
  };
  app.get('/admin/finance/goals', ownerOnly, async (c) => c.json({ goals: await listGoals(db, getStaff(c).userId) }));
  app.put('/admin/finance/goals/:kind', ownerOnly, async (c) => {
    const kind = goalKind(c);
    return c.json({ goal: await setGoal(db, ctxOf(c), getStaff(c).userId, kind, await parseJsonBody(c, goalInputSchema)) });
  });
  app.delete('/admin/finance/goals/:kind', ownerOnly, async (c) => {
    await deleteGoal(db, ctxOf(c), getStaff(c).userId, goalKind(c));
    return c.json({ ok: true });
  });

  // ---- CSV for Excel (UTF-8 with a BOM): one row per month, then the expense list
  app.get('/admin/finance/export', ownerOnly, async (c) => {
    const q = parseQuery(c, financeExportQuerySchema);
    const [summary, expenses] = [await getFinanceSummary(db, now(), q), await listExpenses(db)];
    await audit(db, ctxOf(c), 'export.finance', { type: 'export', id: 'finance' }, null, null, { months: q.months, currency: q.currency });
    return csvResponse(c, 'casecapture-finance.csv', financeCsv(summary, expenses));
  });

  return app;
}
