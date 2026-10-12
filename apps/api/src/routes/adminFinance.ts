import { Hono } from 'hono';
import { every } from 'hono/combine';
import type { Context, MiddlewareHandler } from 'hono';
import {
  categoryInputSchema,
  expenseInputSchema,
  financeExportQuerySchema,
  financeSummaryQuerySchema,
  isFinanceMonth,
  rateInputSchema,
  type FinanceCategoriesResponse,
  type FinanceExpensesResponse,
} from '@casecapture/shared';
import type { AppDeps } from '../app.js';
import { getStaff, requirePermission } from '../lib/authMiddleware.js';
import { csvResponse } from '../lib/csv.js';
import { ApiError, sendError } from '../lib/errors.js';
import { parseJsonBody } from '../lib/validate.js';
import { audit, auditCtx } from '../services/audit.js';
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

  // ---- CSV for Excel (UTF-8 with a BOM): one row per month, then the expense list
  app.get('/admin/finance/export', ownerOnly, async (c) => {
    const q = parseQuery(c, financeExportQuerySchema);
    const [summary, expenses] = [await getFinanceSummary(db, now(), q), await listExpenses(db)];
    await audit(db, ctxOf(c), 'export.finance', { type: 'export', id: 'finance' }, null, null, { months: q.months, currency: q.currency });
    return csvResponse(c, 'casecapture-finance.csv', financeCsv(summary, expenses));
  });

  return app;
}
