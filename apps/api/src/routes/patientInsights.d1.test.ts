import { describe, expect, it } from 'vitest';
import type { D1Meter } from '../db/d1.js';
import { createTestContext } from '../test/helpers.js';
import { api, makeUser } from '../test/adminHelpers.js';
import { subscribeTo } from '../test/sharePlanHelpers.js';
import { giveAccountKey, makePage, newPageId, publicCall } from '../test/patientRetentionHelpers.js';

/** What the patient-page insights routes cost in Cloudflare D1 calls (a whole `batch` counts as ONE): the visit, the beacon and the owner's insights are one call each; a malformed request is none. */
const meter: D1Meter = { calls: 0 };
async function counted(run: () => Response | Promise<Response>): Promise<{ calls: number; status: number }> {
  meter.calls = 0;
  const res = await run();
  return { calls: meter.calls, status: res.status };
}
const V = 'visitor0000000001';

describe('what the patient-page insights routes cost, in D1 calls', () => {
  it('a visit is 1 call (also for a repeat or a dead page), a beacon is 1 call (also for an unknown browser), a bad id or body is 0', async () => {
    const ctx = await createTestContext({ egyptCatalogue: true, d1Meter: meter });
    const owner = await makeUser(ctx, 'user');
    await giveAccountKey(ctx, owner);
    const page = await makePage(ctx, owner);
    const base = `/v1/public/patient-page/${page}`;
    expect(await counted(() => publicCall(ctx, 'POST', `${base}/visit`, { visitor: V }))).toEqual({ calls: 1, status: 200 });
    expect(await counted(() => publicCall(ctx, 'POST', `${base}/visit`, { visitor: V }))).toEqual({ calls: 1, status: 200 });
    expect(await counted(() => publicCall(ctx, 'POST', `/v1/public/patient-page/${newPageId()}/visit`, { visitor: V }))).toEqual({ calls: 1, status: 404 });
    expect(await counted(() => publicCall(ctx, 'POST', `${base}/beacon`, { visitor: V, seconds: 5, scroll: 20, tap: 'confirm' }))).toEqual({ calls: 1, status: 204 });
    expect(await counted(() => publicCall(ctx, 'POST', `${base}/beacon`, { visitor: 'visitor0000000002', seconds: 5 }))).toEqual({ calls: 1, status: 204 });
    expect(await counted(() => publicCall(ctx, 'POST', `${base}/visit`, { visitor: 'x' }))).toEqual({ calls: 0, status: 422 });
    expect(await counted(() => publicCall(ctx, 'POST', `${base}/beacon`, { visitor: V, seconds: -1 }))).toEqual({ calls: 0, status: 422 });
    expect(await counted(() => publicCall(ctx, 'POST', '/v1/public/patient-page/nope/visit', { visitor: V }))).toEqual({ calls: 0, status: 404 });
    await ctx.close();
  });

  it("the owner's insights cost the same for Basic and for Pro (one batch on top of the sign-in check), and 0 extra for a bad id", async () => {
    const ctx = await createTestContext({ egyptCatalogue: true, d1Meter: meter });
    const owner = await makeUser(ctx, 'user');
    const page = await makePage(ctx, owner);
    await publicCall(ctx, 'POST', `/v1/public/patient-page/${page}/visit`, { visitor: V });
    const ask = async (token: string | null, id = page) => counted(() => api(ctx, token, `/v1/patient-pages/${id}/insights`));
    const basic = await ask(owner.token);
    expect(basic.status).toBe(200);
    await subscribeTo(ctx, owner.id, 'pro');
    expect((await ask(owner.token)).calls).toBe(basic.calls);
    const stranger = await makeUser(ctx, 'user');
    expect(await ask(stranger.token)).toMatchObject({ status: 404, calls: basic.calls });
    expect((await ask(owner.token, 'nope')).calls).toBe(basic.calls - 1);
    // the review summary across all pages is one statement on top of the sign-in check, for Basic and for Pro alike
    const sum = async (token: string | null) => counted(() => api(ctx, token, '/v1/patient-pages/insights/summary?since=0'));
    const sumPro = await sum(owner.token);
    expect(sumPro.status).toBe(200);
    expect(sumPro.calls).toBe(basic.calls);
    expect((await sum(stranger.token)).calls).toBe(basic.calls);
    await ctx.close();
  });
});
