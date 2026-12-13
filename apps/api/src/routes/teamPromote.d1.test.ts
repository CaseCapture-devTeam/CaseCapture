import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { D1Meter } from '../db/d1.js';
import { createTestContext, type TestContext } from '../test/helpers.js';
import { api, makeUser, type TestUser } from '../test/adminHelpers.js';

/**
 * Cloudflare's free plan allows about 50 D1 calls per request, and a whole `batch` counts as ONE call. Promoting an existing account is
 * pinned here through a fake D1 that counts calls (the e-mail is not a D1 call).
 */
const meter: D1Meter = { calls: 0 };

async function calls(run: () => Response | Promise<Response>): Promise<{ calls: number; status: number }> {
  meter.calls = 0;
  const res = await run();
  return { calls: meter.calls, status: res.status };
}

const promote = (ctx: TestContext, u: TestUser, body: unknown) => () => api(ctx, u.token, '/v1/admin/team/promote', { body });

describe('what promoting an existing account costs, in Cloudflare D1 calls', () => {
  it('success: the staff check, the account read, then ONE batch (role, two-step wipe, audit, notice)', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true, d1Meter: meter });
    const owner = await makeUser(ctx, 'owner');
    const dentist = await makeUser(ctx, 'user');
    const result = await calls(promote(ctx, owner, { userId: dentist.id, role: 'support' }));
    expect(result).toEqual({ calls: 3, status: 200 });
  });

  it('refused before any write: a missing or already-staff account, yourself', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true, d1Meter: meter });
    const owner = await makeUser(ctx, 'owner');
    const staff = await makeUser(ctx, 'viewer');
    expect(await calls(promote(ctx, owner, { userId: randomUUID(), role: 'viewer' }))).toEqual({ calls: 2, status: 404 });
    expect(await calls(promote(ctx, owner, { userId: staff.id, role: 'viewer' }))).toEqual({ calls: 2, status: 409 });
    expect(await calls(promote(ctx, owner, { userId: owner.id, role: 'viewer' }))).toEqual({ calls: 1, status: 409 });
  });
});
