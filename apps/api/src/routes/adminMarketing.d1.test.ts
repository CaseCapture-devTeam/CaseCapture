import { describe, expect, it } from 'vitest';
import type { D1Meter } from '../db/d1.js';
import { createTestContext } from '../test/helpers.js';
import { api } from '../test/adminHelpers.js';
import { NOW, seedMarketingFixture } from '../test/marketingFixture.js';

/**
 * What Marketing costs in Cloudflare D1 calls (a whole `batch` counts as ONE; the free plan allows about 50 per request). The owner's own check is ONE call
 * in front of each route: `AUTH`. Every number of the page is read in ONE batch; a tick is a read of the old state and ONE guarded batch with its audit line.
 */
const meter: D1Meter = { calls: 0 };
const AUTH = 1;

describe('what Marketing costs, in Cloudflare D1 calls', () => {
  it('the whole page is ONE batch for any range; a tick is a read and ONE batch (and nothing when nothing changes); settings are a read, ONE batch and the read-back', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true, d1Meter: meter });
    const f = await seedMarketingFixture(ctx);
    ctx.setNow(NOW);
    const calls = async (run: () => Response | Promise<Response>, status = 200): Promise<number> => {
      meter.calls = 0;
      const res = await run();
      expect(res.status, JSON.stringify(await res.clone().json().catch(() => null))).toBe(status);
      return meter.calls;
    };
    const t = f.owner.token;

    for (const months of [1, 3, 6, 12]) expect(await calls(() => api(ctx, t, `/v1/admin/marketing?months=${months}`))).toBe(AUTH + 1);

    expect(await calls(() => api(ctx, t, '/v1/admin/marketing/tasks/journeys_tested', { method: 'PUT', body: { done: true } }))).toBe(AUTH + 2);
    expect(await calls(() => api(ctx, t, '/v1/admin/marketing/tasks/journeys_tested', { method: 'PUT', body: { done: true } }))).toBe(AUTH + 1);
    expect(await calls(() => api(ctx, t, '/v1/admin/marketing/tasks/journeys_tested', { method: 'PUT', body: { done: false } }))).toBe(AUTH + 2);
    expect(await calls(() => api(ctx, t, '/v1/admin/marketing/settings', { method: 'PUT', body: { betaStart: '2026-10-01', weeklyExportTarget: 25 } }))).toBe(AUTH + 3);
    ctx.close();
  });
});
