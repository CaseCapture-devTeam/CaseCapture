import { describe, expect, it } from 'vitest';
import type { D1Meter } from '../db/d1.js';
import { createTestContext } from '../test/helpers.js';
import { api, makeUser } from '../test/adminHelpers.js';
import { runSorterDaily, sorterOverview } from '../services/sorter.js';
import { vec } from '../test/sorterHelpers.js';

/**
 * Cloudflare's free plan allows about 50 D1 calls per request, and a whole `batch` counts as ONE call. What the shared photo sorter costs is pinned here through a fake D1 that counts calls
 * (the login is checked from the token, with no database call).
 */
const meter: D1Meter = { calls: 0 };

async function calls(run: () => Response | Promise<Response>): Promise<{ calls: number; status: number }> {
  meter.calls = 0;
  const res = await run();
  return { calls: meter.calls, status: res.status };
}

const send = (n: number) => ({ v: 1, examples: Array.from({ length: n }, (_, i) => ({ kind: i % 2 ? 'face' : 'intra', specialty: 'ortho', vec: vec(i % 2 ? 'face' : 'intra', i + 1), source: 'corrected' })) });

describe('what the shared photo sorter costs, in Cloudflare D1 calls', () => {
  it('POST /v1/sorter/examples is 1 call for one example and for twenty-five', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true, d1Meter: meter });
    const u = await makeUser(ctx, 'user');
    expect(await calls(() => api(ctx, u.token, '/v1/sorter/examples', { method: 'POST', body: send(1) }))).toEqual({ calls: 1, status: 200 });
    expect(await calls(() => api(ctx, u.token, '/v1/sorter/examples', { method: 'POST', body: send(25) }))).toEqual({ calls: 1, status: 200 });
  });

  it('a refused send costs no call at all', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true, d1Meter: meter });
    const u = await makeUser(ctx, 'user');
    expect(await calls(() => api(ctx, u.token, '/v1/sorter/examples', { method: 'POST', body: { ...send(1), fileName: 'x.jpg' } }))).toEqual({ calls: 0, status: 422 });
    expect(await calls(() => api(ctx, null, '/v1/sorter/examples', { method: 'POST', body: send(1) }))).toEqual({ calls: 0, status: 401 });
  });

  it('GET /v1/sorter/model is 1 call, empty or built', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true, d1Meter: meter });
    expect(await calls(() => api(ctx, null, '/v1/sorter/model'))).toEqual({ calls: 1, status: 200 });
  });

  it('the daily build is 2 calls (the reads, then removal + both saves) and the Console overview is 1 (counted as batches: every statement of these services goes through one)', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    let batches = 0;
    const counted = new Proxy(ctx.db, {
      get(target, prop, receiver) {
        if (prop === 'batch') return (...args: Parameters<typeof target.batch>) => (batches++, target.batch(...args));
        const v = Reflect.get(target, prop, receiver);
        return typeof v === 'function' ? v.bind(target) : v;
      },
    });
    await runSorterDaily(counted, ctx.now());
    expect(batches).toBe(2);
    batches = 0;
    await sorterOverview(counted, ctx.now());
    expect(batches).toBe(1);
  });
});
