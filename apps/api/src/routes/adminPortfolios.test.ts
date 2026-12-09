import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createTestContext, type TestContext } from '../test/helpers.js';
import { api, json, makeUser } from '../test/adminHelpers.js';
import { PAGE, asUser, caseForm, caseMeta, dentistWithExports } from '../test/portfolioHelpers.js';

async function setup(ctx: TestContext) {
  const dentist = await dentistWithExports(ctx, 10);
  await api(ctx, dentist.token, '/v1/portfolio', { method: 'PUT', body: { ...PAGE, handle: 'dr-sara' } });
  await ctx.app.request('/v1/portfolio/cases', { method: 'POST', headers: asUser(dentist), body: caseForm(caseMeta(1)) });
  const report = (reason: string) =>
    ctx.app.request('/v1/public/portfolio/dr-sara/report', { method: 'POST', headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', 'content-type': 'application/json', 'cf-connecting-ip': '198.51.100.20' }, body: JSON.stringify({ reason }) });
  return { dentist, report };
}

describe('the console: portfolios', () => {
  it('lists the pages with their cases, opens and open reports; staff without the view permission and dentists are refused', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const owner = await makeUser(ctx, 'owner');
    const content = await makeUser(ctx, 'content');
    const { dentist, report } = await setup(ctx);
    await report('not_real');
    await report('other');
    await ctx.app.request('/v1/public/portfolio/dr-sara', { headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', 'cf-connecting-ip': '198.51.100.21' } });
    const res = await api(ctx, owner.token, '/v1/admin/portfolios');
    expect(res.status).toBe(200);
    expect((await json(res)).items).toEqual([
      { userId: dentist.id, name: expect.any(String), email: dentist.email, handle: 'dr-sara', cases: 1, openCount: 1, reports: 2, published: true, takenDown: false, updatedAt: expect.any(Number) },
    ]);
    expect((await api(ctx, content.token, '/v1/admin/portfolios')).status).toBe(403);
    expect((await api(ctx, dentist.token, '/v1/admin/portfolios')).status).toBe(403);
    expect((await api(ctx, null, '/v1/admin/portfolios')).status).toBe(401);
  });

  it('take down: the address answers 404 at once, the dentist gets a bell notice and cannot publish again, the action is audited', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const owner = await makeUser(ctx, 'owner');
    const { dentist } = await setup(ctx);
    const down = await api(ctx, owner.token, `/v1/admin/portfolios/${dentist.id}/take-down`, { method: 'POST' });
    expect(down.status).toBe(200);
    expect((await ctx.app.request('/v1/public/portfolio/dr-sara', { headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', 'cf-connecting-ip': '198.51.100.30' } })).status).toBe(404);
    const notices = await ctx.db.all<{ type: string; data: unknown }>(sql`select type, data from notifications where user_id = ${dentist.id}`);
    expect(notices.map((n) => n.type)).toEqual(['portfolio_taken_down']);
    const audits = await ctx.db.all<{ action: string; target_id: string; actor_id: string }>(sql`select action, target_id, actor_id from admin_audit_log where action like 'portfolio.%'`);
    expect(audits).toEqual([{ action: 'portfolio.take_down', target_id: dentist.id, actor_id: owner.id }]);
    const mine = await json(await api(ctx, dentist.token, '/v1/portfolio'));
    expect(mine.page).toMatchObject({ published: false, takenDown: true });
    const again = await api(ctx, dentist.token, '/v1/portfolio', { method: 'PUT', body: { ...PAGE, published: true } });
    expect(again.status).toBe(403);
    expect((await json(again)).error.code).toBe('portfolio_taken_down');
    // Staff allow it again: the dentist may publish.
    expect((await api(ctx, owner.token, `/v1/admin/portfolios/${dentist.id}/allow`, { method: 'POST' })).status).toBe(200);
    expect((await api(ctx, dentist.token, '/v1/portfolio', { method: 'PUT', body: { ...PAGE, published: true } })).status).toBe(200);
    expect((await ctx.app.request('/v1/public/portfolio/dr-sara', { headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', 'cf-connecting-ip': '198.51.100.31' } })).status).toBe(200);
  });

  it('dismisses the reports and writes an audit line; an unknown dentist is a 404', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const owner = await makeUser(ctx, 'owner');
    const { dentist, report } = await setup(ctx);
    await report('misleading');
    expect((await api(ctx, owner.token, `/v1/admin/portfolios/${dentist.id}/dismiss-reports`, { method: 'POST' })).status).toBe(200);
    expect((await json(await api(ctx, owner.token, '/v1/admin/portfolios'))).items[0].reports).toBe(0);
    const audits = await ctx.db.all<{ action: string }>(sql`select action from admin_audit_log where action = 'portfolio.reports_dismissed'`);
    expect(audits).toHaveLength(1);
    expect((await api(ctx, owner.token, `/v1/admin/portfolios/${crypto.randomUUID()}/take-down`, { method: 'POST' })).status).toBe(404);
    expect((await api(ctx, owner.token, '/v1/admin/portfolios/not-an-id/take-down', { method: 'POST' })).status).toBe(404);
  });
});
