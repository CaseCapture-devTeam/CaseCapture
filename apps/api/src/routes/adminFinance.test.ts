import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import type { FinanceCategoriesResponse, FinanceExpenseDto, FinanceExpensesResponse, FinanceRateResponse, FinanceSummaryResponse } from '@casecapture/shared';
import { createTestContext, type TestContext } from '../test/helpers.js';
import { api, json } from '../test/adminHelpers.js';
import { NOW, seedFinanceFixture, type FinanceFixture } from '../test/financeFixture.js';
import { adminAuditLog } from '../db/schema.js';
import { serverCostLine, upsertMeterExpense } from '../services/finance.js';

const expenseBody = (over: Record<string, unknown> = {}) => ({ title: 'Ads', category: 'marketing', kind: 'monthly', amount: 3000, currency: 'EGP', startsOn: '2026-08-15', endsOn: null, note: null, ...over });

describe('Finance (owner only)', () => {
  let ctx: TestContext;
  let f: FinanceFixture;
  const auditOf = async (action: string) => ctx.db.select().from(adminAuditLog).where(eq(adminAuditLog.action, action));
  const owner = () => f.owner.token;
  const summary = async (q = 'months=3&currency=EGP') => {
    const res = await api(ctx, owner(), `/v1/admin/finance/summary?${q}`);
    expect(res.status).toBe(200);
    return json<FinanceSummaryResponse>(res);
  };
  const create = async (body: Record<string, unknown>) => {
    const res = await api(ctx, owner(), '/v1/admin/finance/expenses', { body });
    expect(res.status, JSON.stringify(await res.clone().json())).toBe(201);
    return (await json<{ expense: FinanceExpenseDto }>(res)).expense;
  };

  beforeAll(async () => {
    ctx = await createTestContext({ simpleCatalogue: true });
    f = await seedFinanceFixture(ctx);
    ctx.setNow(NOW);
  });
  afterAll(() => ctx.close());

  describe('who may open it', () => {
    const calls: [string, string, unknown?][] = [
      ['GET', '/v1/admin/finance/summary'],
      ['GET', '/v1/admin/finance/expenses'],
      ['POST', '/v1/admin/finance/expenses', expenseBody()],
      ['PUT', '/v1/admin/finance/expenses/abc', expenseBody()],
      ['DELETE', '/v1/admin/finance/expenses/abc'],
      ['GET', '/v1/admin/finance/rates/2026-10'],
      ['PUT', '/v1/admin/finance/rates/2026-10', { egpPerUsd: 5000 }],
      ['GET', '/v1/admin/finance/categories'],
      ['POST', '/v1/admin/finance/categories', { nameEn: 'Legal' }],
      ['GET', '/v1/admin/finance/export'],
    ];

    it('every route refuses a manager, other staff and a dentist with 403 (and nothing is written)', async () => {
      for (const who of [f.manager, f.support, f.dentist]) {
        for (const [method, path, body] of calls) {
          const res = await api(ctx, who.token, path, { method, ...(body ? { body } : {}) });
          expect(res.status, `${who.email} ${method} ${path}`).toBe(403);
        }
      }
      expect((await api(ctx, owner(), '/v1/admin/finance/expenses').then((r) => json<FinanceExpensesResponse>(r))).expenses).toEqual([]);
      expect(await auditOf('finance.expense.create')).toHaveLength(0);
    });

    it('refuses a request without a login with 401', async () => {
      expect((await api(ctx, null, '/v1/admin/finance/summary')).status).toBe(401);
    });

    it('answers the owner, and never lets a browser keep a copy', async () => {
      const res = await api(ctx, owner(), '/v1/admin/finance/summary');
      expect(res.status).toBe(200);
      expect(res.headers.get('cache-control')).toBe('no-store');
    });
  });

  describe('expenses: create, change, end, remove, with a record of every change', () => {
    it('creates an expense with the owner as author and writes one audit row', async () => {
      const e = await create(expenseBody({ title: '  Ads  ', note: 'Facebook' }));
      expect(e).toMatchObject({ title: 'Ads', category: 'marketing', kind: 'monthly', amount: 3000, currency: 'EGP', startsOn: '2026-08-15', endsOn: null, note: 'Facebook', source: 'owner' });
      const [row] = await auditOf('finance.expense.create');
      expect(row).toMatchObject({ actorId: f.owner.id, targetType: 'finance_expense', targetId: e.id, before: null });
      expect(row!.after).toMatchObject({ title: 'Ads', amount: 3000 });

      const list = (await json<FinanceExpensesResponse>(await api(ctx, owner(), '/v1/admin/finance/expenses'))).expenses;
      expect(list.map((x) => x.id)).toContain(e.id);
    });

    it('a one-time expense has no end date even if one is sent', async () => {
      const e = await create(expenseBody({ title: 'Setup', kind: 'once', endsOn: '2026-12-31' }));
      expect(e.endsOn).toBeNull();
    });

    it('changes an expense (PUT replaces it) and records before and after', async () => {
      const e = await create(expenseBody({ title: 'Tools', category: 'server', amount: 100, currency: 'USD' }));
      ctx.advance(1000);
      const res = await api(ctx, owner(), `/v1/admin/finance/expenses/${e.id}`, { method: 'PUT', body: expenseBody({ title: 'Tools', category: 'server', amount: 150, currency: 'USD', note: 'new plan' }) });
      expect(res.status).toBe(200);
      expect((await json<{ expense: FinanceExpenseDto }>(res)).expense).toMatchObject({ id: e.id, amount: 150, note: 'new plan' });
      const rows = (await auditOf('finance.expense.update')).filter((r) => r.targetId === e.id);
      expect(rows).toHaveLength(1);
      expect(rows[0]!.before).toMatchObject({ amount: 100 });
      expect(rows[0]!.after).toMatchObject({ amount: 150 });
    });

    it('deleting a recurring expense only ENDS it today (past months keep it); deleting it again changes nothing', async () => {
      const e = await create(expenseBody({ title: 'Old tool', startsOn: '2026-06-01' }));
      const res = await api(ctx, owner(), `/v1/admin/finance/expenses/${e.id}`, { method: 'DELETE' });
      expect(res.status).toBe(200);
      const body = await json<{ removed: boolean; expense: FinanceExpenseDto }>(res);
      expect(body.removed).toBe(false);
      expect(body.expense.endsOn).toBe('2026-10-15');
      expect(await auditOf('finance.expense.end')).toHaveLength(1);

      const again = await json<{ removed: boolean; expense: FinanceExpenseDto }>(await api(ctx, owner(), `/v1/admin/finance/expenses/${e.id}`, { method: 'DELETE' }));
      expect(again.removed).toBe(false);
      expect(again.expense.endsOn).toBe('2026-10-15');
      expect(await auditOf('finance.expense.end')).toHaveLength(1);
    });

    it('deleting a one-time expense, or a recurring one that has not started, removes the row', async () => {
      const once = await create(expenseBody({ title: 'Typo', kind: 'once', startsOn: '2026-10-01' }));
      const future = await create(expenseBody({ title: 'Later', startsOn: '2027-01-01' }));
      for (const e of [once, future]) {
        const body = await json<{ removed: boolean; expense: unknown }>(await api(ctx, owner(), `/v1/admin/finance/expenses/${e.id}`, { method: 'DELETE' }));
        expect(body).toEqual({ removed: true, expense: null });
      }
      const ids = (await json<FinanceExpensesResponse>(await api(ctx, owner(), '/v1/admin/finance/expenses'))).expenses.map((x) => x.id);
      expect(ids).not.toContain(once.id);
      expect(ids).not.toContain(future.id);
      expect((await auditOf('finance.expense.delete')).map((r) => r.targetId).sort()).toEqual([once.id, future.id].sort());
    });

    it('an unknown id is 404', async () => {
      expect((await api(ctx, owner(), '/v1/admin/finance/expenses/nope', { method: 'DELETE' })).status).toBe(404);
      expect((await api(ctx, owner(), '/v1/admin/finance/expenses/nope', { method: 'PUT', body: expenseBody() })).status).toBe(404);
    });

    it('refuses bad input with the field and a code, and writes nothing', async () => {
      const before = (await json<FinanceExpensesResponse>(await api(ctx, owner(), '/v1/admin/finance/expenses'))).expenses.length;
      const cases: [Record<string, unknown>, string, string][] = [
        [{ title: 'x'.repeat(81) }, 'title', 'title_too_long'],
        [{ title: '   ' }, 'title', 'title_required'],
        [{ note: 'n'.repeat(201) }, 'note', 'note_too_long'],
        [{ amount: 0 }, 'amount', 'amount_invalid'],
        [{ amount: -5 }, 'amount', 'amount_invalid'],
        [{ amount: 10.5 }, 'amount', 'amount_invalid'],
        [{ kind: 'weekly' }, 'kind', 'kind_invalid'],
        [{ currency: 'EUR' }, 'currency', 'currency_invalid'],
        [{ startsOn: '2026-02-30' }, 'startsOn', 'date_invalid'],
        [{ startsOn: '2026-10-05', endsOn: '2026-10-04' }, 'endsOn', 'ends_before_start'],
      ];
      for (const [over, path, code] of cases) {
        const res = await api(ctx, owner(), '/v1/admin/finance/expenses', { body: expenseBody(over) });
        expect(res.status, JSON.stringify(over)).toBe(422);
        expect((await json(res)).error.fields).toContainEqual({ path, code });
      }
      const unknownGroup = await api(ctx, owner(), '/v1/admin/finance/expenses', { body: expenseBody({ category: 'nope' }) });
      expect(unknownGroup.status).toBe(422);
      expect((await json(unknownGroup)).error.fields).toContainEqual({ path: 'category', code: 'category_invalid' });
      expect((await json<FinanceExpensesResponse>(await api(ctx, owner(), '/v1/admin/finance/expenses'))).expenses).toHaveLength(before);
    });

    it('accepts a title of exactly 80 characters and a note of exactly 200', async () => {
      await create(expenseBody({ title: 'y'.repeat(80), note: 'z'.repeat(200), kind: 'once' }));
    });
  });

  describe('the exchange rate of a month', () => {
    it('is saved per month with a record, and a month without one shows the latest earlier rate', async () => {
      const bad = await api(ctx, owner(), '/v1/admin/finance/rates/2026-08', { method: 'PUT', body: { egpPerUsd: 50 } });
      expect(bad.status).toBe(422);
      expect((await json(bad)).error.fields).toContainEqual({ path: 'egpPerUsd', code: 'rate_invalid' });
      expect((await api(ctx, owner(), '/v1/admin/finance/rates/2026-13', { method: 'PUT', body: { egpPerUsd: 5000 } })).status).toBe(404);
      expect((await api(ctx, owner(), '/v1/admin/finance/rates/October')).status).toBe(404);

      expect(await json<FinanceRateResponse>(await api(ctx, owner(), '/v1/admin/finance/rates/2026-08'))).toEqual({ month: '2026-08', rate: null, effective: null });
      const put = await api(ctx, owner(), '/v1/admin/finance/rates/2026-08', { method: 'PUT', body: { egpPerUsd: 5000 } });
      expect(put.status).toBe(200);
      expect(await json<FinanceRateResponse>(put)).toEqual({ month: '2026-08', rate: { month: '2026-08', egpPerUsd: 5000 }, effective: { month: '2026-08', egpPerUsd: 5000 } });
      expect(await json<FinanceRateResponse>(await api(ctx, owner(), '/v1/admin/finance/rates/2026-10'))).toEqual({ month: '2026-10', rate: null, effective: { month: '2026-08', egpPerUsd: 5000 } });
      expect(await json<FinanceRateResponse>(await api(ctx, owner(), '/v1/admin/finance/rates/2026-05'))).toEqual({ month: '2026-05', rate: null, effective: null });

      // changing it records the old value
      ctx.advance(1000);
      await api(ctx, owner(), '/v1/admin/finance/rates/2026-08', { method: 'PUT', body: { egpPerUsd: 5100 } });
      ctx.advance(1000);
      await api(ctx, owner(), '/v1/admin/finance/rates/2026-08', { method: 'PUT', body: { egpPerUsd: 5000 } });
      const rows = await auditOf('finance.rate.set');
      expect(rows).toHaveLength(3);
      expect(rows.map((r) => [r.before, r.after])).toEqual([
        [null, { month: '2026-08', egpPerUsd: 5000 }],
        [{ month: '2026-08', egpPerUsd: 5000 }, { month: '2026-08', egpPerUsd: 5100 }],
        [{ month: '2026-08', egpPerUsd: 5100 }, { month: '2026-08', egpPerUsd: 5000 }],
      ]);
    });
  });

  describe('expense groups', () => {
    it('start with the four ready-made groups', async () => {
      const { categories } = await json<FinanceCategoriesResponse>(await api(ctx, owner(), '/v1/admin/finance/categories'));
      expect(categories.map((c) => [c.id, c.nameEn, c.builtin])).toEqual([
        ['server', 'Server and tools', true],
        ['marketing', 'Marketing', true],
        ['people', 'People', true],
        ['fees', 'Payment and bank fees', true],
      ]);
    });

    it('lets the owner add his own (Arabic name optional), refuses a repeated name and stops at 20 of his own', async () => {
      const res = await api(ctx, owner(), '/v1/admin/finance/categories', { body: { nameEn: ' Legal ', nameAr: 'قانوني' } });
      expect(res.status).toBe(201);
      const { category } = await json<{ category: { id: string; nameEn: string; nameAr: string; sort: number; builtin: boolean } }>(res);
      expect(category).toMatchObject({ nameEn: 'Legal', nameAr: 'قانوني', sort: 50, builtin: false });
      expect(await auditOf('finance.category.create')).toHaveLength(1);

      // usable straight away
      await create(expenseBody({ title: 'Lawyer', category: category.id, kind: 'once' }));

      expect((await api(ctx, owner(), '/v1/admin/finance/categories', { body: { nameEn: 'legal' } })).status).toBe(409);
      expect((await api(ctx, owner(), '/v1/admin/finance/categories', { body: { nameEn: 'marketing' } })).status).toBe(409);
      expect((await api(ctx, owner(), '/v1/admin/finance/categories', { body: { nameEn: 'x'.repeat(41) } })).status).toBe(422);

      const second = await json<{ category: { nameAr: string } }>(await api(ctx, owner(), '/v1/admin/finance/categories', { body: { nameEn: 'Gifts' } }));
      expect(second.category.nameAr).toBe('Gifts');
      for (let i = 0; i < 18; i++) expect((await api(ctx, owner(), '/v1/admin/finance/categories', { body: { nameEn: `Group ${i}` } })).status).toBe(201);
      const over = await api(ctx, owner(), '/v1/admin/finance/categories', { body: { nameEn: 'One too many' } });
      expect(over.status).toBe(409);
      expect((await json(over)).error.code).toBe('category_limit');
      const { categories } = await json<FinanceCategoriesResponse>(await api(ctx, owner(), '/v1/admin/finance/categories'));
      expect(categories).toHaveLength(24);
    });
  });

  describe('meter hook', () => {
    it('the usage meter fills the month server line; it cannot be edited; a real invoice replaces it', async () => {
      expect(await serverCostLine(ctx.db, '2026-11')).toBeNull();
      expect(await upsertMeterExpense(ctx.db, '2026-11', 3.5, NOW)).toBe(true);
      const line = await serverCostLine(ctx.db, '2026-11');
      expect(line).toMatchObject({ id: 'meter-2026-11', category: 'server', kind: 'once', amount: 350, currency: 'USD', startsOn: '2026-11-01', source: 'meter' });
      // the same amount again writes nothing; a new amount updates the same row
      expect(await upsertMeterExpense(ctx.db, '2026-11', 3.5, NOW)).toBe(false);
      expect(await upsertMeterExpense(ctx.db, '2026-11', 4.25, NOW)).toBe(true);
      expect((await serverCostLine(ctx.db, '2026-11'))!.amount).toBe(425);
      expect(await upsertMeterExpense(ctx.db, '2026-11', 0, NOW)).toBe(false);
      const audits = (await auditOf('finance.meter.upsert')).filter((r) => r.targetId === 'meter-2026-11');
      expect(audits).toHaveLength(2);
      expect(audits.every((r) => r.actorId === null)).toBe(true);

      expect((await api(ctx, owner(), '/v1/admin/finance/expenses/meter-2026-11', { method: 'PUT', body: expenseBody() })).status).toBe(409);
      const del = await api(ctx, owner(), '/v1/admin/finance/expenses/meter-2026-11', { method: 'DELETE' });
      expect(del.status).toBe(409);
      expect((await json(del)).error.code).toBe('meter_expense_locked');
    });
  });
});

/** The summary on a small fixture whose every number can be counted by hand (see test/financeFixture.ts). */
describe('GET /v1/admin/finance/summary', () => {
  let ctx: TestContext;
  let f: FinanceFixture;
  const read = async (q: string) => {
    const res = await api(ctx, f.owner.token, `/v1/admin/finance/summary?${q}`);
    expect(res.status).toBe(200);
    return json<FinanceSummaryResponse>(res);
  };
  const post = async (path: string, body: unknown, method = 'POST') => {
    const res = await api(ctx, f.owner.token, `/v1/admin/finance/${path}`, { method, body });
    expect(res.status, path).toBeLessThan(300);
  };

  beforeAll(async () => {
    ctx = await createTestContext({ simpleCatalogue: true });
    f = await seedFinanceFixture(ctx);
    ctx.setNow(NOW);
    await post('rates/2026-08', { egpPerUsd: 5000 }, 'PUT');
    await post('expenses', { title: 'Ads', category: 'marketing', kind: 'monthly', amount: 3000, currency: 'EGP', startsOn: '2026-08-15', endsOn: '2026-09-20' });
    await post('expenses', { title: 'Bonus', category: 'people', kind: 'once', amount: 2000, currency: 'EGP', startsOn: '2026-09-03' });
    await post('expenses', { title: 'Domain', category: 'server', kind: 'yearly', amount: 120, currency: 'USD', startsOn: '2025-09-10' });
    await post('expenses', { title: 'Tools', category: 'server', kind: 'monthly', amount: 100, currency: 'USD', startsOn: '2026-08-01' });
  });
  afterAll(() => ctx.close());

  it('income: only approved payments, in the month they were approved, by kind (top-up counts the money, not the bonus)', async () => {
    const s = await read('months=3&currency=EGP');
    expect(s.months.map((m) => m.month)).toEqual(['2026-08', '2026-09', '2026-10']);
    expect(s.months.map((m) => m.income)).toEqual([
      { plan: 10_000, pack: 0, topup: 0 },
      { plan: 10_000, pack: 3000, topup: 5000 },
      { plan: 20_000, pack: 0, topup: 0 },
    ]);
    expect(s.months.map((m) => m.incomeTotal)).toEqual([10_000, 18_000, 20_000]);
  });

  it('dentists: paying, new paying (first approved payment ever), active (used the app or signed in, staff excluded)', async () => {
    const s = await read('months=3&currency=EGP');
    expect(s.months.map((m) => m.payingDentists)).toEqual([1, 2, 1]);
    expect(s.months.map((m) => m.newPayingDentists)).toEqual([1, 1, 1]);
    expect(s.months.map((m) => m.activeDentists)).toEqual([1, 2, 1]);
  });

  it('a payment on the last evening of a month belongs to that month, one just after midnight to the next', async () => {
    const s = await read('months=3&currency=EGP');
    expect(s.months[1]!.income.pack).toBe(3000); // 30 Sep 23:30 UTC
    expect(s.months[2]!.income.plan).toBe(20_000); // 1 Oct 00:30 UTC
  });

  it('expenses in pounds: monthly with an end, one-time, yearly in its month only, dollars converted at the month rate, grouped in the groups order', async () => {
    const s = await read('months=3&currency=EGP');
    expect(s.months.map((m) => m.expenses)).toEqual([
      [
        { categoryId: 'server', amount: 5000 }, // tools $1.00 x 50
        { categoryId: 'marketing', amount: 3000 },
      ],
      [
        { categoryId: 'server', amount: 11_000 }, // tools 5 000 + yearly domain $1.20 x 50 = 6 000
        { categoryId: 'marketing', amount: 3000 }, // the ads end on 20 Sep: September still counts in full
        { categoryId: 'people', amount: 2000 },
      ],
      [{ categoryId: 'server', amount: 5000 }], // ads ended, domain only in September
    ]);
    expect(s.months.map((m) => m.expensesTotal)).toEqual([8000, 16_000, 5000]);
    expect(s.months.every((m) => m.skippedExpenses === 0 && m.available)).toBe(true);
  });

  it('profit, what you keep from every 100, average income per payer and break-even', async () => {
    const s = await read('months=3&currency=EGP');
    expect(s.months.map((m) => m.profit)).toEqual([2000, 2000, 15_000]);
    expect(s.months.map((m) => m.keepPer100)).toEqual([20, 11.1, 75]);
    expect(s.months.map((m) => m.avgIncomePerPayer)).toEqual([10_000, 9000, 20_000]);
    // expenses / average income per payer, rounded up: 8 000 / 10 000, 16 000 / 9 000 = 1.78, 5 000 / 20 000
    expect(s.months.map((m) => m.breakEvenDentists)).toEqual([1, 2, 1]);
    expect(s.totals).toEqual({ income: 48_000, expenses: 29_000, profit: 19_000, keepPer100: 39.6 });
  });

  it('the dollar view: income converted at the month rate (Sep and Oct use August), dollar expenses stay as they are', async () => {
    const s = await read('months=3&currency=USD');
    expect(s.currency).toBe('USD');
    expect(s.months.map((m) => m.rate)).toEqual([
      { month: '2026-08', egpPerUsd: 5000 },
      { month: '2026-08', egpPerUsd: 5000 },
      { month: '2026-08', egpPerUsd: 5000 },
    ]);
    expect(s.months.map((m) => m.income)).toEqual([
      { plan: 200, pack: 0, topup: 0 },
      { plan: 200, pack: 60, topup: 100 },
      { plan: 400, pack: 0, topup: 0 },
    ]);
    expect(s.months.map((m) => m.expensesTotal)).toEqual([160, 320, 100]); // Sep: ads 60 + bonus 40 + domain 120 + tools 100
    expect(s.months.map((m) => m.profit)).toEqual([40, 40, 300]);
    expect(s.months.map((m) => m.keepPer100)).toEqual([20, 11.1, 75]);
    expect(s.totals).toEqual({ income: 960, expenses: 580, profit: 380, keepPer100: 39.6 });
  });

  it('a month with its own newer rate uses it, and the later months follow that one', async () => {
    await post('rates/2026-09', { egpPerUsd: 5500 }, 'PUT');
    const s = await read('months=3&currency=USD');
    expect(s.months.map((m) => m.rate)).toEqual([
      { month: '2026-08', egpPerUsd: 5000 },
      { month: '2026-09', egpPerUsd: 5500 },
      { month: '2026-09', egpPerUsd: 5500 },
    ]);
    // September: 10 000 / 55 = 181.8 -> 182, 3 000 / 55 = 54.5 -> 55, 5 000 / 55 = 90.9 -> 91
    expect(s.months[1]!.income).toEqual({ plan: 182, pack: 55, topup: 91 });
    expect(s.months[1]!.incomeTotal).toBe(328);
    expect(s.latestRate).toEqual({ month: '2026-09', egpPerUsd: 5500 });
    // pounds view: the dollar expenses are worth more pounds now
    const egp = await read('months=3&currency=EGP');
    expect(egp.months[1]!.expenses.find((e) => e.categoryId === 'server')!.amount).toBe(5500 + 6600); // tools $1 + domain $1.20 at 55
    expect(egp.months[2]!.expenses).toEqual([{ categoryId: 'server', amount: 5500 }]);
    // August keeps its own rate: old months do not change
    expect(egp.months[0]!.expenses.find((e) => e.categoryId === 'server')!.amount).toBe(5000);
  });

  it('without any rate: the dollar view is unavailable (zeros, flagged) and the pound view leaves dollar expenses out and says how many', async () => {
    const bare = await createTestContext({ simpleCatalogue: true });
    const fx = await seedFinanceFixture(bare);
    bare.setNow(NOW);
    const send = (path: string, body: unknown) => api(bare, fx.owner.token, `/v1/admin/finance/${path}`, { body });
    await send('expenses', { title: 'Tools', category: 'server', kind: 'monthly', amount: 100, currency: 'USD', startsOn: '2026-08-01' });
    await send('expenses', { title: 'Ads', category: 'marketing', kind: 'monthly', amount: 3000, currency: 'EGP', startsOn: '2026-08-01' });

    const usd = await json<FinanceSummaryResponse>(await api(bare, fx.owner.token, '/v1/admin/finance/summary?months=3&currency=USD'));
    expect(usd.latestRate).toBeNull();
    expect(usd.months.every((m) => !m.available && m.rate === null && m.incomeTotal === 0 && m.expensesTotal === 0)).toBe(true);
    expect(usd.months.map((m) => m.payingDentists)).toEqual([1, 2, 1]); // counts do not need a rate
    expect(usd.totals).toEqual({ income: 0, expenses: 0, profit: 0, keepPer100: null });

    const egp = await json<FinanceSummaryResponse>(await api(bare, fx.owner.token, '/v1/admin/finance/summary?months=3&currency=EGP'));
    expect(egp.months.every((m) => m.available && m.skippedExpenses === 1)).toBe(true);
    expect(egp.months.map((m) => m.expensesTotal)).toEqual([3000, 3000, 3000]);
    await bare.close();
  });

  it('the meter fills the server line until a real server expense is typed for that month', async () => {
    const m = await createTestContext({ simpleCatalogue: true });
    const fx = await seedFinanceFixture(m);
    m.setNow(NOW);
    await api(m, fx.owner.token, '/v1/admin/finance/rates/2026-08', { method: 'PUT', body: { egpPerUsd: 5000 } });
    await upsertMeterExpense(m.db, '2026-09', 2, NOW); // $2.00 = 100 EGP
    await upsertMeterExpense(m.db, '2026-10', 3, NOW); // $3.00 = 150 EGP
    const read2 = async () => (await json<FinanceSummaryResponse>(await api(m, fx.owner.token, '/v1/admin/finance/summary?months=3&currency=EGP'))).months;
    let months = await read2();
    expect(months.map((x) => x.expenses)).toEqual([[], [{ categoryId: 'server', amount: 10_000 }], [{ categoryId: 'server', amount: 15_000 }]]);

    // the real September invoice: 300 EGP replaces the guess for September only
    await api(m, fx.owner.token, '/v1/admin/finance/expenses', { body: { title: 'Cloudflare invoice', category: 'server', kind: 'once', amount: 30_000, currency: 'EGP', startsOn: '2026-09-28' } });
    months = await read2();
    expect(months.map((x) => x.expenses)).toEqual([[], [{ categoryId: 'server', amount: 30_000 }], [{ categoryId: 'server', amount: 15_000 }]]);
    await m.close();
  });

  it('refuses a window that is not 1 to 24 months and an unknown currency', async () => {
    for (const q of ['months=0', 'months=25', 'months=abc', 'currency=EUR']) {
      expect((await api(ctx, f.owner.token, `/v1/admin/finance/summary?${q}`)).status, q).toBe(422);
    }
    const defaults = await read('');
    expect(defaults.months).toHaveLength(6);
    expect(defaults.currency).toBe('EGP');
    expect((await read('months=24&currency=EGP')).months).toHaveLength(24);
  });

  it('a month with no income shows no percentage and no break-even', async () => {
    const s = await read('months=6&currency=EGP');
    expect(s.months.map((m) => m.month)).toEqual(['2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10']);
    expect(s.months[1]).toMatchObject({ incomeTotal: 0, payingDentists: 0, keepPer100: null, avgIncomePerPayer: null, breakEvenDentists: null });
    // July holds the only payment of d4 (1 111): his first, so one new payer
    expect(s.months[2]).toMatchObject({ incomeTotal: 1111, payingDentists: 1, newPayingDentists: 1 });
  });
});

describe('GET /v1/admin/finance/export', () => {
  let ctx: TestContext;
  let f: FinanceFixture;

  beforeAll(async () => {
    ctx = await createTestContext({ simpleCatalogue: true });
    f = await seedFinanceFixture(ctx);
    ctx.setNow(NOW);
    await api(ctx, f.owner.token, '/v1/admin/finance/rates/2026-08', { method: 'PUT', body: { egpPerUsd: 5000 } });
    await api(ctx, f.owner.token, '/v1/admin/finance/expenses', { body: { title: '=HYPERLINK("x")', category: 'marketing', kind: 'monthly', amount: 3000, currency: 'EGP', startsOn: '2026-08-15', note: 'إعلانات, فيسبوك' } });
    await api(ctx, f.owner.token, '/v1/admin/finance/expenses', { body: { title: 'Tools', category: 'server', kind: 'monthly', amount: 100, currency: 'USD', startsOn: '2026-08-01' } });
  });
  afterAll(() => ctx.close());

  it('is a UTF-8 CSV with a BOM that downloads as casecapture-finance.csv', async () => {
    const res = await api(ctx, f.owner.token, '/v1/admin/finance/export?months=3');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/csv');
    expect(res.headers.get('content-type')).toContain('utf-8');
    expect(res.headers.get('content-disposition')).toBe('attachment; filename="casecapture-finance.csv"');
    const bytes = new Uint8Array(await res.arrayBuffer());
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
  });

  it('has one row per month with the summary columns, then a blank line and the expense list', async () => {
    const text = (await (await api(ctx, f.owner.token, '/v1/admin/finance/export?months=3')).text()).replace(/^﻿/, '');
    const lines = text.split('\r\n');
    expect(lines.pop()).toBe('');
    expect(lines[0]).toBe(
      'Month,Currency,Exchange rate (EGP per 1 USD),Income: plans,Income: extra-case packs,Income: wallet top-ups,Income: total,Expenses: Server and tools,Expenses: Marketing,Expenses: People,Expenses: Payment and bank fees,Expenses: total,Profit,You keep from every 100,Paying dentists,New paying dentists,Active dentists,Break-even paying dentists,Month available',
    );
    expect(lines[1]).toBe('2026-08,EGP,50,100,0,0,100,50,30,0,0,80,20,20,1,1,1,1,yes');
    expect(lines[2]).toBe('2026-09,EGP,50,100,30,50,180,50,30,0,0,80,100,55.6,2,1,2,1,yes');
    expect(lines[3]).toBe('2026-10,EGP,50,200,0,0,200,50,30,0,0,80,120,60,1,1,1,1,yes');
    expect(lines[4]).toBe('');
    expect(lines[5]).toBe('Expenses');
    expect(lines[6]).toBe('Expense,Group,Repeats,Amount,Currency,Starts on,Ends on,Note,Filled by');
    // newest start first; the title that looks like a formula is neutralised; the note with a comma is quoted; money in whole units
    expect(lines[7]).toBe(`"'=HYPERLINK(""x"")",Marketing,monthly,30,EGP,2026-08-15,,"إعلانات, فيسبوك",owner`);
    expect(lines[8]).toBe('Tools,Server and tools,monthly,1,USD,2026-08-01,,,owner');
    expect(lines).toHaveLength(9);
  });

  it('keeps a loss as a plain negative number (not text) and shows an unavailable month in the dollar view', async () => {
    const bare = await createTestContext({ simpleCatalogue: true });
    const fx = await seedFinanceFixture(bare);
    bare.setNow(NOW);
    await api(bare, fx.owner.token, '/v1/admin/finance/expenses', { body: { title: 'Big', category: 'people', kind: 'monthly', amount: 50_000, currency: 'EGP', startsOn: '2026-08-01' } });
    const egp = (await (await api(bare, fx.owner.token, '/v1/admin/finance/export?months=1')).text()).split('\r\n');
    const cells = egp[1]!.split(',');
    expect(cells[0]).toBe('2026-10');
    expect(cells[12]).toBe('-300'); // profit: 200 income - 500 expenses
    const usd = (await (await api(bare, fx.owner.token, '/v1/admin/finance/export?months=1&currency=USD')).text()).split('\r\n');
    expect(usd[1]!.endsWith('no (no exchange rate)')).toBe(true);
    await bare.close();
  });

  it('writes one audit row per download', async () => {
    const rows = await ctx.db.select().from(adminAuditLog).where(eq(adminAuditLog.action, 'export.finance'));
    expect(rows.length).toBeGreaterThanOrEqual(2);
    expect(rows[0]).toMatchObject({ actorId: f.owner.id, data: { months: 3, currency: 'EGP' } });
  });

  it('rejects a window beyond 36 months', async () => {
    expect((await api(ctx, f.owner.token, '/v1/admin/finance/export?months=37')).status).toBe(422);
    expect((await api(ctx, f.owner.token, '/v1/admin/finance/export?months=36')).status).toBe(200);
  });
});
