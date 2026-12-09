import { randomUUID } from 'node:crypto';
import { asc, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { defaultContentDoc, type ContentDoc } from '@casecapture/shared';
import { createTestContext, extractRefreshCookie } from '../test/helpers.js';
import { api, json, makeUser, submitPlanRequest } from '../test/adminHelpers.js';
import { adminAuditLog, contentVersions, notifications, paymentRequests, quotaLedger, sessions, subscriptions } from './schema.js';
import { rotateSession } from '../services/sessions.js';

/**
 * Race tests. libsql runs one statement at a time but interleaves requests between awaits, which is exactly how D1
 * behaves: these tests fire the requests together with Promise.all and check that the guards keep the data consistent.
 */

const approve = (ctx: Awaited<ReturnType<typeof createTestContext>>, token: string, id: string) => api(ctx, token, `/v1/admin/payment-requests/${id}/approve`, { method: 'POST' });
const reject = (ctx: Awaited<ReturnType<typeof createTestContext>>, token: string, id: string) =>
  api(ctx, token, `/v1/admin/payment-requests/${id}/reject`, { method: 'POST', body: { note: 'Blurry receipt' } });

describe('payments: two staff decide at the same moment', () => {
  it('approve vs approve: one wins, the others get 409, one subscription and one notice', async () => {
    const ctx = await createTestContext();
    const owner = await makeUser(ctx, 'owner');
    const dentist = await makeUser(ctx, 'user');
    const req = await submitPlanRequest(ctx, dentist.token);

    const statuses = (await Promise.all([1, 2, 3].map(() => approve(ctx, owner.token, req.id)))).map((r) => r.status).sort();
    expect(statuses).toEqual([200, 409, 409]);

    expect(await ctx.db.select().from(subscriptions).where(eq(subscriptions.userId, dentist.id))).toHaveLength(1);
    const notices = await ctx.db.select().from(notifications).where(eq(notifications.userId, dentist.id));
    expect(notices.filter((n) => n.type === 'payment_approved')).toHaveLength(1);
    const audits = await ctx.db.select().from(adminAuditLog).where(eq(adminAuditLog.action, 'payment_request.approve'));
    expect(audits).toHaveLength(1);
    await ctx.close();
  });

  it('approve vs reject: exactly one decision is recorded and it matches the stored state', async () => {
    const ctx = await createTestContext();
    const owner = await makeUser(ctx, 'owner');
    const dentist = await makeUser(ctx, 'user');
    const req = await submitPlanRequest(ctx, dentist.token);

    const [a, r] = await Promise.all([approve(ctx, owner.token, req.id), reject(ctx, owner.token, req.id)]);
    expect([a.status, r.status].sort()).toEqual([200, 409]);

    const [row] = await ctx.db.select().from(paymentRequests).where(eq(paymentRequests.id, req.id));
    const subs = await ctx.db.select().from(subscriptions).where(eq(subscriptions.userId, dentist.id));
    if (a.status === 200) {
      expect(row!.status).toBe('approved');
      expect(subs).toHaveLength(1);
    } else {
      expect(row!.status).toBe('rejected');
      expect(subs).toHaveLength(0);
    }
    const decisions = (await ctx.db.select().from(adminAuditLog)).filter((x) => x.action.startsWith('payment_request.'));
    expect(decisions).toHaveLength(1);
    await ctx.close();
  });

  it('renewal and upgrade of the same dentist approved together: both apply, the history stays consistent', async () => {
    const ctx = await createTestContext();
    const owner = await makeUser(ctx, 'owner');
    const dentist = await makeUser(ctx, 'user');
    const first = await submitPlanRequest(ctx, dentist.token, 'basic', 'monthly');
    expect((await approve(ctx, owner.token, first.id)).status).toBe(200);
    ctx.advance(3 * 24 * 3600 * 1000);

    const renewal = await submitPlanRequest(ctx, dentist.token, 'basic', 'monthly');
    const upgrade = await submitPlanRequest(ctx, dentist.token, 'pro', 'monthly');
    const results = await Promise.all([approve(ctx, owner.token, renewal.id), approve(ctx, owner.token, upgrade.id)]);
    expect(results.map((r) => r.status)).toEqual([200, 200]);

    const subs = await ctx.db.select().from(subscriptions).where(eq(subscriptions.userId, dentist.id)).orderBy(asc(subscriptions.startsAt));
    expect(subs).toHaveLength(3);
    const now = ctx.now();
    const inForce = subs.filter((s) => (s.status === 'active' || s.status === 'scheduled') && s.startsAt.getTime() <= now && s.endsAt.getTime() > now);
    expect(inForce).toHaveLength(1);
    // No two live subscriptions overlap.
    const live = subs.filter((s) => s.status === 'active' || s.status === 'scheduled').sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
    for (let i = 1; i < live.length; i++) expect(live[i]!.startsAt.getTime()).toBeGreaterThanOrEqual(live[i - 1]!.endsAt.getTime());
    const rows = await ctx.db.select().from(paymentRequests).where(eq(paymentRequests.userId, dentist.id));
    expect(rows.every((r) => r.status === 'approved')).toBe(true);
    // Every approved request produced exactly one subscription.
    expect(new Set(subs.map((s) => s.sourceRequestId)).size).toBe(3);
    await ctx.close();
  });
});

describe('sessions: refresh token reuse', () => {
  it('the same refresh token used three times at once: nobody is thrown out, every reply works', async () => {
    const ctx = await createTestContext();
    const reg = await ctx.app.request('/v1/auth/register', {
      method: 'POST',
      headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', 'Content-Type': 'application/json', 'X-CC-Auth': '1' },
      body: JSON.stringify({ name: 'Dr Race', phone: '01099998888', email: 'race@example.com', password: 'goodpass1' }),
    });
    const cookie = extractRefreshCookie(reg)!;
    const refresh = (c: string) => ctx.app.request('/v1/auth/refresh', { method: 'POST', headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', 'Content-Type': 'application/json', 'X-CC-Auth': '1', Cookie: `cc_refresh=${c}` } });
    const results = await Promise.all([refresh(cookie), refresh(cookie), refresh(cookie)]);
    expect(results.map((r) => r.status)).toEqual([200, 200, 200]);
    const cookies = results.map((r) => extractRefreshCookie(r)!);
    expect(new Set(cookies).size).toBe(3);
    for (const c of cookies) expect((await refresh(c)).status).toBe(200);
    await ctx.close();
  });

  it('rotateSession called concurrently: all callers get their own working token, and only one swap is recorded', async () => {
    const ctx = await createTestContext();
    const user = await makeUser(ctx, 'user');
    const { createSessionFamily } = await import('../services/sessions.js');
    const issued = await createSessionFamily(ctx.db, user.id, {}, ctx.now());
    const outcomes = await Promise.allSettled([1, 2, 3, 4].map(() => rotateSession(ctx.db, issued.token, {}, ctx.now())));
    expect(outcomes.filter((o) => o.status === 'fulfilled')).toHaveLength(4);
    const tokens = outcomes.map((o) => (o as PromiseFulfilledResult<{ token: string }>).value.token);
    expect(new Set(tokens).size).toBe(4);
    const rows = await ctx.db.select().from(sessions).where(eq(sessions.familyId, issued.familyId));
    expect(rows.filter((r) => r.replacedBy)).toHaveLength(1);
    expect(rows.filter((r) => !r.revokedAt)).toHaveLength(4);
    await ctx.close();
  });
});

describe('sync: two devices count the same cases at the same moment', () => {
  it('never double-counts a case and never miscounts the allowance', async () => {
    const ctx = await createTestContext();
    const dentist = await makeUser(ctx, 'user');
    const shared = randomUUID();
    const own = (n: number) => Array.from({ length: n }, () => randomUUID());
    const at = ctx.now() - 1000;
    const batch = (cases: string[]) => ({
      deviceId: randomUUID(),
      events: cases.map((caseId) => ({ id: randomUUID(), type: 'case_counted', at, data: { caseId, specialty: 'ortho' } })),
    });
    const a = own(2);
    const b = own(2);
    // Two devices: each has 2 own cases plus the SAME shared case. Trial limit is 3, so 5 distinct cases = 2 overage.
    const results = await Promise.all([
      api(ctx, dentist.token, '/v1/sync', { body: batch([shared, ...a]) }),
      api(ctx, dentist.token, '/v1/sync', { body: batch([shared, ...b]) }),
    ]);
    expect(results.map((r) => r.status)).toEqual([200, 200]);

    const rows = await ctx.db.select().from(quotaLedger).where(eq(quotaLedger.userId, dentist.id));
    expect(rows).toHaveLength(5);
    expect(new Set(rows.map((r) => r.caseUuid)).size).toBe(5);
    expect(rows.filter((r) => r.source === 'trial' && !r.overage)).toHaveLength(3);
    expect(rows.filter((r) => r.overage)).toHaveLength(2);
    await ctx.close();
  });

  it('the same event batch sent twice at once is stored once', async () => {
    const ctx = await createTestContext();
    const dentist = await makeUser(ctx, 'user');
    const body = {
      deviceId: randomUUID(),
      events: [{ id: randomUUID(), type: 'case_counted', at: ctx.now() - 1000, data: { caseId: randomUUID(), specialty: 'ortho' } }],
    };
    const results = await Promise.all([1, 2, 3].map(() => api(ctx, dentist.token, '/v1/sync', { body })));
    expect(results.map((r) => r.status)).toEqual([200, 200, 200]);
    expect(await ctx.db.select().from(quotaLedger).where(eq(quotaLedger.userId, dentist.id))).toHaveLength(1);
    await ctx.close();
  });
});

describe('content: publishing at the same moment', () => {
  const edited = (name: string) => {
    const doc = defaultContentDoc() as ContentDoc;
    doc.specialties.items.ortho!.name.en = name;
    return doc;
  };

  it('two publishes of the same draft make one version; the other is told there is no draft', async () => {
    const ctx = await createTestContext();
    const editor = await makeUser(ctx, 'content');
    expect((await api(ctx, editor.token, '/v1/admin/content/draft', { method: 'PUT', body: { doc: edited('Ortho A') } })).status).toBe(200);
    const results = await Promise.all([1, 2, 3].map(() => api(ctx, editor.token, '/v1/admin/content/publish', { body: { note: 'go' } })));
    expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409]);
    expect((await ctx.db.select().from(contentVersions)).map((v) => v.version)).toEqual([1]);
    await ctx.close();
  });

  it('two rollbacks at the same moment get consecutive numbers; the second is "already current"', async () => {
    const ctx = await createTestContext();
    const editor = await makeUser(ctx, 'content');
    for (const name of ['Ortho A', 'Ortho B']) {
      await api(ctx, editor.token, '/v1/admin/content/draft', { method: 'PUT', body: { doc: edited(name) } });
      expect((await api(ctx, editor.token, '/v1/admin/content/publish', { body: { note: name } })).status).toBe(201);
    }
    const results = await Promise.all([1, 2].map(() => api(ctx, editor.token, '/v1/admin/content/rollback', { body: { version: 1 } })));
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect((await json(results.find((r) => r.status === 409)!)).error.code).toBe('already_current');
    const versions = (await ctx.db.select().from(contentVersions).orderBy(asc(contentVersions.version))).map((v) => v.version);
    expect(versions).toEqual([1, 2, 3]);
    await ctx.close();
  });
});
