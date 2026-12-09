import { and, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createTestContext } from '../test/helpers.js';
import { api, json, licenceOf, makeUser, submitPlanRequest } from '../test/adminHelpers.js';
import { adminAuditLog, packs, plans } from '../db/schema.js';

const FEATURES = { formats: ['pdf'], watermark: false, branding: true, driveBackup: false, templates: false, maxDevices: 1, prioritySupport: false };
const newPlan = (code: string) => ({ code, nameEn: 'Temp', nameAr: 'مؤقتة', priceMonthly: 100, priceYearly: 1000, casesPerMonth: 5, features: FEATURES });

describe('removing plans and packs (soft delete)', () => {
  it('removing a plan hides it everywhere, keeps subscribers working and history readable, and is audited', async () => {
    const ctx = await createTestContext();
    const owner = await makeUser(ctx, 'owner');
    const content = await makeUser(ctx, 'content');
    const d = await makeUser(ctx, 'user');
    await api(ctx, owner.token, `/v1/admin/users/${d.id}/grant-plan`, { body: { planCode: 'basic', billing: 'monthly', days: 30, reason: 'gift' } });
    const req = await submitPlanRequest(ctx, d.token, 'pro', 'monthly');
    // `basic` has a subscriber but no pending request; `pro` has a pending one.
    const removed = await api(ctx, owner.token, '/v1/admin/plans/basic', { method: 'DELETE' });
    expect(removed.status).toBe(200);

    // gone from the dentist catalog, the admin list and the content-access plan list
    expect((await json(await ctx.app.request('/v1/plans'))).plans.map((p: any) => p.code)).not.toContain('basic');
    expect((await json(await api(ctx, owner.token, '/v1/admin/plans'))).plans.map((p: any) => p.code)).not.toContain('basic');
    expect((await json(await api(ctx, content.token, '/v1/admin/content/plans'))).plans.map((p: any) => p.code)).not.toContain('basic');
    // cannot be bought, granted, edited or archived any more
    expect((await api(ctx, d.token, '/v1/payment-requests/preview', { body: { kind: 'plan', planCode: 'basic', billing: 'monthly' } })).status).toBe(422);
    expect((await api(ctx, owner.token, `/v1/admin/users/${d.id}/grant-plan`, { body: { planCode: 'basic', billing: 'monthly', days: 5, reason: 'x' } })).status).toBe(422);
    expect((await api(ctx, owner.token, '/v1/admin/plans/basic', { method: 'PATCH', body: { priceMonthly: 1 } })).status).toBe(404);
    expect((await api(ctx, owner.token, '/v1/admin/plans/basic/restore', { body: {} })).status).toBe(404);
    expect((await api(ctx, owner.token, '/v1/admin/plans/basic', { method: 'DELETE' })).status).toBe(404);

    // the subscriber keeps the plan and its name; history still shows it
    const licence = await licenceOf(ctx, d.token);
    expect(licence.plan.id).toBe('basic');
    const subs = await json(await api(ctx, owner.token, '/v1/admin/subscriptions'));
    expect(subs.items.find((s: any) => s.user.id === d.id).planCode).toBe('basic');

    // the code can never be reused: a clear field error, not a generic clash
    const again = await api(ctx, owner.token, '/v1/admin/plans', { body: newPlan('basic') });
    expect(again.status).toBe(422);
    expect((await json(again)).error.fields).toEqual([{ path: 'code', code: 'code_removed' }]);

    // the soft-deleted row is still in the table
    const [row] = await ctx.db.select().from(plans).where(eq(plans.code, 'basic'));
    expect(row!.removedAt).toBeInstanceOf(Date);

    // audit row with a name snapshot
    const [audit] = await ctx.db.select().from(adminAuditLog).where(eq(adminAuditLog.action, 'plan.removed'));
    expect(audit!.targetId).toBe('basic');
    expect((audit!.after as any).name.en).toBeTruthy();

    // a pending request for `pro` still shows the plan name after pro is removed later (history)
    await api(ctx, owner.token, `/v1/admin/payment-requests/${req.id}/reject`, { body: { note: 'no' } });
    expect((await api(ctx, owner.token, '/v1/admin/plans/pro', { method: 'DELETE' })).status).toBe(200);
    const history = await json(await api(ctx, owner.token, '/v1/admin/payment-requests?status=all'));
    expect(history.items.find((r: any) => r.id === req.id).planName.en).toBeTruthy();
    await ctx.close();
  }, 30_000);

  it('a pending payment request blocks the removal with 409 has_pending_requests', async () => {
    const ctx = await createTestContext();
    const owner = await makeUser(ctx, 'owner');
    const d = await makeUser(ctx, 'user');
    const req = await submitPlanRequest(ctx, d.token, 'pro', 'monthly');
    const blocked = await api(ctx, owner.token, '/v1/admin/plans/pro', { method: 'DELETE' });
    expect(blocked.status).toBe(409);
    expect((await json(blocked)).error.code).toBe('has_pending_requests');
    expect((await json(await ctx.app.request('/v1/plans'))).plans.map((p: any) => p.code)).toContain('pro');
    expect(await ctx.db.select().from(adminAuditLog).where(eq(adminAuditLog.action, 'plan.removed'))).toHaveLength(0);
    // once decided, it can go
    await api(ctx, owner.token, `/v1/admin/payment-requests/${req.id}/reject`, { body: { note: 'no' } });
    expect((await api(ctx, owner.token, '/v1/admin/plans/pro', { method: 'DELETE' })).status).toBe(200);
    await ctx.close();
  }, 30_000);

  it('packs: removed packs disappear from every list, cannot be bought or recreated, pending requests block, audited', async () => {
    const ctx = await createTestContext();
    const owner = await makeUser(ctx, 'owner');
    const d = await makeUser(ctx, 'user');
    expect((await api(ctx, owner.token, '/v1/admin/packs/ghost', { method: 'DELETE' })).status).toBe(404);

    const form = new FormData();
    for (const [k, v] of Object.entries({ kind: 'pack', packCode: 'plus5', method: 'instapay', senderPhone: '01011112222', transactionRef: 'TX-PACK1', clientRequestId: crypto.randomUUID() })) form.append(k, v);
    form.append('receipt', new File([Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4])], 'r.png'));
    const created = await ctx.app.request('/v1/payment-requests', { method: 'POST', headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', Authorization: `Bearer ${d.token}` }, body: form });
    expect(created.status).toBe(201);
    const reqId = (await json(created)).request.id as string;

    const blocked = await api(ctx, owner.token, '/v1/admin/packs/plus5', { method: 'DELETE' });
    expect(blocked.status).toBe(409);
    expect((await json(blocked)).error.code).toBe('has_pending_requests');
    await api(ctx, owner.token, `/v1/admin/payment-requests/${reqId}/reject`, { body: { note: 'no' } });

    expect((await api(ctx, owner.token, '/v1/admin/packs/plus5', { method: 'DELETE' })).status).toBe(200);
    expect((await json(await ctx.app.request('/v1/plans'))).packs.map((p: any) => p.code)).not.toContain('plus5');
    expect((await json(await api(ctx, owner.token, '/v1/admin/packs'))).packs.map((p: any) => p.code)).not.toContain('plus5');
    expect((await api(ctx, d.token, '/v1/payment-requests/preview', { body: { kind: 'pack', packCode: 'plus5' } })).status).toBe(422);
    expect((await api(ctx, owner.token, '/v1/admin/packs/plus5/archive', { body: {} })).status).toBe(404);
    const again = await api(ctx, owner.token, '/v1/admin/packs', { body: { code: 'plus5', nameEn: 'x', nameAr: 'x', cases: 1, price: 1 } });
    expect(again.status).toBe(422);
    expect((await json(again)).error.fields).toEqual([{ path: 'code', code: 'code_removed' }]);
    const [row] = await ctx.db.select().from(packs).where(and(eq(packs.code, 'plus5')));
    expect(row!.removedAt).toBeInstanceOf(Date);
    expect(await ctx.db.select().from(adminAuditLog).where(eq(adminAuditLog.action, 'pack.removed'))).toHaveLength(1);

    // the history view still names the pack
    const history = await json(await api(ctx, owner.token, '/v1/admin/payment-requests?status=all'));
    expect(history.items.find((r: any) => r.id === reqId).packName.en).toBeTruthy();
    await ctx.close();
  }, 30_000);

  it('reordering works with a removed plan in the table', async () => {
    const ctx = await createTestContext();
    const owner = await makeUser(ctx, 'owner');
    await api(ctx, owner.token, '/v1/admin/plans', { body: newPlan('gold') });
    await api(ctx, owner.token, '/v1/admin/plans/basic', { method: 'DELETE' });
    const order = await api(ctx, owner.token, '/v1/admin/plans/order', { method: 'PUT', body: { codes: ['gold', 'pro'] } });
    expect(order.status).toBe(200);
    expect((await json(order)).plans.map((p: any) => p.code)).toEqual(['gold', 'pro']);
    await ctx.close();
  }, 30_000);
});
