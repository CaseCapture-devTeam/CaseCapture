import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { DAY_MS, type FinanceProposalDto } from '@casecapture/shared';
import type { D1Meter } from '../db/d1.js';
import { createTestContext } from '../test/helpers.js';
import { api, json, makeUser } from '../test/adminHelpers.js';
import { NOW } from '../test/financeFixture.js';

/**
 * What the smart Finance routes cost in Cloudflare D1 calls (a whole `batch` counts as ONE; the free plan allows about 50 per request). The owner's own check is ONE call in
 * front of each route: `AUTH`. Everything that is read together is read in ONE batch.
 */
const meter: D1Meter = { calls: 0 };
const AUTH = 1;
const REASON = { en: 'Because.', ar: 'لأن.' };

describe('what the Finance decisions cost, in Cloudflare D1 calls', () => {
  it('reads cost one call; a write is its reads, ONE guarded batch with its audit row, and the read-back', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true, d1Meter: meter });
    const owner = await makeUser(ctx, 'owner');
    ctx.setNow(NOW);
    const calls = async (run: () => Response | Promise<Response>, status = 200): Promise<number> => {
      meter.calls = 0;
      const res = await run();
      expect(res.status, JSON.stringify(await res.clone().json().catch(() => null))).toBe(status);
      return meter.calls;
    };
    const t = owner.token;
    const body = (b: unknown) => ({ body: b });

    // the readings (settings, plans with their dentists, wallet, trial, retention, cases per month) are ONE batch
    expect(await calls(() => api(ctx, t, '/v1/admin/finance/facts'))).toBe(AUTH + 1);
    expect(await calls(() => api(ctx, t, '/v1/admin/finance/proposals'))).toBe(AUTH + 1);
    expect(await calls(() => api(ctx, t, '/v1/admin/finance/scenarios'))).toBe(AUTH + 1);
    expect(await calls(() => api(ctx, t, '/v1/admin/finance/goals'))).toBe(AUTH + 1);

    // propose: the saved price (1), is one already open (1), ONE batch (record + audit), the read-back (1)
    meter.calls = 0;
    const res = await api(ctx, t, '/v1/admin/finance/proposals', body({ kind: 'price_per_case', after: { pricePerCase: 1200 }, reason: REASON, effect: null }));
    expect(res.status).toBe(201);
    const id = (await json<{ proposal: FinanceProposalDto }>(res)).proposal.id;
    expect(meter.calls).toBe(AUTH + 4);

    // approve with a notice: the row (1), the saved price (1), ONE batch (guard, notice, schedule, audit), the read-back (1) + the cache is forgotten (no call)
    const notice = { titleEn: 'T', titleAr: 'ع', bodyEn: 'B 22 October', bodyAr: 'ن' };
    expect(await calls(() => api(ctx, t, `/v1/admin/finance/proposals/${id}/approve`, body({ startsAt: null, noticeOn: true, notice })))).toBe(AUTH + 4);
    // change the words while it waits: the row (1), ONE batch, the read-back (1)
    expect(await calls(() => api(ctx, t, `/v1/admin/finance/proposals/${id}/notice`, { method: 'PUT', ...body({ noticeOn: true, notice: { ...notice, bodyEn: 'B2 22 October' } }) }))).toBe(AUTH + 3);
    // opening the list with a scheduled change that is not due yet is still ONE call
    expect(await calls(() => api(ctx, t, '/v1/admin/finance/proposals'))).toBe(AUTH + 1);
    // the owner opening the console costs ONE more call (is anything due?)
    expect(await calls(() => api(ctx, t, '/v1/admin/me'))).toBe(AUTH + 1 + 1 + 1);

    // the day comes: the list starts it = the list (1), the row (1), the saved price (1), the credits group inside the writer (3 reads), ONE batch with the settings write + the mark + both audit lines, the list again (1)
    ctx.setNow(NOW + 8 * DAY_MS);
    const started = await calls(() => api(ctx, t, '/v1/admin/finance/proposals'));
    expect(started).toBe(AUTH + 8);
    // and a second look is back to ONE call
    expect(await calls(() => api(ctx, t, '/v1/admin/finance/proposals'))).toBe(AUTH + 1);

    // undo: the row (1), the saved price (1), the writer reads, ONE batch with the settings write, the proposal mark and both audit lines, the read-back (1)
    const undo = await calls(() => api(ctx, t, `/v1/admin/finance/proposals/${id}/undo`, body({})));
    expect(undo).toBe(AUTH + 7);

    // reject / cancel: the row, ONE guarded batch, the read-back
    const p2 = await json<{ proposal: FinanceProposalDto }>(await api(ctx, t, '/v1/admin/finance/proposals', body({ kind: 'trial_cases', after: { cases: 1 }, reason: REASON, effect: null })));
    expect(await calls(() => api(ctx, t, `/v1/admin/finance/proposals/${p2.proposal.id}/reject`, body({})))).toBe(AUTH + 3);

    // scenarios and goals: a read and ONE batch, plus the read-back
    const sc = await api(ctx, t, '/v1/admin/finance/scenarios', body({ name: 'S', inputs: { pricePerCase: 1200, planPrice: null, newPayingPerMonth: null, extraMonthlyCosts: null } }));
    expect(sc.status).toBe(201);
    expect(await calls(() => api(ctx, t, '/v1/admin/finance/goals/paying_dentists', { method: 'PUT', ...body({ target: 10, byDate: null, currency: null }) }))).toBe(AUTH + 3);
    expect(randomUUID()).toBeTruthy();
  });
});
