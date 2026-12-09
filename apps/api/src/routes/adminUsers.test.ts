import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestContext, extractRefreshCookie, type TestContext } from '../test/helpers.js';
import { PASSWORD, api, countedEvent, exportedEvent, json, licenceOf, makeUser, submitPlanRequest, syncEvents, type TestUser } from '../test/adminHelpers.js';
import { adminAuditLog, adminNotes, bonusCredits, files, paymentRequests, quotaLedger, sessions, subscriptions, users } from '../db/schema.js';
import { DAY_MS, endAfterDays } from '../lib/billingMath.js';
import { addCalendarDays, localDay, startOfLocalDay } from '@casecapture/shared';

const rid = randomUUID();

async function actions(ctx: TestContext) {
  return (await ctx.db.select().from(adminAuditLog)).map((r) => r.action);
}

async function loginOf(ctx: TestContext, email: string) {
  const res = await api(ctx, null, '/v1/auth/login', { body: { identifier: email, password: PASSWORD } });
  return { res, cookie: extractRefreshCookie(res), body: res.status === 200 ? await json(res) : await json(res) };
}

describe('users table and user page', () => {
  let ctx: TestContext;
  let owner: TestUser;
  let d1: TestUser;
  let d2: TestUser;
  let d3: TestUser;
  let request1: { id: string; referenceCode: string };

  beforeAll(async () => {
    ctx = await createTestContext();
    owner = await makeUser(ctx, 'owner');
    d1 = await makeUser(ctx, 'user', { name: 'Alice Ortho', email: 'alice@example.com', governorate: 'cairo', mainSpecialty: 'ortho', city: 'Nasr City', clinicType: 'private' });
    d2 = await makeUser(ctx, 'user', { name: 'Bob Endo', email: 'bob@example.com', governorate: 'giza', mainSpecialty: 'endo' });
    d3 = await makeUser(ctx, 'user', { name: '=HYPERLINK("http://evil")', email: 'carol@example.com', status: 'suspended', suspendedReason: 'spam' });

    // d1 buys Basic (20 cases a month) and counts 2 cases + 1 export.
    request1 = await submitPlanRequest(ctx, d1.token, 'basic', 'monthly');
    expect((await api(ctx, owner.token, `/v1/admin/payment-requests/${request1.id}/approve`, { method: 'POST' })).status).toBe(200);
    await syncEvents(ctx, d1.token, [countedEvent(), countedEvent(), exportedEvent()]);
    // d2 uses up the 3 free cases.
    await syncEvents(ctx, d2.token, [countedEvent('endo'), countedEvent('endo'), countedEvent('endo')]);
  }, 60_000);
  afterAll(() => ctx.close());

  it('lists dentists with plan, usage and activity', async () => {
    const body = await json(await api(ctx, owner.token, '/v1/admin/users?role=user&sort=name'));
    expect(body.total).toBe(3);
    expect(body.nextCursor).toBeNull();
    const byName = Object.fromEntries(body.items.map((u: any) => [u.email, u]));
    expect(byName['alice@example.com']).toMatchObject({
      role: 'user',
      status: 'active',
      planCode: 'basic',
      billing: 'monthly',
      casesUsedThisPeriod: 2,
      casesTotal: 2,
      trialUsed: 0,
      trialLimit: 3,
      governorate: 'cairo',
      mainSpecialty: 'ortho',
    });
    expect(byName['alice@example.com'].subEndsAt).toMatch(/Z$/);
    expect(byName['alice@example.com'].lastActiveAt).toMatch(/Z$/);
    expect(byName['bob@example.com']).toMatchObject({ planCode: 'trial', trialUsed: 3, casesTotal: 3, casesUsedThisPeriod: 0 });
    expect(byName['carol@example.com']).toMatchObject({ status: 'suspended', planCode: 'trial', lastActiveAt: null });
    expect(body.items.map((u: any) => u.email).filter((e: string) => e !== 'carol@example.com')).toEqual(['alice@example.com', 'bob@example.com']);
  });

  it('filters by search, plan, status, specialty, governorate, activity and cases', async () => {
    const emails = async (query: string) => (await json(await api(ctx, owner.token, `/v1/admin/users?role=user&${query}`))).items.map((u: any) => u.email).sort();
    expect(await emails('q=ALICE')).toEqual(['alice@example.com']);
    expect(await emails(`q=${encodeURIComponent('+2010')}`)).toHaveLength(3);
    expect(await emails('plan=basic')).toEqual(['alice@example.com']);
    expect(await emails('plan=trial')).toEqual(['carol@example.com']); // free cases left
    expect(await emails('plan=none')).toEqual(['bob@example.com']); // free cases used up
    expect(await emails('status=suspended')).toEqual(['carol@example.com']);
    expect(await emails('specialty=endo')).toEqual(['bob@example.com']);
    expect(await emails('governorate=cairo')).toEqual(['alice@example.com']);
    expect(await emails('activeWithin=1')).toEqual(['alice@example.com', 'bob@example.com']);
    expect(await emails('casesMin=3')).toEqual(['bob@example.com']);
    expect(await emails('casesMin=2')).toEqual(['alice@example.com', 'bob@example.com']);
    expect(await emails('plan=nosuchplan')).toEqual([]);
    // The owner is staff, so the plain list includes them and `role=staff` isolates them.
    const staff = (await json(await api(ctx, owner.token, '/v1/admin/users?role=staff'))).items;
    expect(staff.map((u: any) => u.role)).toEqual(['owner']);
  });

  it('sorts and pages with an opaque cursor', async () => {
    const page1 = await json(await api(ctx, owner.token, '/v1/admin/users?role=user&sort=casesTotal&dir=desc&limit=2'));
    expect(page1.items.map((u: any) => u.email)).toEqual(['bob@example.com', 'alice@example.com']);
    expect(page1.total).toBe(3);
    expect(typeof page1.nextCursor).toBe('string');
    const page2 = await json(await api(ctx, owner.token, `/v1/admin/users?role=user&sort=casesTotal&dir=desc&limit=2&cursor=${page1.nextCursor}`));
    expect(page2.items).toHaveLength(1);
    expect(page2.nextCursor).toBeNull();
    const byActivity = await json(await api(ctx, owner.token, '/v1/admin/users?role=user&sort=lastActive'));
    expect(byActivity.items.at(-1).email).toBe('carol@example.com'); // never active -> last
  });

  it('validates the query string', async () => {
    for (const q of ['sort=nope', 'limit=0', 'limit=1000', 'governorate=atlantis', 'cursor=garbage', 'activeWithin=-1']) {
      expect([q, (await api(ctx, owner.token, `/v1/admin/users?${q}`)).status]).toEqual([q, 422]);
    }
  });

  it('exports CSV (safe against spreadsheet formulas) and records the export', async () => {
    const res = await api(ctx, owner.token, '/v1/admin/users?role=user&format=csv&sort=name');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/csv');
    expect(res.headers.get('content-disposition')).toContain('users.csv');
    const text = await res.text();
    const lines = text.replace(/^\uFEFF/, '').trim().split('\r\n');
    expect(lines[0]).toBe('id,name,email,phone,role,status,plan,billing,subscriptionEndsAt,casesUsedThisPeriod,casesTotal,trialUsed,trialLimit,lastActiveAt,createdAt,governorate,mainSpecialty');
    expect(lines).toHaveLength(4);
    expect(text).toContain("\"'=HYPERLINK(\"\"http://evil\"\")\""); // leading apostrophe defuses the formula
    expect(text).not.toMatch(/(^|,)=HYPERLINK/m);
    expect(await actions(ctx)).toContain('export.users');
  });

  it('the user page has profile, quota, subscriptions, requests, cases, timeline, sessions and notes', async () => {
    const res = await api(ctx, owner.token, `/v1/admin/users/${d1.id}`);
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.profile).toMatchObject({ id: d1.id, name: 'Alice Ortho', email: 'alice@example.com', governorate: 'cairo', city: 'Nasr City', mainSpecialty: 'ortho', clinicType: 'private', marketingOptIn: true, emailVerified: true, status: 'active', trialLimitOverride: null });
    expect(body.profile).not.toHaveProperty('passwordHash');
    expect(body.quota).toMatchObject({ trial: { limit: 3, used: 0, remaining: 3, override: null }, monthlyLimit: 20, usedThisPeriod: 2, bonusRemaining: 0, bonusGranted: 0 });
    expect(body.quota.periodStart).toMatch(/Z$/);
    expect(body.subscriptions.current).toMatchObject({ planCode: 'basic', billing: 'monthly', status: 'active', source: 'payment', pricePaid: 30000 });
    expect(body.subscriptions.scheduled).toEqual([]);
    expect(body.requests).toHaveLength(1);
    expect(body.requests[0]).toMatchObject({ id: request1.id, status: 'approved', referenceCode: request1.referenceCode, user: { id: d1.id } });
    expect(body.cases).toHaveLength(1);
    expect(body.cases[0]).toMatchObject({ specialty: 'ortho', status: 'draft', exportCount: 1, formats: ['pptx'], photoCount: 10, slideCount: 5 });
    expect(Object.keys(body.cases[0]).sort()).toEqual(['caseTypeIndex', 'caseUuid', 'createdAt', 'deletedAt', 'exportCount', 'firstExportedAt', 'formats', 'lastExportedAt', 'photoCount', 'slideCount', 'specialty', 'status']);
    expect(body.sessions).toEqual([]);
    expect(body.notes).toEqual([]);

    const kinds = body.timeline.items.map((t: any) => `${t.source}:${t.kind}`);
    expect(kinds).toEqual(expect.arrayContaining(['payment:payment_request.submitted', 'payment:payment_request.approved', 'subscription:subscription.started', 'usage:case_counted', 'usage:case_exported', 'audit:audit:user.viewed']));
    const counted = body.timeline.items.find((t: any) => t.kind === 'case_counted');
    expect(counted.count).toBe(2); // usage is summarised per day
    const times = body.timeline.items.map((t: any) => Date.parse(t.at));
    expect([...times].sort((a, b) => b - a)).toEqual(times); // newest first
    // Nothing that could identify a patient anywhere in the payload.
    expect(JSON.stringify(body)).not.toMatch(/patient/i);
  });

  it('opening a user page is audited (once); paging the timeline is not', async () => {
    const before = (await ctx.db.select().from(adminAuditLog).where(eq(adminAuditLog.action, 'user.viewed'))).length;
    const first = await json(await api(ctx, owner.token, `/v1/admin/users/${d1.id}?timelineLimit=2`));
    const afterOne = await ctx.db.select().from(adminAuditLog).where(eq(adminAuditLog.action, 'user.viewed'));
    expect(afterOne).toHaveLength(before + 1);
    const row = afterOne.find((r) => r.targetId === d1.id)!;
    expect(row).toMatchObject({ actorId: owner.id, targetType: 'user' });

    expect(first.timeline.items).toHaveLength(2);
    expect(first.timeline.nextCursor).toBeTruthy();
    const second = await json(await api(ctx, owner.token, `/v1/admin/users/${d1.id}?timelineLimit=2&timelineCursor=${first.timeline.nextCursor}`));
    expect((await ctx.db.select().from(adminAuditLog).where(eq(adminAuditLog.action, 'user.viewed'))).length).toBe(before + 1);
    const all = [...first.timeline.items, ...second.timeline.items].map((t: any) => `${t.at}|${t.kind}`);
    expect(new Set(all).size).toBe(all.length); // no duplicates across pages
    expect(all.length).toBeGreaterThanOrEqual(3);
    expect((await api(ctx, owner.token, `/v1/admin/users/${d1.id}?timelineCursor=garbage`)).status).toBe(422);
  });

  it('unknown or malformed ids are 404', async () => {
    expect((await api(ctx, owner.token, `/v1/admin/users/${rid}`)).status).toBe(404);
    expect((await api(ctx, owner.token, '/v1/admin/users/not-a-uuid')).status).toBe(404);
  });

  it('receipts: staff who may view requests can open them, marketing cannot', async () => {
    const support = await makeUser(ctx, 'support');
    const marketing = await makeUser(ctx, 'marketing');
    expect((await api(ctx, support.token, `/v1/payment-requests/${request1.id}/receipt`)).status).toBe(200);
    expect((await api(ctx, marketing.token, `/v1/payment-requests/${request1.id}/receipt`)).status).toBe(404);
  });

  it('the profile API lets a dentist set governorate, city, specialty, clinic type and marketing opt-in', async () => {
    const res = await api(ctx, d3.token, '/v1/me/profile', { method: 'PATCH', body: { governorate: 'luxor', city: '  Luxor City ', mainSpecialty: 'perio', clinicType: 'hospital', marketingOptIn: false } });
    expect(res.status).toBe(200);
    expect((await json(res)).user).toMatchObject({ governorate: 'luxor', city: 'Luxor City', mainSpecialty: 'perio', clinicType: 'hospital', marketingOptIn: false });
    const cleared = await json(await api(ctx, d3.token, '/v1/me/profile', { method: 'PATCH', body: { city: null } }));
    expect(cleared.user.city).toBeNull();
    expect(cleared.user.governorate).toBe('luxor');
    for (const bad of [{}, { governorate: 'atlantis' }, { city: 'x'.repeat(61) }, { mainSpecialty: 'Not Valid!' }, { clinicType: 'garage' }, { marketingOptIn: 'yes' }, { role: 'owner' }]) {
      expect([JSON.stringify(bad), (await api(ctx, d3.token, '/v1/me/profile', { method: 'PATCH', body: bad })).status]).toEqual([JSON.stringify(bad), 422]);
    }
    expect((await api(ctx, null, '/v1/me/profile', { method: 'PATCH', body: { city: 'x' } })).status).toBe(401);
    expect((await json(await api(ctx, d3.token, '/v1/me'))).user).toMatchObject({ governorate: 'luxor', marketingOptIn: false });
  });
});

describe('actions on a dentist', () => {
  it('notes: add, list, delete, all audited', async () => {
    const ctx = await createTestContext();
    const owner = await makeUser(ctx, 'owner');
    const support = await makeUser(ctx, 'support');
    const d = await makeUser(ctx, 'user');

    const added = await api(ctx, support.token, `/v1/admin/users/${d.id}/notes`, { body: { text: '  Called about the invoice  ' } });
    expect(added.status).toBe(201);
    const note = (await json(added)).note;
    expect(note).toMatchObject({ text: 'Called about the invoice', author: { id: support.id } });
    expect((await api(ctx, support.token, `/v1/admin/users/${d.id}/notes`, { body: { text: '' } })).status).toBe(422);
    expect((await api(ctx, support.token, `/v1/admin/users/${d.id}/notes`, { body: { text: 'x'.repeat(2001) } })).status).toBe(422);
    expect((await api(ctx, support.token, `/v1/admin/users/${rid}/notes`, { body: { text: 'hi' } })).status).toBe(404);

    const detail = await json(await api(ctx, owner.token, `/v1/admin/users/${d.id}`));
    expect(detail.notes).toHaveLength(1);
    expect(detail.notes[0].author).toMatchObject({ id: support.id });
    expect(detail.notes[0].author.name.length).toBeGreaterThan(0);

    expect((await api(ctx, owner.token, `/v1/admin/users/${d.id}/notes/${note.id}`, { method: 'DELETE' })).status).toBe(204);
    expect((await api(ctx, owner.token, `/v1/admin/users/${d.id}/notes/${note.id}`, { method: 'DELETE' })).status).toBe(404);
    expect(await ctx.db.select().from(adminNotes)).toHaveLength(0);
    expect(await actions(ctx)).toEqual(expect.arrayContaining(['user.note_added', 'user.note_deleted']));
    await ctx.close();
  });

  it('suspend blocks login, sync and refresh; reactivate restores them; guards protect staff and yourself', async () => {
    const ctx = await createTestContext();
    const owner = await makeUser(ctx, 'owner');
    const support = await makeUser(ctx, 'support');
    const d = await makeUser(ctx, 'user', { email: 'sus@example.com' });

    const session = await loginOf(ctx, 'sus@example.com');
    expect(session.res.status).toBe(200);
    expect(session.cookie).toBeTruthy();

    expect((await api(ctx, support.token, `/v1/admin/users/${d.id}/suspend`, { body: {} })).status).toBe(422);
    const res = await api(ctx, support.token, `/v1/admin/users/${d.id}/suspend`, { body: { reason: 'Chargeback' } });
    expect(res.status).toBe(200);
    expect(await json(res)).toEqual({ status: 'suspended' });
    expect((await api(ctx, support.token, `/v1/admin/users/${d.id}/suspend`, { body: { reason: 'again' } })).status).toBe(409);

    expect((await loginOf(ctx, 'sus@example.com')).res.status).toBe(403);
    expect((await api(ctx, d.token, '/v1/sync', { body: { deviceId: randomUUID(), events: [] } })).status).toBe(403);
    const refresh = await ctx.app.request('/v1/auth/refresh', { method: 'POST', headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1',  'X-CC-Auth': '1', Cookie: `cc_refresh=${session.cookie}` } });
    expect(refresh.status).toBe(401);
    const [row] = await ctx.db.select().from(users).where(eq(users.id, d.id));
    expect(row).toMatchObject({ status: 'suspended', suspendedReason: 'Chargeback' });

    expect((await api(ctx, support.token, `/v1/admin/users/${d.id}/reactivate`, { body: {} })).status).toBe(200);
    expect((await api(ctx, support.token, `/v1/admin/users/${d.id}/reactivate`, { body: {} })).status).toBe(409);
    expect((await loginOf(ctx, 'sus@example.com')).res.status).toBe(200);

    // Support may not suspend staff, and nobody may suspend themselves or the last owner.
    const staffTarget = await api(ctx, support.token, `/v1/admin/users/${owner.id}/suspend`, { body: { reason: 'coup' } });
    expect(staffTarget.status).toBe(403);
    expect((await json(staffTarget)).error.code).toBe('owner_required');
    expect((await api(ctx, owner.token, `/v1/admin/users/${owner.id}/suspend`, { body: { reason: 'oops' } })).status).toBe(409);
    expect((await api(ctx, owner.token, `/v1/admin/users/${support.id}/suspend`, { body: { reason: 'left the company' } })).status).toBe(200);
    expect((await api(ctx, support.token, '/v1/admin/users')).status).toBe(403);

    expect(await actions(ctx)).toEqual(expect.arrayContaining(['user.suspend', 'user.reactivate']));
    await ctx.close();
  }, 60_000);

  it('logout-all signs out every device', async () => {
    const ctx = await createTestContext();
    const owner = await makeUser(ctx, 'owner');
    const d = await makeUser(ctx, 'user', { email: 'multi@example.com' });
    const a = await loginOf(ctx, 'multi@example.com');
    await loginOf(ctx, 'multi@example.com');
    const detail = await json(await api(ctx, owner.token, `/v1/admin/users/${d.id}`));
    expect(detail.sessions).toHaveLength(2);
    expect(detail.sessions[0]).toMatchObject({ deviceLabel: null, ip: 'unknown' });

    const res = await api(ctx, owner.token, `/v1/admin/users/${d.id}/logout-all`, { body: {} });
    expect(await json(res)).toEqual({ devicesSignedOut: 2 });
    expect((await ctx.app.request('/v1/auth/refresh', { method: 'POST', headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1',  'X-CC-Auth': '1', Cookie: `cc_refresh=${a.cookie}` } })).status).toBe(401);
    expect((await json(await api(ctx, owner.token, `/v1/admin/users/${d.id}`))).sessions).toEqual([]);
    const active = await ctx.db.select().from(sessions).where(eq(sessions.userId, d.id));
    expect(active.every((s) => s.revokedAt)).toBe(true);
    expect(await actions(ctx)).toContain('user.logout_all');
    await ctx.close();
  }, 60_000);

  it('reset-link emails the dentist a working reset link', async () => {
    const ctx = await createTestContext();
    const support = await makeUser(ctx, 'support');
    const d = await makeUser(ctx, 'user', { email: 'reset@example.com' });
    const res = await api(ctx, support.token, `/v1/admin/users/${d.id}/reset-link`, { body: {} });
    expect(res.status).toBe(200);
    expect(await json(res)).toEqual({ ok: true }); // the link is never returned to staff
    const mail = ctx.mailer.lastTo('reset@example.com')!;
    const token = /reset-password\?token=([\w-]+)/.exec(mail.text)![1]!;
    const reset = await api(ctx, null, '/v1/auth/reset', { body: { token, password: 'Brand-new-pass-9' } });
    expect(reset.status).toBe(200);
    expect(await actions(ctx)).toContain('user.reset_link_sent');
    await ctx.close();
  }, 30_000);

  it('trial limit override changes the licence; null goes back to the app setting', async () => {
    const ctx = await createTestContext();
    const support = await makeUser(ctx, 'support');
    const d = await makeUser(ctx, 'user');
    expect((await licenceOf(ctx, d.token)).quota.trialLimit).toBe(3);

    const res = await api(ctx, support.token, `/v1/admin/users/${d.id}/trial-limit`, { body: { limit: 10 } });
    expect(await json(res)).toEqual({ trialLimitOverride: 10 });
    expect((await licenceOf(ctx, d.token)).quota).toMatchObject({ trialLimit: 10, isTrial: true });
    const detail = await json(await api(ctx, support.token, `/v1/admin/users/${d.id}`));
    expect(detail.quota.trial).toMatchObject({ limit: 10, remaining: 10, override: 10 });

    for (const bad of [{ limit: 0 }, { limit: -1 }, { limit: 1.5 }, { limit: 1001 }, {}, { limit: '5' }]) {
      expect([JSON.stringify(bad), (await api(ctx, support.token, `/v1/admin/users/${d.id}/trial-limit`, { body: bad })).status]).toEqual([JSON.stringify(bad), 422]);
    }
    await api(ctx, support.token, `/v1/admin/users/${d.id}/trial-limit`, { body: { limit: null } });
    expect((await licenceOf(ctx, d.token)).quota.trialLimit).toBe(3);

    const rows = (await ctx.db.select().from(adminAuditLog).where(eq(adminAuditLog.action, 'user.trial_limit'))).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
    expect(rows[0]).toMatchObject({ before: { limit: null }, after: { limit: 10 } });
    await ctx.close();
  });

  it('bonus cases show up in the licence and are recorded as coming from the admin', async () => {
    const ctx = await createTestContext();
    const support = await makeUser(ctx, 'support');
    const d = await makeUser(ctx, 'user');
    const res = await api(ctx, support.token, `/v1/admin/users/${d.id}/bonus`, { body: { cases: 7, reason: 'Apology for the outage' } });
    expect(res.status).toBe(200);
    expect((await licenceOf(ctx, d.token)).quota.bonusRemaining).toBe(7);
    const [credit] = await ctx.db.select().from(bonusCredits).where(eq(bonusCredits.userId, d.id));
    expect(credit).toMatchObject({ cases: 7, source: `admin:${support.id}` });
    for (const bad of [{ cases: 0, reason: 'x' }, { cases: 1001, reason: 'x' }, { cases: 5 }, { cases: 5, reason: '' }, { cases: 2.5, reason: 'x' }]) {
      expect([JSON.stringify(bad), (await api(ctx, support.token, `/v1/admin/users/${d.id}/bonus`, { body: bad })).status]).toEqual([JSON.stringify(bad), 422]);
    }
    const [audit] = await ctx.db.select().from(adminAuditLog).where(eq(adminAuditLog.action, 'user.bonus_cases'));
    expect(audit).toMatchObject({ actorId: support.id, targetId: d.id, after: { cases: 7 }, data: { reason: 'Apology for the outage' } });
    await ctx.close();
  });

  it('grant-plan and extend change the licence; support may not grant; queue waits its turn', async () => {
    const ctx = await createTestContext();
    const owner = await makeUser(ctx, 'owner');
    const support = await makeUser(ctx, 'support');
    const payments = await makeUser(ctx, 'payments');
    const d = await makeUser(ctx, 'user');
    const grant = { planCode: 'pro', billing: 'monthly', days: 30, reason: 'Conference prize' };

    const refused = await api(ctx, support.token, `/v1/admin/users/${d.id}/grant-plan`, { body: grant });
    expect(refused.status).toBe(403);
    expect((await licenceOf(ctx, d.token)).plan.id).toBe('trial');

    const res = await api(ctx, payments.token, `/v1/admin/users/${d.id}/grant-plan`, { body: grant });
    expect(res.status).toBe(201);
    const granted = await json(res);
    expect(granted.status).toBe('active');
    expect(Date.parse(granted.endsAt)).toBe(endAfterDays(Date.parse(granted.startsAt), 30));
    let lic = await licenceOf(ctx, d.token);
    expect(lic.plan).toMatchObject({ id: 'pro', billing: 'monthly' });
    expect(lic.quota).toMatchObject({ isTrial: false, monthlyLimit: null });
    expect(lic.subscriptionEnd).toBe(Date.parse(granted.endsAt));
    const [sub] = await ctx.db.select().from(subscriptions).where(eq(subscriptions.userId, d.id));
    expect(sub).toMatchObject({ source: 'admin', pricePaid: 0, extraDays: 0, sourceRequestId: null });

    // Extend by 10 days.
    const ext = await api(ctx, owner.token, `/v1/admin/users/${d.id}/extend`, { body: { days: 10 } });
    expect(ext.status).toBe(200);
    expect(Date.parse((await json(ext)).endsAt)).toBe(endAfterDays(Date.parse(granted.endsAt), 10));
    expect((await licenceOf(ctx, d.token)).subscriptionEnd).toBe(endAfterDays(Date.parse(granted.endsAt), 10));
    expect((await api(ctx, support.token, `/v1/admin/users/${d.id}/extend`, { body: { days: 1 } })).status).toBe(403);

    // Queue a Basic year behind it.
    const queued = await json(await api(ctx, owner.token, `/v1/admin/users/${d.id}/grant-plan`, { body: { planCode: 'basic', billing: 'yearly', days: 365, reason: 'Loyalty', queue: true } }));
    expect(queued.status).toBe('scheduled');
    expect(Date.parse(queued.startsAt)).toBe(endAfterDays(Date.parse(granted.endsAt), 10));
    expect((await licenceOf(ctx, d.token)).plan.id).toBe('pro');
    // Extending the current plan pushes the queued one back by the same amount.
    await api(ctx, owner.token, `/v1/admin/users/${d.id}/extend`, { body: { days: 5 } });
    const detail = await json(await api(ctx, owner.token, `/v1/admin/users/${d.id}`));
    expect(detail.subscriptions.scheduled).toHaveLength(1);
    expect(Date.parse(detail.subscriptions.scheduled[0].startsAt)).toBe(endAfterDays(Date.parse(granted.endsAt), 15));
    expect(detail.subscriptions.scheduled[0]).toMatchObject({ source: 'admin', planCode: 'basic', pricePaid: 0 });

    // Granting without queue replaces the current plan (which ends now) and re-queues the waiting one behind it.
    const replaced = await json(await api(ctx, owner.token, `/v1/admin/users/${d.id}/grant-plan`, { body: { planCode: 'basic', billing: 'monthly', days: 30, reason: 'Downgrade requested' } }));
    lic = await licenceOf(ctx, d.token);
    expect(lic.plan.id).toBe('basic');
    expect(lic.subscriptionEnd).toBe(Date.parse(replaced.endsAt));
    const after = await json(await api(ctx, owner.token, `/v1/admin/users/${d.id}`));
    expect(after.subscriptions.history[0]).toMatchObject({ planCode: 'pro', status: 'cancelled', endedReason: 'replaced_by_admin' });
    expect(Date.parse(after.subscriptions.scheduled[0].startsAt)).toBe(Date.parse(replaced.endsAt));

    // Validation.
    for (const bad of [
      { ...grant, days: 0 },
      { ...grant, days: 3651 },
      { ...grant, billing: 'weekly' },
      { ...grant, reason: '' },
      { planCode: 'pro', billing: 'monthly', days: 5 },
      { ...grant, planCode: 'Bad Code' },
    ]) {
      expect([JSON.stringify(bad), (await api(ctx, owner.token, `/v1/admin/users/${d.id}/grant-plan`, { body: bad })).status]).toEqual([JSON.stringify(bad), 422]);
    }
    const unknown = await api(ctx, owner.token, `/v1/admin/users/${d.id}/grant-plan`, { body: { ...grant, planCode: 'ghost' } });
    expect(unknown.status).toBe(422);
    expect((await json(unknown)).error.fields).toContainEqual({ path: 'planCode', code: 'plan_not_found' });

    const rows = await ctx.db.select().from(adminAuditLog).where(eq(adminAuditLog.action, 'user.grant_plan'));
    expect(rows.length).toBeGreaterThanOrEqual(3);
    expect(rows.some((r) => (r.data as any).reason === 'Conference prize' && (r.after as any).planCode === 'pro')).toBe(true);
    await ctx.close();
  });

  it('extend needs a running subscription; an archived plan cannot be granted', async () => {
    const ctx = await createTestContext();
    const owner = await makeUser(ctx, 'owner');
    const d = await makeUser(ctx, 'user');
    const none = await api(ctx, owner.token, `/v1/admin/users/${d.id}/extend`, { body: { days: 5 } });
    expect(none.status).toBe(409);
    expect((await json(none)).error.code).toBe('no_active_subscription');
    expect((await api(ctx, owner.token, '/v1/admin/plans/basic/archive', { body: {} })).status).toBe(200);
    expect((await api(ctx, owner.token, `/v1/admin/users/${d.id}/grant-plan`, { body: { planCode: 'basic', billing: 'monthly', days: 5, reason: 'x' } })).status).toBe(422);
    await ctx.close();
  });

  it('deleting an account: owner only, must type the email, removes data and files, audit keeps a hash', async () => {
    const ctx = await createTestContext();
    const owner = await makeUser(ctx, 'owner');
    const manager = await makeUser(ctx, 'manager');
    const d = await makeUser(ctx, 'user', { email: 'gone@example.com' });
    const req = await submitPlanRequest(ctx, d.token);
    await api(ctx, owner.token, `/v1/admin/payment-requests/${req.id}/approve`, { method: 'POST' });
    await syncEvents(ctx, d.token, [countedEvent(), exportedEvent()]);
    await api(ctx, owner.token, `/v1/admin/users/${d.id}/notes`, { body: { text: 'note' } });
    expect(ctx.storage.files.size).toBe(1);

    expect((await api(ctx, manager.token, `/v1/admin/users/${d.id}`, { method: 'DELETE', body: { confirmEmail: 'gone@example.com' } })).status).toBe(403);
    const wrong = await api(ctx, owner.token, `/v1/admin/users/${d.id}`, { method: 'DELETE', body: { confirmEmail: 'other@example.com' } });
    expect(wrong.status).toBe(422);
    expect((await json(wrong)).error.fields).toContainEqual({ path: 'confirmEmail', code: 'confirm_mismatch' });
    expect((await api(ctx, owner.token, `/v1/admin/users/${d.id}`, { method: 'DELETE', body: {} })).status).toBe(422);
    expect((await ctx.db.select().from(users).where(eq(users.id, d.id))).length).toBe(1);
    expect((await api(ctx, owner.token, `/v1/admin/users/${owner.id}`, { method: 'DELETE', body: { confirmEmail: owner.email } })).status).toBe(409);

    const ok = await api(ctx, owner.token, `/v1/admin/users/${d.id}`, { method: 'DELETE', body: { confirmEmail: ' Gone@Example.com ' } });
    expect(ok.status).toBe(204);
    expect(await ctx.db.select().from(users).where(eq(users.id, d.id))).toHaveLength(0);
    expect(await ctx.db.select().from(paymentRequests)).toHaveLength(0);
    expect(await ctx.db.select().from(subscriptions)).toHaveLength(0);
    expect(await ctx.db.select().from(quotaLedger)).toHaveLength(0);
    expect(await ctx.db.select().from(files)).toHaveLength(0);
    expect(ctx.storage.files.size).toBe(0);
    expect((await api(ctx, owner.token, `/v1/admin/users/${d.id}`)).status).toBe(404);

    const [row] = await ctx.db.select().from(adminAuditLog).where(eq(adminAuditLog.action, 'user.delete'));
    expect(row).toMatchObject({ actorId: owner.id, targetId: d.id });
    expect((row!.before as any).emailHash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(row)).not.toContain('gone@example.com');
    // Earlier audit rows about the deleted account (e.g. the approval it received) survive.
    expect((await ctx.db.select().from(adminAuditLog).where(eq(adminAuditLog.action, 'payment_request.approve'))).length).toBe(1);
    await ctx.close();
  }, 30_000);
});

describe('payment requests and subscriptions in the console', () => {
  it('filters requests by search text, method, plan and status; approves several at once', async () => {
    const ctx = await createTestContext();
    const owner = await makeUser(ctx, 'owner');
    const payments = await makeUser(ctx, 'payments');
    const support = await makeUser(ctx, 'support');
    const a = await makeUser(ctx, 'user', { name: 'Amira Zaki', email: 'amira@example.com', phone: '+201011110001' });
    const b = await makeUser(ctx, 'user', { name: 'Basma Adel', email: 'basma@example.com', phone: '+201011110002' });
    const r1 = await submitPlanRequest(ctx, a.token, 'basic', 'monthly', 'instapay');
    const r2 = await submitPlanRequest(ctx, b.token, 'pro', 'yearly', 'vodafone_cash');
    const r3 = await submitPlanRequest(ctx, b.token, 'basic', 'yearly', 'instapay');
    const ids = async (q: string) => (await json(await api(ctx, support.token, `/v1/admin/payment-requests?${q}`))).items.map((i: any) => i.id).sort();

    expect(await ids('status=all')).toEqual([r1.id, r2.id, r3.id].sort());
    expect(await ids(`status=all&q=${r1.referenceCode.toLowerCase()}`)).toEqual([r1.id]);
    expect(await ids('status=all&q=amira')).toEqual([r1.id]);
    expect(await ids('status=all&q=ADEL')).toEqual([r2.id, r3.id].sort());
    expect(await ids('status=all&q=basma@')).toEqual([r2.id, r3.id].sort());
    expect(await ids(`status=all&q=${encodeURIComponent('+201011110001')}`)).toEqual([r1.id]);
    expect(await ids('status=all&q=%25')).toEqual([]); // "%" is searched literally, not as a wildcard
    expect(await ids('status=all&method=vodafone_cash')).toEqual([r2.id]);
    expect(await ids('status=all&planCode=basic')).toEqual([r1.id, r3.id].sort());
    expect(await ids('planCode=pro&method=vodafone_cash')).toEqual([r2.id]);
    expect((await api(ctx, support.token, '/v1/admin/payment-requests?method=cash')).status).toBe(422);

    // Support may look but not decide.
    expect((await api(ctx, support.token, `/v1/admin/payment-requests/${r1.id}/approve`, { method: 'POST' })).status).toBe(403);

    // Bulk approve: one id is unknown, one is already approved; the others go through, each on its own.
    await api(ctx, owner.token, `/v1/admin/payment-requests/${r3.id}/approve`, { method: 'POST' });
    const res = await api(ctx, payments.token, '/v1/admin/payment-requests/bulk-approve', { body: { ids: [r1.id, r2.id, r3.id, rid, r1.id] } });
    expect(res.status).toBe(200);
    const { results } = await json(res);
    expect(results).toEqual([
      { id: r1.id, ok: true },
      { id: r2.id, ok: true },
      { id: r3.id, ok: false, error: 'request_not_pending' },
      { id: rid, ok: false, error: 'not_found' },
    ]);
    expect((await licenceOf(ctx, a.token)).plan.id).toBe('basic');
    expect((await licenceOf(ctx, b.token)).plan.id).toBe('pro');
    const approvals = await ctx.db.select().from(adminAuditLog).where(eq(adminAuditLog.action, 'payment_request.approve'));
    expect(approvals).toHaveLength(3);
    expect(approvals.filter((r) => (r.data as any).bulk).map((r) => r.actorId)).toEqual([payments.id, payments.id]);

    for (const bad of [{ ids: [] }, { ids: ['nope'] }, { ids: Array.from({ length: 51 }, () => randomUUID()) }, {}]) {
      expect([JSON.stringify(bad).slice(0, 30), (await api(ctx, payments.token, '/v1/admin/payment-requests/bulk-approve', { body: bad })).status]).toEqual([JSON.stringify(bad).slice(0, 30), 422]);
    }
    await ctx.close();
  }, 30_000);

  it('lists subscriptions with filters, exports CSV, and cancelling one takes the plan away', async () => {
    const ctx = await createTestContext();
    const owner = await makeUser(ctx, 'owner');
    const payments = await makeUser(ctx, 'payments');
    const a = await makeUser(ctx, 'user', { name: 'Amira Zaki', email: 'amira@example.com' });
    const b = await makeUser(ctx, 'user', { name: 'Basma Adel', email: 'basma@example.com' });
    const c = await makeUser(ctx, 'user', { name: 'Chris Old', email: 'chris@example.com' });
    await api(ctx, owner.token, `/v1/admin/users/${a.id}/grant-plan`, { body: { planCode: 'basic', billing: 'monthly', days: 5, reason: 'r' } });
    await api(ctx, owner.token, `/v1/admin/users/${b.id}/grant-plan`, { body: { planCode: 'pro', billing: 'monthly', days: 60, reason: 'r' } });
    const g = await json(await api(ctx, owner.token, `/v1/admin/users/${c.id}/grant-plan`, { body: { planCode: 'basic', billing: 'monthly', days: 30, reason: 'r' } }));
    // Chris's plan ended yesterday (stored status is still 'active'; the list must show what is really true).
    await ctx.db.update(subscriptions).set({ startsAt: new Date(ctx.now() - 31 * DAY_MS), endsAt: new Date(ctx.now() - DAY_MS) }).where(eq(subscriptions.id, g.subscriptionId));

    const list = async (q = '') => (await json(await api(ctx, payments.token, `/v1/admin/subscriptions${q}`))).items;
    const all = await list();
    expect(all).toHaveLength(3);
    const byEmail = Object.fromEntries(all.map((s: any) => [s.user.email, s]));
    expect(byEmail['amira@example.com']).toMatchObject({ planCode: 'basic', status: 'active', daysLeft: 5, pricePaid: 0, source: 'admin', billing: 'monthly', planName: { en: 'Basic' } });
    expect(byEmail['basma@example.com']).toMatchObject({ planCode: 'pro', status: 'active', daysLeft: 60 });
    expect(byEmail['chris@example.com']).toMatchObject({ status: 'expired', daysLeft: null });

    expect((await list('?status=active')).map((s: any) => s.user.email).sort()).toEqual(['amira@example.com', 'basma@example.com']);
    expect((await list('?status=expired')).map((s: any) => s.user.email)).toEqual(['chris@example.com']);
    expect((await list('?plan=pro')).map((s: any) => s.user.email)).toEqual(['basma@example.com']);
    expect((await list('?q=zaki')).map((s: any) => s.user.email)).toEqual(['amira@example.com']);
    expect((await list('?expiringWithinDays=7')).map((s: any) => s.user.email)).toEqual(['amira@example.com']);
    expect((await list('?expiringWithinDays=90')).map((s: any) => s.user.email)).toEqual(['amira@example.com', 'basma@example.com']); // soonest first
    const paged = await json(await api(ctx, payments.token, '/v1/admin/subscriptions?limit=2'));
    expect(paged.items).toHaveLength(2);
    expect(paged.total).toBe(3);
    expect(paged.nextCursor).toBeTruthy();
    expect((await api(ctx, payments.token, '/v1/admin/subscriptions?status=weird')).status).toBe(422);

    const csv = await api(ctx, payments.token, '/v1/admin/subscriptions?format=csv');
    expect(csv.headers.get('content-type')).toContain('text/csv');
    const text = (await csv.text()).replace(/^\uFEFF/, '').trim().split('\r\n');
    expect(text[0]).toBe('id,userName,userEmail,userPhone,plan,billing,status,startsAt,endsAt,daysLeft,pricePaidPiasters,extraDays,source,endedReason');
    expect(text).toHaveLength(4);

    // Cancel: payments has subscriptions.view only; the owner can cancel.
    const target = byEmail['amira@example.com'];
    expect((await api(ctx, payments.token, `/v1/admin/subscriptions/${target.id}/cancel`, { body: { reason: 'x' } })).status).toBe(403);
    expect((await api(ctx, owner.token, `/v1/admin/subscriptions/${target.id}/cancel`, { body: {} })).status).toBe(422);
    const res = await api(ctx, owner.token, `/v1/admin/subscriptions/${target.id}/cancel`, { body: { reason: 'Refunded' } });
    expect(res.status).toBe(200);
    expect((await json(res)).subscription).toMatchObject({ id: target.id, status: 'cancelled' });
    expect((await licenceOf(ctx, a.token)).plan.id).toBe('trial');
    const cancelled = (await list('?status=cancelled'))[0];
    expect(cancelled).toMatchObject({ id: target.id, endedReason: 'admin_cancelled' });
    expect((await api(ctx, owner.token, `/v1/admin/subscriptions/${target.id}/cancel`, { body: { reason: 'again' } })).status).toBe(409);
    expect((await api(ctx, owner.token, `/v1/admin/subscriptions/${byEmail['chris@example.com'].id}/cancel`, { body: { reason: 'already over' } })).status).toBe(409);
    expect((await api(ctx, owner.token, `/v1/admin/subscriptions/${rid}/cancel`, { body: { reason: 'x' } })).status).toBe(404);
    expect(await actions(ctx)).toEqual(expect.arrayContaining(['subscription.cancel', 'export.subscriptions']));
    await ctx.close();
  }, 30_000);
});

describe('plans and packs', () => {
  it('create, edit, reorder, archive and restore; archived plans vanish from the public list but keep working', async () => {
    const ctx = await createTestContext();
    const owner = await makeUser(ctx, 'owner');
    const manager = await makeUser(ctx, 'manager');
    const d = await makeUser(ctx, 'user');
    const features = { formats: ['pptx', 'pdf'], watermark: true, branding: false, driveBackup: false, templates: true, maxDevices: 1, prioritySupport: false };
    const gold = { code: 'gold', nameEn: 'Gold', nameAr: 'ذهبية', priceMonthly: 90_000, priceYearly: 900_000, casesPerMonth: null, features, badge: null };

    const created = await api(ctx, manager.token, '/v1/admin/plans', { body: gold });
    expect(created.status).toBe(201);
    expect((await json(created)).plan).toMatchObject({ code: 'gold', sort: 3, active: true, activeSubscribers: 0, description: { en: '', ar: '' }, features });
    expect((await api(ctx, owner.token, '/v1/admin/plans', { body: gold })).status).toBe(409);

    const invalid = [
      { ...gold, code: 'Bad Code' },
      { ...gold, code: 'x2', priceMonthly: -1 },
      { ...gold, code: 'x3', priceYearly: 1.5 },
      { ...gold, code: 'x4', casesPerMonth: 0 },
      { ...gold, code: 'x5', casesPerMonth: 100_001 },
      { ...gold, code: 'x6', features: { ...features, formats: [] } },
      { ...gold, code: 'x7', features: { ...features, extra: true } },
      { ...gold, code: 'x8', badge: 'best' },
      { ...gold, code: 'x9', nameEn: '' },
    ];
    for (const bad of invalid) expect([bad.code, (await api(ctx, owner.token, '/v1/admin/plans', { body: bad })).status]).toEqual([bad.code, 422]);

    const listed = await json(await api(ctx, owner.token, '/v1/admin/plans'));
    expect(listed.plans.map((p: any) => p.code)).toEqual(['basic', 'pro', 'gold']);

    const patched = await api(ctx, owner.token, '/v1/admin/plans/gold', { method: 'PATCH', body: { priceMonthly: 95_000, badge: 'popular', descEn: 'Best value' } });
    expect((await json(patched)).plan).toMatchObject({ priceMonthly: 95_000, badge: 'popular', description: { en: 'Best value', ar: '' }, name: { en: 'Gold' } });
    const immutable = await api(ctx, owner.token, '/v1/admin/plans/gold', { method: 'PATCH', body: { code: 'platinum' } });
    expect(immutable.status).toBe(422);
    expect((await api(ctx, owner.token, '/v1/admin/plans/gold', { method: 'PATCH', body: {} })).status).toBe(422);
    expect((await api(ctx, owner.token, '/v1/admin/plans/ghost', { method: 'PATCH', body: { priceMonthly: 1 } })).status).toBe(404);

    // Public list shows the new plan; reorder puts it first.
    expect((await json(await ctx.app.request('/v1/plans'))).plans.map((p: any) => p.code)).toEqual(['basic', 'pro', 'gold']);
    const order = await api(ctx, owner.token, '/v1/admin/plans/order', { method: 'PUT', body: { codes: ['gold', 'basic', 'pro'] } });
    expect((await json(order)).plans.map((p: any) => p.code)).toEqual(['gold', 'basic', 'pro']);
    expect((await json(await ctx.app.request('/v1/plans'))).plans.map((p: any) => p.code)).toEqual(['gold', 'basic', 'pro']);
    for (const bad of [['gold', 'basic'], ['gold', 'basic', 'pro', 'pro'], ['gold', 'basic', 'ghost'], []]) {
      expect([bad.join(), (await api(ctx, owner.token, '/v1/admin/plans/order', { method: 'PUT', body: { codes: bad } })).status]).toEqual([bad.join(), 422]);
    }

    // A dentist on Basic keeps working after Basic is archived; new purchases of it are refused.
    await api(ctx, owner.token, `/v1/admin/users/${d.id}/grant-plan`, { body: { planCode: 'basic', billing: 'monthly', days: 30, reason: 'r' } });
    expect((await json(await api(ctx, owner.token, '/v1/admin/plans'))).plans.find((p: any) => p.code === 'basic').activeSubscribers).toBe(1);
    const archived = await api(ctx, owner.token, '/v1/admin/plans/basic/archive', { body: {} });
    expect((await json(archived)).plan.active).toBe(false);
    expect((await json(await ctx.app.request('/v1/plans'))).plans.map((p: any) => p.code)).toEqual(['gold', 'pro']);
    expect((await licenceOf(ctx, d.token)).plan.id).toBe('basic');
    expect((await json(await api(ctx, owner.token, '/v1/admin/plans'))).plans.map((p: any) => p.code)).toContain('basic');
    const buy = await api(ctx, d.token, '/v1/payment-requests/preview', { body: { kind: 'plan', planCode: 'basic', billing: 'monthly' } });
    expect(buy.status).toBe(422);
    expect((await api(ctx, owner.token, '/v1/admin/plans/basic/restore', { body: {} })).status).toBe(200);
    expect((await json(await ctx.app.request('/v1/plans'))).plans.map((p: any) => p.code)).toContain('basic');
    expect((await api(ctx, owner.token, '/v1/admin/plans/ghost/archive', { body: {} })).status).toBe(404);

    expect(await actions(ctx)).toEqual(expect.arrayContaining(['plan.create', 'plan.update', 'plan.reorder', 'plan.archive', 'plan.restore']));
    const upd = (await ctx.db.select().from(adminAuditLog).where(eq(adminAuditLog.action, 'plan.update')))[0]!;
    expect((upd.before as any).priceMonthly).toBe(90_000);
    expect((upd.after as any).priceMonthly).toBe(95_000);
    await ctx.close();
  }, 30_000);

  it('packs: create, edit, reorder, archive; archived packs cannot be bought', async () => {
    const ctx = await createTestContext();
    const owner = await makeUser(ctx, 'owner');
    const support = await makeUser(ctx, 'support');
    const d = await makeUser(ctx, 'user');
    expect((await api(ctx, support.token, '/v1/admin/packs')).status).toBe(403);

    const created = await api(ctx, owner.token, '/v1/admin/packs', { body: { code: 'plus20', nameEn: '+20 cases', nameAr: '+٢٠ حالة', cases: 20, price: 30_000 } });
    expect(created.status).toBe(201);
    expect((await json(created)).pack).toMatchObject({ code: 'plus20', cases: 20, price: 30_000, sort: 2, active: true });
    expect((await api(ctx, owner.token, '/v1/admin/packs', { body: { code: 'plus20', nameEn: 'x', nameAr: 'x', cases: 1, price: 0 } })).status).toBe(409);
    for (const bad of [{ cases: 0, price: 1 }, { cases: 5, price: -1 }, { cases: 1.5, price: 1 }, { cases: 100_001, price: 1 }]) {
      expect([JSON.stringify(bad), (await api(ctx, owner.token, '/v1/admin/packs', { body: { code: 'bad1', nameEn: 'x', nameAr: 'x', ...bad } })).status]).toEqual([JSON.stringify(bad), 422]);
    }
    const patched = await api(ctx, owner.token, '/v1/admin/packs/plus20', { method: 'PATCH', body: { price: 25_000 } });
    expect((await json(patched)).pack.price).toBe(25_000);
    expect((await api(ctx, owner.token, '/v1/admin/packs/plus20', { method: 'PATCH', body: { code: 'other' } })).status).toBe(422);

    const order = await api(ctx, owner.token, '/v1/admin/packs/order', { method: 'PUT', body: { codes: ['plus20', 'plus5'] } });
    expect((await json(order)).packs.map((p: any) => p.code)).toEqual(['plus20', 'plus5']);
    expect((await json(await ctx.app.request('/v1/plans'))).packs.map((p: any) => p.code)).toEqual(['plus20', 'plus5']);

    expect((await api(ctx, owner.token, '/v1/admin/packs/plus5/archive', { body: {} })).status).toBe(200);
    expect((await json(await ctx.app.request('/v1/plans'))).packs.map((p: any) => p.code)).toEqual(['plus20']);
    expect((await api(ctx, d.token, '/v1/payment-requests/preview', { body: { kind: 'pack', packCode: 'plus5' } })).status).toBe(422);
    expect((await api(ctx, owner.token, '/v1/admin/packs/plus5/restore', { body: {} })).status).toBe(200);
    expect(await actions(ctx)).toEqual(expect.arrayContaining(['pack.create', 'pack.update', 'pack.reorder', 'pack.archive', 'pack.restore']));
    await ctx.close();
  });
});

describe('audit log', () => {
  it('every console mutation writes a row with actor, target, before/after, ip and user agent', async () => {
    const ctx = await createTestContext();
    const owner = await makeUser(ctx, 'owner');
    const d = await makeUser(ctx, 'user', { email: 'audited@example.com' });
    const req = await submitPlanRequest(ctx, d.token, 'basic', 'monthly');
    const req2 = await submitPlanRequest(ctx, d.token, 'basic', 'yearly');
    const req3 = await submitPlanRequest(ctx, d.token, 'pro', 'monthly');
    const post = (path: string, body: unknown = {}, method = 'POST') => api(ctx, owner.token, path, { method, body });

    const calls: [string, () => Response | Promise<Response>][] = [
      ['payment_request.approve', () => post(`/v1/admin/payment-requests/${req.id}/approve`)],
      ['payment_request.reject', () => post(`/v1/admin/payment-requests/${req2.id}/reject`, { note: 'Blurry' })],
      ['payment_request.approve', () => post('/v1/admin/payment-requests/bulk-approve', { ids: [req3.id] })],
      ['user.viewed', () => api(ctx, owner.token, `/v1/admin/users/${d.id}`)],
      ['user.note_added', () => post(`/v1/admin/users/${d.id}/notes`, { text: 'n' })],
      ['user.suspend', () => post(`/v1/admin/users/${d.id}/suspend`, { reason: 'r' })],
      ['user.reactivate', () => post(`/v1/admin/users/${d.id}/reactivate`)],
      ['user.logout_all', () => post(`/v1/admin/users/${d.id}/logout-all`)],
      ['user.reset_link_sent', () => post(`/v1/admin/users/${d.id}/reset-link`)],
      ['user.email_corrected', () => post(`/v1/admin/users/${d.id}/email`, { email: 'audited.fixed@example.com' })],
      ['user.trial_limit', () => post(`/v1/admin/users/${d.id}/trial-limit`, { limit: 5 })],
      ['user.bonus_cases', () => post(`/v1/admin/users/${d.id}/bonus`, { cases: 2, reason: 'r' })],
      ['user.grant_plan', () => post(`/v1/admin/users/${d.id}/grant-plan`, { planCode: 'pro', billing: 'monthly', days: 10, reason: 'r' })],
      ['user.extend_subscription', () => post(`/v1/admin/users/${d.id}/extend`, { days: 3 })],
      ['plan.create', () => post('/v1/admin/plans', { code: 'tmp', nameEn: 'T', nameAr: 'T', priceMonthly: 1, priceYearly: 1, casesPerMonth: 1, features: { formats: ['pdf'], watermark: false, branding: true, driveBackup: false, templates: false, maxDevices: 1, prioritySupport: false } })],
      ['plan.update', () => post('/v1/admin/plans/tmp', { priceMonthly: 2 }, 'PATCH')],
      ['plan.archive', () => post('/v1/admin/plans/tmp/archive')],
      ['plan.restore', () => post('/v1/admin/plans/tmp/restore')],
      ['plan.reorder', () => post('/v1/admin/plans/order', { codes: ['tmp', 'basic', 'pro'] }, 'PUT')],
      ['pack.create', () => post('/v1/admin/packs', { code: 'tmp', nameEn: 'T', nameAr: 'T', cases: 1, price: 1 })],
      ['pack.update', () => post('/v1/admin/packs/tmp', { price: 2 }, 'PATCH')],
      ['pack.archive', () => post('/v1/admin/packs/tmp/archive')],
      ['pack.restore', () => post('/v1/admin/packs/tmp/restore')],
      ['pack.reorder', () => post('/v1/admin/packs/order', { codes: ['tmp', 'plus5'] }, 'PUT')],
      ['settings.update', () => post('/v1/admin/settings/maintenance', { active: true, messageEn: 'Back soon', messageAr: 'قريبا' }, 'PUT')],
      ['roles.update', () => post('/v1/admin/roles', { roles: { viewer: ['overview.view'] } }, 'PUT')],
      ['team.invite', () => post('/v1/admin/team/invite', { email: 'new@example.com', role: 'viewer', name: 'New Person' })],
      ['export.users', () => api(ctx, owner.token, '/v1/admin/users?format=csv')],
      ['export.audit', () => api(ctx, owner.token, '/v1/admin/audit?format=csv')],
    ];

    for (const [action, call] of calls) {
      const before = (await ctx.db.select().from(adminAuditLog).where(eq(adminAuditLog.action, action))).length;
      const res = await call();
      expect([action, res.status < 300]).toEqual([action, true]);
      const after = await ctx.db.select().from(adminAuditLog).where(eq(adminAuditLog.action, action));
      expect([action, after.length - before]).toEqual([action, 1]);
    }
    // The team invite can be revoked too.
    const inviteId = (await json(await api(ctx, owner.token, '/v1/admin/team'))).invites[0].id;
    await api(ctx, owner.token, `/v1/admin/team/invites/${inviteId}`, { method: 'DELETE' });
    expect(await actions(ctx)).toContain('team.invite_revoked');

    // A refused or failed request writes nothing.
    const total = (await ctx.db.select().from(adminAuditLog)).length;
    await api(ctx, owner.token, `/v1/admin/users/${d.id}/bonus`, { body: { cases: 0, reason: 'r' } });
    await api(ctx, owner.token, `/v1/admin/payment-requests/${req.id}/approve`, { method: 'POST' }); // already decided
    expect((await ctx.db.select().from(adminAuditLog)).length).toBe(total);

    const rows = await ctx.db.select().from(adminAuditLog);
    expect(rows.every((r) => r.actorId === owner.id)).toBe(true);
    expect(rows.every((r) => r.createdAt instanceof Date && r.targetType && r.targetId)).toBe(true);
    const reject = rows.find((r) => r.action === 'payment_request.reject')!;
    expect(reject).toMatchObject({ before: { status: 'pending' }, after: { status: 'rejected' }, targetType: 'payment_request', targetId: req2.id });
    expect(reject.userAgent).toBeNull(); // the test client sends none; the column exists and is filled from the request
    expect(reject.ip).toBe('unknown');
    await ctx.close();
  }, 60_000);

  it('can be searched, paged and exported', async () => {
    const ctx = await createTestContext();
    const owner = await makeUser(ctx, 'owner');
    const manager = await makeUser(ctx, 'manager');
    const viewer = await makeUser(ctx, 'viewer');
    const support = await makeUser(ctx, 'support');
    const d = await makeUser(ctx, 'user');
    await api(ctx, owner.token, `/v1/admin/users/${d.id}/notes`, { body: { text: 'a' } });
    ctx.advance(60_000);
    await api(ctx, manager.token, `/v1/admin/users/${d.id}/bonus`, { body: { cases: 1, reason: 'r' } });
    ctx.advance(60_000);
    await api(ctx, owner.token, `/v1/admin/users/${d.id}`);
    const t0 = new Date(ctx.now() - 90_000).toISOString();
    const t1 = new Date(ctx.now() - 30_000).toISOString();

    const get = async (q = '', token = viewer.token) => json(await api(ctx, token, `/v1/admin/audit${q}`));
    const all = await get();
    expect(all.items.map((r: any) => r.action)).toEqual(['user.viewed', 'user.bonus_cases', 'user.note_added']); // newest first
    expect(all.items[0].actor).toMatchObject({ id: owner.id, email: owner.email });
    expect(all.items[0]).toHaveProperty('before');
    expect((await get(`?actor=${manager.id}`)).items.map((r: any) => r.action)).toEqual(['user.bonus_cases']);
    expect((await get('?action=user.viewed')).items).toHaveLength(1);
    expect((await get(`?targetType=user&targetId=${d.id}`)).items).toHaveLength(3);
    expect((await get('?targetType=plan')).items).toHaveLength(0);
    expect((await get(`?from=${encodeURIComponent(t0)}&to=${encodeURIComponent(t1)}`)).items.map((r: any) => r.action)).toEqual(['user.bonus_cases']);
    const p1 = await get('?limit=2');
    expect(p1.items).toHaveLength(2);
    const p2 = await get(`?limit=2&cursor=${p1.nextCursor}`);
    expect(p2.items.map((r: any) => r.action)).toEqual(['user.note_added']);
    expect(p2.nextCursor).toBeNull();
    for (const q of ['?actor=nope', '?from=yesterday', '?limit=0', '?cursor=garbage', '?format=xml']) expect([q, (await api(ctx, viewer.token, `/v1/admin/audit${q}`)).status]).toEqual([q, 422]);
    expect((await api(ctx, support.token, '/v1/admin/audit')).status).toBe(403);

    const csv = await api(ctx, owner.token, '/v1/admin/audit?format=csv');
    expect(csv.status).toBe(200);
    expect(csv.headers.get('content-type')).toContain('text/csv');
    expect(csv.headers.get('content-disposition')).toContain('audit-log.csv');
    const lines = (await csv.text()).replace(/^\uFEFF/, '').trim().split('\r\n');
    expect(lines[0]).toBe('id,createdAt,actorId,actorEmail,action,targetType,targetId,ip,userAgent,before,after,data');
    expect(lines).toHaveLength(4);
    expect(lines.some((l) => l.includes('user.bonus_cases') && l.includes(manager.email))).toBe(true);
    await ctx.close();
  });
});

describe('overview', () => {
  it('reports users, revenue, conversion, pending, expiring, sync and the 30-day trend from real data', async () => {
    const ctx = await createTestContext();
    const owner = await makeUser(ctx, 'owner');
    const viewer = await makeUser(ctx, 'viewer');
    const day = 24 * 60 * 60 * 1000;

    // Dentists: today x3, one 20 days ago, one 45 days ago, one 100 days ago. Staff are never counted.
    const fresh1 = await makeUser(ctx, 'user');
    const fresh2 = await makeUser(ctx, 'user');
    const fresh3 = await makeUser(ctx, 'user');
    const d20 = await makeUser(ctx, 'user', { createdAt: new Date(ctx.now() - 20 * day) });
    const d45 = await makeUser(ctx, 'user', { createdAt: new Date(ctx.now() - 45 * day), lastLoginAt: new Date(ctx.now() - 3 * day) });
    await makeUser(ctx, 'user', { createdAt: new Date(ctx.now() - 100 * day), lastLoginAt: new Date(ctx.now() - 60 * day) });

    // Activity: fresh1 exports twice today, fresh2 counts once; d20 signed in 10 days ago.
    await syncEvents(ctx, fresh1.token, [exportedEvent(), exportedEvent()]);
    await syncEvents(ctx, fresh2.token, [countedEvent()]);
    await ctx.db.update(users).set({ lastLoginAt: new Date(ctx.now() - 10 * day) }).where(eq(users.id, d20.id));

    // Revenue: fresh1 buys Basic monthly now (30000); an approval last month (Pro monthly 60000) for d20.
    const r1 = await submitPlanRequest(ctx, fresh1.token, 'basic', 'monthly');
    expect((await api(ctx, owner.token, `/v1/admin/payment-requests/${r1.id}/approve`, { method: 'POST' })).status).toBe(200);
    const realNow = ctx.now();
    const lastMonthMid = Date.UTC(new Date(realNow).getUTCFullYear(), new Date(realNow).getUTCMonth() - 1, 10, 12);
    ctx.setNow(lastMonthMid);
    const r2 = await submitPlanRequest(ctx, d20.token, 'pro', 'monthly');
    expect((await api(ctx, owner.token, `/v1/admin/payment-requests/${r2.id}/approve`, { method: 'POST' })).status).toBe(200);
    ctx.setNow(realNow);
    // That plan has long since run out (so today's "paying" and "expiring" numbers do not depend on the calendar date).
    await ctx.db.update(subscriptions).set({ startsAt: new Date(realNow - 60 * day), endsAt: new Date(realNow - 30 * day) }).where(eq(subscriptions.userId, d20.id));
    // Pending: two requests waiting.
    await submitPlanRequest(ctx, fresh3.token, 'pro', 'yearly');
    await submitPlanRequest(ctx, fresh3.token, 'basic', 'monthly');
    // Expiring: an admin gift of 5 days for d45 (no renewal queued).
    await api(ctx, owner.token, `/v1/admin/users/${d45.id}/grant-plan`, { body: { planCode: 'basic', billing: 'monthly', days: 5, reason: 'gift' } });

    const res = await api(ctx, viewer.token, '/v1/admin/overview');
    expect(res.status).toBe(200);
    const o = await json(res);

    expect(o.users).toEqual({ total: 6, new7: 3, new30: 4, active7: 3, active30: 4, paying: 1 });
    expect(o.revenue).toEqual({ thisMonth: 30_000, lastMonth: 60_000 });
    // Registered in the last 30 days: fresh1..3 and d20 (4). Paid (approved plan request): fresh1 and d20 (2).
    expect(o.conversion).toEqual({ registered30: 4, converted30: 2, trialToPaid30d: 0.5, sources30: { share: 0, file: 0 }, sourcesTotal: { share: 0, file: 0 } });
    expect(o.pending).toEqual({ requests: 2 });
    expect(o.expiring7).toEqual({ count: 1 });
    expect(o.sync.events24h).toBe(3);

    expect(o.trend).toHaveLength(30);
    // the console's days are Egypt's calendar days (summer time included), not UTC ones — and a day is
    // never 24 hours ("90 days" marches on the CALENDAR, see shared/dates): compute expectations the way
    // the route does, never as flat 24h subtraction.
    const calendarBack = (daysBack: number) => localDay(addCalendarDays(startOfLocalDay(realNow), -daysBack));
    const today = localDay(realNow);
    expect(o.trend[29]).toEqual({ date: today, signups: 3, exports: 2 });
    expect(o.trend[0].date).toBe(calendarBack(29));
    const twentyDaysAgo = o.trend.find((t: any) => t.date === calendarBack(20));
    expect(twentyDaysAgo.signups).toBe(1);
    expect(o.trend.map((t: any) => t.date)).toEqual([...o.trend.map((t: any) => t.date)].sort());
    await ctx.close();
  }, 60_000);

  it('handles an empty system (no division by zero)', async () => {
    const ctx = await createTestContext();
    const owner = await makeUser(ctx, 'owner');
    const o = await json(await api(ctx, owner.token, '/v1/admin/overview'));
    expect(o.users).toEqual({ total: 0, new7: 0, new30: 0, active7: 0, active30: 0, paying: 0 });
    expect(o.revenue).toEqual({ thisMonth: 0, lastMonth: 0 });
    expect(o.conversion).toEqual({ registered30: 0, converted30: 0, trialToPaid30d: null, sources30: { share: 0, file: 0 }, sourcesTotal: { share: 0, file: 0 } });
    expect(o.trend.every((t: any) => t.signups === 0 && t.exports === 0)).toBe(true);
    await ctx.close();
  });
});
