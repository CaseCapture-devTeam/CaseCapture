import { describe, expect, it } from 'vitest';
import type { FinanceSummaryResponse } from '@casecapture/shared';
import type { D1Meter } from '../db/d1.js';
import { createTestContext } from '../test/helpers.js';
import { api, json } from '../test/adminHelpers.js';
import { NOW, seedFinanceFixture } from '../test/financeFixture.js';

/**
 * Cloudflare's free plan allows about 50 D1 calls per request (a whole `batch` counts as ONE). What every Finance route costs is pinned here through a
 * fake D1 that counts calls. The owner's own check (who is this, is it an owner) is ONE call in front of each route: `AUTH` below.
 */
const meter: D1Meter = { calls: 0 };
const AUTH = 1;

describe('what Finance costs, in Cloudflare D1 calls', () => {
  it('reads cost one call (+ the owner check); writes cost a read of the old row and ONE guarded batch with its audit row', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true, d1Meter: meter });
    const f = await seedFinanceFixture(ctx);
    ctx.setNow(NOW);
    const calls = async (run: () => Response | Promise<Response>, status = 200): Promise<number> => {
      meter.calls = 0;
      const res = await run();
      expect(res.status).toBe(status);
      return meter.calls;
    };
    const owner = f.owner.token;
    const expense = { title: 'Ads', category: 'marketing', kind: 'monthly', amount: 3000, currency: 'EGP', startsOn: '2026-08-15', endsOn: null, note: null };

    // the whole summary (income, payers, new payers, active dentists, expenses, rates, groups) is ONE batch, for 1 month and for 24
    expect(await calls(() => api(ctx, owner, '/v1/admin/finance/summary?months=1'))).toBe(AUTH + 1);
    expect(await calls(() => api(ctx, owner, '/v1/admin/finance/summary?months=24&currency=USD'))).toBe(AUTH + 1);
    expect(await calls(() => api(ctx, owner, '/v1/admin/finance/expenses'))).toBe(AUTH + 1);
    expect(await calls(() => api(ctx, owner, '/v1/admin/finance/categories'))).toBe(AUTH + 1);
    expect(await calls(() => api(ctx, owner, '/v1/admin/finance/rates/2026-10'))).toBe(AUTH + 1);

    // writes: create = ONE batch (group check, insert, audit) + the read-back of the row
    let created!: { expense: { id: string } };
    meter.calls = 0;
    const res = await api(ctx, owner, '/v1/admin/finance/expenses', { body: expense });
    expect(res.status).toBe(201);
    created = await json(res);
    expect(meter.calls).toBe(AUTH + 2);

    // change / end: read the old row, ONE guarded batch, read-back
    expect(await calls(() => api(ctx, owner, `/v1/admin/finance/expenses/${created.expense.id}`, { method: 'PUT', body: { ...expense, amount: 3500 } }))).toBe(AUTH + 3);
    expect(await calls(() => api(ctx, owner, `/v1/admin/finance/expenses/${created.expense.id}`, { method: 'DELETE' }))).toBe(AUTH + 3);
    // a one-time expense is deleted in the batch: read + batch
    const once = await json<{ expense: { id: string } }>(await api(ctx, owner, '/v1/admin/finance/expenses', { body: { ...expense, kind: 'once' } }));
    expect(await calls(() => api(ctx, owner, `/v1/admin/finance/expenses/${once.expense.id}`, { method: 'DELETE' }))).toBe(AUTH + 2);

    // rate: read the old one, ONE batch (upsert + audit), read-back
    expect(await calls(() => api(ctx, owner, '/v1/admin/finance/rates/2026-08', { method: 'PUT', body: { egpPerUsd: 5000 } }))).toBe(AUTH + 3);
    // a group: read all groups, ONE guarded batch, read-back
    expect(await calls(() => api(ctx, owner, '/v1/admin/finance/categories', { body: { nameEn: 'Legal' } }), 201)).toBe(AUTH + 3);
    // the CSV: the summary (1) + the expense list (1) + the audit row (1)
    expect(await calls(() => api(ctx, owner, '/v1/admin/finance/export?months=12'))).toBe(AUTH + 3);

  });

  it('gives the same answer through D1 as through the plain database', async () => {
    const plain = await createTestContext({ simpleCatalogue: true });
    const viaD1 = await createTestContext({ simpleCatalogue: true, d1Meter: meter });
    const a = await seedFinanceFixture(plain);
    const b = await seedFinanceFixture(viaD1);
    plain.setNow(NOW);
    viaD1.setNow(NOW);
    const body = { title: 'Tools', category: 'server', kind: 'monthly', amount: 100, currency: 'USD', startsOn: '2026-08-01' };
    for (const [ctx, token] of [[plain, a.owner.token], [viaD1, b.owner.token]] as const) {
      await api(ctx, token, '/v1/admin/finance/rates/2026-08', { method: 'PUT', body: { egpPerUsd: 5000 } });
      await api(ctx, token, '/v1/admin/finance/expenses', { body });
    }
    const left = await json<FinanceSummaryResponse>(await api(plain, a.owner.token, '/v1/admin/finance/summary?months=3&currency=USD'));
    const right = await json<FinanceSummaryResponse>(await api(viaD1, b.owner.token, '/v1/admin/finance/summary?months=3&currency=USD'));
    expect(right.months.map((m) => [m.incomeTotal, m.expensesTotal, m.profit, m.payingDentists, m.newPayingDentists, m.activeDentists])).toEqual(
      left.months.map((m) => [m.incomeTotal, m.expensesTotal, m.profit, m.payingDentists, m.newPayingDentists, m.activeDentists]),
    );
    expect(right.months[1]!.incomeTotal).toBe(360);
  });
});
