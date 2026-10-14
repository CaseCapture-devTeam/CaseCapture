import { describe, expect, it } from 'vitest';
import type { D1Meter } from '../db/d1.js';
import { createTestContext, type TestContext } from '../test/helpers.js';
import { api, type TestUser } from '../test/adminHelpers.js';
import { PAGE, asUser, caseForm, caseMeta, dentistWithExports } from '../test/portfolioHelpers.js';

/** What each portfolio endpoint costs in Cloudflare D1 calls (a whole batch is ONE call; the file store is KV, not D1). */
const meter: D1Meter = { calls: 0 };
async function calls(run: () => Response | Promise<Response>): Promise<{ calls: number; status: number }> {
  meter.calls = 0;
  const res = await run();
  return { calls: meter.calls, status: res.status };
}
const save = (ctx: TestContext, u: TestUser, handle?: string, extra: Record<string, unknown> = {}) => api(ctx, u.token, '/v1/portfolio', { method: 'PUT', body: { ...PAGE, ...(handle ? { handle } : {}), ...extra } });
const add = (ctx: TestContext, u: TestUser, n: number) => ctx.app.request('/v1/portfolio/cases', { method: 'POST', headers: asUser(u), body: caseForm(caseMeta(n)) });
const open = (ctx: TestContext, handle: string, ip: string) => ctx.app.request(`/v1/public/portfolio/${handle}`, { headers: { 'cf-connecting-ip': ip } });

describe('what the portfolio endpoints cost, in Cloudflare D1 calls', () => {
  it('reads: my page 1, the address check 1, the public page 1 (counted or not), a picture 1', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true, d1Meter: meter });
    const u = await dentistWithExports(ctx, 10);
    await save(ctx, u, 'dr-sara');
    const added = (await (await add(ctx, u, 1)).json()) as { case: { id: string; pictures: { key: string }[] } };
    expect(await calls(() => api(ctx, u.token, '/v1/portfolio'))).toEqual({ calls: 1, status: 200 });
    expect(await calls(() => api(ctx, u.token, '/v1/portfolio/handle/dr-free'))).toEqual({ calls: 1, status: 200 });
    expect(await calls(() => open(ctx, 'dr-sara', '198.51.100.1'))).toEqual({ calls: 1, status: 200 });
    expect(await calls(() => open(ctx, 'dr-sara', '198.51.100.1'))).toEqual({ calls: 1, status: 200 });
    expect(await calls(() => open(ctx, 'dr-nobody', '198.51.100.1'))).toEqual({ calls: 1, status: 404 });
    expect(await calls(() => ctx.app.request(`/v1/public/portfolio/dr-sara/pic/${added.case.pictures[0].key}`))).toEqual({ calls: 1, status: 200 });
  });

  it('writes: make the page 3 (read, batch, read back), change it 3, add a case 1, a refused add 2', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true, d1Meter: meter });
    const u = await dentistWithExports(ctx, 10);
    expect(await calls(() => save(ctx, u, 'dr-sara'))).toEqual({ calls: 3, status: 200 });
    expect(await calls(() => save(ctx, u, undefined, { clinic: 'Other' }))).toEqual({ calls: 3, status: 200 });
    expect(await calls(() => add(ctx, u, 1))).toEqual({ calls: 1, status: 201 });
    expect(await calls(() => add(ctx, u, 1))).toEqual({ calls: 2, status: 409 });
  });

  it('changes and removals: rename or move 3 (read, batch, read back), remove a case 1, delete the page 1, a report 1', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true, d1Meter: meter });
    const u = await dentistWithExports(ctx, 10);
    await save(ctx, u, 'dr-sara');
    const a = ((await (await add(ctx, u, 1)).json()) as { case: { id: string } }).case.id;
    await add(ctx, u, 2);
    expect(await calls(() => api(ctx, u.token, `/v1/portfolio/cases/${a}`, { method: 'PATCH', body: { position: 1, title: 'New title' } }))).toEqual({ calls: 3, status: 200 });
    expect(await calls(() => api(ctx, u.token, `/v1/portfolio/cases/${a}`, { method: 'DELETE' }))).toEqual({ calls: 1, status: 200 });
    const report = () => ctx.app.request('/v1/public/portfolio/dr-sara/report', { method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': '198.51.100.3' }, body: JSON.stringify({ reason: 'other' }) });
    expect(await calls(report)).toEqual({ calls: 1, status: 204 });
    expect(await calls(() => api(ctx, u.token, '/v1/portfolio', { method: 'DELETE' }))).toEqual({ calls: 1, status: 200 });
  });
});
