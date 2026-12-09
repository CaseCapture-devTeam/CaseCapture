import { describe, expect, it } from 'vitest';
import type { D1Meter } from '../db/d1.js';
import { createTestContext, type TestContext } from '../test/helpers.js';
import { api, makeUser } from '../test/adminHelpers.js';
import { makeShare, newVisitor, postVisit } from '../test/shareVisitHelpers.js';

/**
 * What crediting a sharer costs, in Cloudflare D1 calls (a whole `batch` is ONE call; the free plan allows about 50 per request).
 * The credit is ONE more statement inside the batch that already creates the account, and the sharer's count is ONE more select inside the batch the licence
 * card already reads: so the registration, the licence card and the pulse cost exactly what they cost without it.
 */
const meter: D1Meter = { calls: 0 };

async function calls(run: () => Response | Promise<Response>): Promise<{ calls: number; status: number }> {
  meter.calls = 0;
  const res = await run();
  return { calls: meter.calls, status: res.status };
}

let n = 0;
const register = (ctx: TestContext, extra: Record<string, unknown>) => {
  n += 1;
  return ctx.app.request('/v1/auth/register', {
    method: 'POST',
    headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', 'Content-Type': 'application/json', 'cf-connecting-ip': `203.0.113.${(n % 200) + 1}` },
    body: JSON.stringify({ name: `Dr New ${n}`, phone: `0101${String(3000000 + n)}`, email: `new${n}@example.com`, password: 'goodpass1', ...extra }),
  });
};

describe('what crediting a sharer costs, in Cloudflare D1 calls', () => {
  it('registering from a shared case costs the same calls as registering from the page with only a visit id (the credit is a statement inside the account batch)', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true, d1Meter: meter });
    const owner = await makeUser(ctx);
    const shareId = await makeShare(ctx, owner);
    const a = newVisitor();
    const b = newVisitor();
    await postVisit(ctx, shareId, { visitor: a });
    await postVisit(ctx, shareId, { visitor: b });
    const without = await calls(() => register(ctx, { visitor: a, src: 'share' }));
    const withCredit = await calls(() => register(ctx, { visitor: b, src: 'share', shareFrom: shareId }));
    expect(withCredit).toEqual(without);
    expect(without.status).toBe(201);
    expect(without.calls).toBe(24);
    ctx.close();
  });

  it('the licence card and the pulse stay what they were (the count rides in the same batches)', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true, d1Meter: meter });
    const owner = await makeUser(ctx);
    const licence = await calls(() => api(ctx, owner.token, '/v1/licence'));
    expect(licence.status).toBe(200);
    expect(licence.calls).toBe(17);
    expect(await calls(() => api(ctx, owner.token, '/v1/me/pulse'))).toEqual({ calls: 1, status: 200 });
    ctx.close();
  });
});
