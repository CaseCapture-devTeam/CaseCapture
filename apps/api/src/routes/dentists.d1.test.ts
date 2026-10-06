import { describe, expect, it } from 'vitest';
import type { D1Meter } from '../db/d1.js';
import { createTestContext } from '../test/helpers.js';
import { api, makeUser } from '../test/adminHelpers.js';

/**
 * Cloudflare's free plan allows about 50 D1 calls per request. The colleague search runs while a dentist types (every 300 ms pause), so what it
 * costs is pinned here through a fake D1 that counts calls (logins are checked from the token, with no database call).
 */
const meter: D1Meter = { calls: 0 };

async function calls(run: () => Response | Promise<Response>): Promise<{ calls: number; status: number }> {
  meter.calls = 0;
  const res = await run();
  return { calls: meter.calls, status: res.status };
}

describe('what the colleague search costs, in Cloudflare D1 calls', () => {
  it('a search is 1 call, with matches or none; a refused one (bad text, no login) is 0', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true, d1Meter: meter });
    const me = await makeUser(ctx, 'user');
    await makeUser(ctx, 'user', { name: 'Sara Hassan' });
    expect(await calls(() => api(ctx, me.token, '/v1/dentists/search?q=sara'))).toEqual({ calls: 1, status: 200 });
    expect(await calls(() => api(ctx, me.token, '/v1/dentists/search?q=nobody'))).toEqual({ calls: 1, status: 200 });
    expect(await calls(() => api(ctx, me.token, '/v1/dentists/search?q=s'))).toEqual({ calls: 0, status: 422 });
    expect(await calls(() => api(ctx, null, '/v1/dentists/search?q=sara'))).toEqual({ calls: 0, status: 401 });
  });
});
