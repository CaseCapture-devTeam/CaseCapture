import { randomUUID } from 'node:crypto';
import { asc, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createTestContext, type TestContext } from '../test/helpers.js';
import { api, json, licenceOf, makeUser, submitPlanRequest } from '../test/adminHelpers.js';
import { adminAuditLog, bonusCredits, notifications, plans, quotaLedger, subscriptions, users, walletLedger } from '../db/schema.js';
import { DAY_MS, endAfterDays } from '../lib/billingMath.js';
import { approveRequest, listAdminRequests, listOwnRequests } from '../services/billing.js';
import { syncBalanceStmt } from '../services/quota.js';

/**
 * Early renewal: a dentist who paid for the SAME (or a cheaper) plan and has used ALL of the current plan's monthly cases gets the new
 * period right away (the old subscription ends at approval, full new allowance, usage 0). With cases left, the renewal is queued as before.
 * The Basic plan is given 3 cases per month here so that "used up" takes three charges.
 */

const LIMIT = 3;

async function setup(opts: { limit?: number | null } = {}) {
  const ctx = await createTestContext();
  await ctx.db.update(plans).set({ casesPerMonth: opts.limit === undefined ? LIMIT : opts.limit }).where(eq(plans.code, 'basic'));
  const owner = await makeUser(ctx, 'owner');
  const dentist = await makeUser(ctx, 'user');
  return { ctx, owner, dentist };
}

const approve = (ctx: TestContext, token: string, id: string) => api(ctx, token, `/v1/admin/payment-requests/${id}/approve`, { method: 'POST' });
const charge = (ctx: TestContext, token: string) => api(ctx, token, '/v1/charges', { body: { caseRef: randomUUID(), cycle: 1, reason: 'first' } });
const overview = async (ctx: TestContext, token: string) => json(await api(ctx, token, '/v1/subscription'));

/** Count `n` cases against the plan allowance, through the real charge endpoint. */
async function useCases(ctx: TestContext, token: string, n: number) {
  for (let i = 0; i < n; i++) {
    const res = await charge(ctx, token);
    expect(res.status).toBe(200);
    expect((await json(res)).source).toBe('plan');
  }
  // Real cases are made before the owner approves: leave a moment between the last case and whatever comes next, as in real life
  // (a case counted in the very same millisecond as an approval would belong to the new month).
  ctx.advance(1000);
}

/** `n` plan cases written straight into the ledger, then a moment passes (as in useCases). */
async function fillCases(ctx: TestContext, userId: string, n: number) {
  const rows = Array.from({ length: n }, (_, i) => ({ userId, caseUuid: randomUUID(), eventId: randomUUID(), source: 'plan', countedAt: new Date(ctx.now() - 1000 + i), cycle: 1, reason: 'first' }));
  await ctx.db.insert(quotaLedger).values(rows);
  ctx.advance(1000);
}

/** Basic monthly, approved right away (starts now, 30 days). */
async function subscribe(ctx: TestContext, owner: { token: string }, dentist: { token: string }, planCode = 'basic', billing = 'monthly') {
  const req = await submitPlanRequest(ctx, dentist.token, planCode, billing);
  expect((await approve(ctx, owner.token, req.id)).status).toBe(200);
}

const iso = (ms: number) => new Date(ms).toISOString();

describe('early renewal: the plan cases are used up', () => {
  it('the preview, the approval and the licence: starts now, old subscription ends at approval, fresh 30 days, usage 0', async () => {
    const { ctx, owner, dentist } = await setup();
    await subscribe(ctx, owner, dentist);
    const firstStart = ctx.now();
    ctx.advance(10 * DAY_MS);
    await useCases(ctx, dentist.token, LIMIT);
    expect((await overview(ctx, dentist.token)).usage).toMatchObject({ monthlyLimit: LIMIT, usedThisPeriod: LIMIT });
    // Everything is used: another case is refused (402) because there is no pack and no credit.
    expect((await charge(ctx, dentist.token)).status).toBe(402);

    // What the dentist is told before paying.
    const previewRes = await api(ctx, dentist.token, '/v1/payment-requests/preview', { body: { kind: 'plan', planCode: 'basic', billing: 'monthly' } });
    const { preview } = await json(previewRes);
    expect(preview).toMatchObject({ isUpgrade: false, extraDays: 0, scheduled: false, renewsNow: true, startsAt: iso(ctx.now()), endsAt: iso(endAfterDays(ctx.now(), 30)), casesLeft: null });

    const request = await submitPlanRequest(ctx, dentist.token, 'basic', 'monthly');
    // The owner's queue and the dentist's own list show what approving would do now.
    const pendingOwner = (await json(await api(ctx, owner.token, '/v1/admin/payment-requests?status=pending'))).items.find((r: any) => r.id === request.id);
    expect(pendingOwner.outcome).toMatchObject({ renewsNow: true, scheduled: false, startsAt: iso(ctx.now()) });
    const pendingOwn = (await json(await api(ctx, dentist.token, '/v1/payment-requests'))).requests.find((r: any) => r.id === request.id);
    expect(pendingOwn.outcome).toMatchObject({ renewsNow: true, scheduled: false });

    ctx.advance(2 * 60 * 60 * 1000); // the owner takes two hours
    const approvedAt = ctx.now();
    const res = await approve(ctx, owner.token, request.id);
    expect(res.status).toBe(200);
    // The answer carries the REAL outcome; the stored preview stays what the dentist saw at request time.
    const body = (await json(res)).request;
    expect(body.outcome).toMatchObject({ renewsNow: true, scheduled: false, startsAt: iso(approvedAt), endsAt: iso(endAfterDays(approvedAt, 30)) });
    expect(body.preview).toMatchObject({ renewsNow: true, startsAt: iso(approvedAt - 2 * 60 * 60 * 1000) });

    const sub = await overview(ctx, dentist.token);
    expect(sub.current).toMatchObject({ planCode: 'basic', status: 'active', startsAt: iso(approvedAt), endsAt: iso(endAfterDays(approvedAt, 30)), extraDays: 0, pricePaid: 30_000 });
    expect(sub.scheduled).toEqual([]);
    expect(sub.history).toHaveLength(1);
    expect(sub.history[0]).toMatchObject({ status: 'cancelled', endedReason: 'renewed_early', startsAt: iso(firstStart), endsAt: iso(approvedAt) });
    // A full new allowance: usage is back to 0 and the monthly window starts at approval.
    expect(sub.usage).toMatchObject({ monthlyLimit: LIMIT, usedThisPeriod: 0, periodStart: iso(approvedAt) });

    const licence = await licenceOf(ctx, dentist.token);
    expect(licence.plan).toEqual({ id: 'basic', name: 'Basic', billing: 'monthly' });
    expect(licence.quota).toMatchObject({ monthlyLimit: LIMIT, usedThisPeriod: 0, periodStart: approvedAt });
    expect(licence.subscriptionEnd).toBe(endAfterDays(approvedAt, 30));

    // The new cases really work, and only that many.
    await useCases(ctx, dentist.token, LIMIT);
    expect((await charge(ctx, dentist.token)).status).toBe(402);
    expect((await overview(ctx, dentist.token)).usage).toMatchObject({ usedThisPeriod: LIMIT });

    // Audit row and notice say what happened.
    const [audit] = (await ctx.db.select().from(adminAuditLog).where(eq(adminAuditLog.action, 'payment_request.approve'))).filter((a) => a.targetId === request.id);
    expect(audit!.data).toMatchObject({ isUpgrade: false, renewedEarly: true, scheduled: false, startsAt: iso(approvedAt) });
    const [notice] = (await ctx.db.select().from(notifications).where(eq(notifications.userId, dentist.id))).filter((n) => n.type === 'payment_approved' && (n.data as any).requestId === request.id);
    expect(notice!.data).toMatchObject({ kind: 'plan', scheduled: false, renewedEarly: true, monthlyCases: LIMIT, startsAt: iso(approvedAt), endsAt: iso(endAfterDays(approvedAt, 30)) });
    const mail = ctx.mailer.lastTo(dentist.email)!;
    expect(mail.text).toContain('active now with 3 cases');
    expect(mail.text).toContain('new month starts now');
    expect(mail.text).toContain('بـ 3 حالات');
    await ctx.close();
  });

  it('cases left: the renewal is queued behind the current period exactly as before, and the dentist is told how many cases are left', async () => {
    const { ctx, owner, dentist } = await setup();
    await subscribe(ctx, owner, dentist);
    const firstEnd = endAfterDays(ctx.now(), 30);
    ctx.advance(10 * DAY_MS);
    await useCases(ctx, dentist.token, LIMIT - 1);

    const request = await submitPlanRequest(ctx, dentist.token, 'basic', 'monthly');
    const pendingOwner = (await json(await api(ctx, owner.token, '/v1/admin/payment-requests?status=pending'))).items.find((r: any) => r.id === request.id);
    expect(pendingOwner.preview).toMatchObject({ scheduled: true, renewsNow: false, casesLeft: 1, startsAt: iso(firstEnd) });
    expect(pendingOwner.outcome).toMatchObject({ scheduled: true, renewsNow: false, casesLeft: 1, startsAt: iso(firstEnd) });

    expect((await approve(ctx, owner.token, request.id)).status).toBe(200);
    const sub = await overview(ctx, dentist.token);
    expect(sub.current).toMatchObject({ status: 'active', endsAt: iso(firstEnd) });
    expect(sub.scheduled).toHaveLength(1);
    expect(sub.scheduled[0]).toMatchObject({ status: 'scheduled', startsAt: iso(firstEnd), endsAt: iso(endAfterDays(firstEnd, 30)) });
    expect(sub.history).toEqual([]);
    expect(sub.usage.usedThisPeriod).toBe(LIMIT - 1);
    const [notice] = (await ctx.db.select().from(notifications).where(eq(notifications.userId, dentist.id))).filter((n) => (n.data as any).requestId === request.id && n.type === 'payment_approved');
    expect(notice!.data).toMatchObject({ scheduled: true, renewedEarly: false, startsAt: iso(firstEnd), startsWhenUsedUp: true }); // the notice says "or as soon as your cases run out"
    expect(ctx.mailer.lastTo(dentist.email)!.text).toContain('when your current plan ends');
    await ctx.close();
  });

  it('the dentist uses the LAST case between asking and approval: the real outcome wins (starts now), and the notice and email match it', async () => {
    const { ctx, owner, dentist } = await setup();
    await subscribe(ctx, owner, dentist);
    ctx.advance(10 * DAY_MS);
    await useCases(ctx, dentist.token, LIMIT - 1);
    const request = await submitPlanRequest(ctx, dentist.token, 'basic', 'monthly');
    const asked = (await json(await api(ctx, dentist.token, '/v1/payment-requests'))).requests.find((r: any) => r.id === request.id);
    expect(asked.preview).toMatchObject({ scheduled: true, renewsNow: false, casesLeft: 1 });

    ctx.advance(DAY_MS);
    await useCases(ctx, dentist.token, 1); // the last case
    // The queue already shows the new truth, while the stored preview keeps what was promised.
    const queueRow = (await json(await api(ctx, owner.token, '/v1/admin/payment-requests?status=pending'))).items.find((r: any) => r.id === request.id);
    expect(queueRow.preview).toMatchObject({ scheduled: true });
    expect(queueRow.outcome).toMatchObject({ scheduled: false, renewsNow: true });

    const approvedAt = ctx.now();
    const res = await approve(ctx, owner.token, request.id);
    expect(res.status).toBe(200);
    expect((await json(res)).request.outcome).toMatchObject({ renewsNow: true, scheduled: false, startsAt: iso(approvedAt) });
    const sub = await overview(ctx, dentist.token);
    expect(sub.current).toMatchObject({ startsAt: iso(approvedAt), endsAt: iso(endAfterDays(approvedAt, 30)), status: 'active' });
    expect(sub.usage.usedThisPeriod).toBe(0);
    const [notice] = (await ctx.db.select().from(notifications).where(eq(notifications.userId, dentist.id))).filter((n) => (n.data as any).requestId === request.id && n.type === 'payment_approved');
    expect(notice!.data).toMatchObject({ scheduled: false, renewedEarly: true });
    expect(ctx.mailer.lastTo(dentist.email)!.text).toContain('new month starts now');
    await ctx.close();
  });

  it('a case charged BETWEEN the read and the write of the approval cannot make the decision stale: the batch is rolled back and decided again', async () => {
    const { ctx, owner, dentist } = await setup();
    await subscribe(ctx, owner, dentist);
    ctx.advance(10 * DAY_MS);
    await useCases(ctx, dentist.token, LIMIT - 1);
    const request = await submitPlanRequest(ctx, dentist.token, 'basic', 'monthly');

    // Wrap the database: right before the approval's first write batch, the dentist's last case is charged.
    let batches = 0;
    const approvedAt = ctx.now();
    const db = new Proxy(ctx.db, {
      get(target, prop) {
        if (prop === 'batch') {
          return async (items: unknown) => {
            batches += 1;
            if (batches === 1) {
              await ctx.db.insert(quotaLedger).values({ userId: dentist.id, caseUuid: randomUUID(), eventId: randomUUID(), source: 'plan', countedAt: new Date(approvedAt - 1), cycle: 1, reason: 'first' });
            }
            return (target.batch as (i: unknown) => Promise<unknown>).call(target, items);
          };
        }
        const value = Reflect.get(target, prop);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    const done = await approveRequest({ db, mailer: ctx.mailer, config: ctx.config, now: ctx.now, storage: ctx.storage }, { actorId: owner.id, now: approvedAt }, request.id);
    expect(batches).toBe(2); // the first batch tripped its guard and wrote nothing; the second used the fresh count
    expect(done.outcome).toMatchObject({ renewsNow: true, scheduled: false });
    const subs = await ctx.db.select().from(subscriptions).where(eq(subscriptions.userId, dentist.id)).orderBy(asc(subscriptions.startsAt));
    expect(subs.map((s) => [s.status, s.endedReason])).toEqual([
      ['cancelled', 'renewed_early'],
      ['active', null],
    ]);
    expect(await ctx.db.select().from(adminAuditLog).where(eq(adminAuditLog.action, 'payment_request.approve'))).toHaveLength(2 /* the first renewal-free subscribe + this one */);
    await ctx.close();
  });

  it('a case charged at the same moment as the approval: whichever goes first, the result is consistent (never two subscriptions in force, no lost case)', async () => {
    const { ctx, owner, dentist } = await setup();
    await subscribe(ctx, owner, dentist);
    ctx.advance(10 * DAY_MS);
    await useCases(ctx, dentist.token, LIMIT - 1);
    const request = await submitPlanRequest(ctx, dentist.token, 'basic', 'monthly');

    const [a, c] = await Promise.all([approve(ctx, owner.token, request.id), charge(ctx, dentist.token)]);
    expect(a.status).toBe(200);
    expect(c.status).toBe(200);
    // A renewal that starts right after a case was counted starts a millisecond after it (the case belongs to the plan before): look a moment later.
    ctx.advance(1000);
    const now = ctx.now();
    const subs = await ctx.db.select().from(subscriptions).where(eq(subscriptions.userId, dentist.id)).orderBy(asc(subscriptions.startsAt));
    const inForce = subs.filter((s) => (s.status === 'active' || s.status === 'scheduled') && s.startsAt.getTime() <= now && s.endsAt.getTime() > now);
    expect(inForce).toHaveLength(1);
    const ledger = await ctx.db.select().from(quotaLedger).where(eq(quotaLedger.userId, dentist.id));
    expect(ledger).toHaveLength(LIMIT);
    const body = (await json(a)).request;
    // Either the charge came first (the cases were then used up, the approval renewed early) or the approval came first (the renewal was queued and the charge, which
    // took the plan's last case, started it at once). The result is the same: the old subscription is over and the paid renewal is the one running.
    expect(subs.map((s) => s.status)).toEqual(['cancelled', 'active']);
    expect(subs[0]!.endedReason).toBe('renewed_early');
    expect(typeof body.outcome.renewsNow).toBe('boolean');
    await ctx.close();
  });

  it('two approvals of the same early renewal at once: exactly one wins and only one subscription is added', async () => {
    const { ctx, owner, dentist } = await setup();
    await subscribe(ctx, owner, dentist);
    ctx.advance(DAY_MS);
    await useCases(ctx, dentist.token, LIMIT);
    const request = await submitPlanRequest(ctx, dentist.token, 'basic', 'monthly');
    const statuses = (await Promise.all([1, 2, 3].map(() => approve(ctx, owner.token, request.id)))).map((r) => r.status).sort();
    expect(statuses).toEqual([200, 409, 409]);
    const subs = await ctx.db.select().from(subscriptions).where(eq(subscriptions.userId, dentist.id));
    expect(subs).toHaveLength(2);
    expect(subs.filter((s) => s.status === 'cancelled')).toHaveLength(1);
    expect(subs.filter((s) => s.status === 'active')).toHaveLength(1);
    expect((await ctx.db.select().from(notifications).where(eq(notifications.userId, dentist.id))).filter((n) => n.type === 'payment_approved' && (n.data as any).requestId === request.id)).toHaveLength(1);
    await ctx.close();
  });

  it('two early renewals approved together: the second one finds a fresh month with cases left and is queued behind the first', async () => {
    const { ctx, owner, dentist } = await setup();
    await subscribe(ctx, owner, dentist);
    ctx.advance(DAY_MS);
    await useCases(ctx, dentist.token, LIMIT);
    const r1 = await submitPlanRequest(ctx, dentist.token, 'basic', 'monthly');
    const r2 = await submitPlanRequest(ctx, dentist.token, 'basic', 'monthly');
    const results = await Promise.all([approve(ctx, owner.token, r1.id), approve(ctx, owner.token, r2.id)]);
    expect(results.map((r) => r.status)).toEqual([200, 200]);
    const sub = await overview(ctx, dentist.token);
    const at = ctx.now();
    expect(sub.current).toMatchObject({ startsAt: iso(at), endsAt: iso(endAfterDays(at, 30)), status: 'active' });
    expect(sub.scheduled).toHaveLength(1);
    expect(sub.scheduled[0]).toMatchObject({ startsAt: iso(endAfterDays(at, 30)), endsAt: iso(endAfterDays(at, 60)) });
    expect(sub.history).toHaveLength(1);
    await ctx.close();
  });
});

describe('early renewal: the queue behind it', () => {
  it('renewals that were already queued keep their order and length and now follow the new period', async () => {
    const { ctx, owner, dentist } = await setup();
    await subscribe(ctx, owner, dentist); // days 0-30
    const queuedFirst = await submitPlanRequest(ctx, dentist.token, 'basic', 'monthly'); // cases left: queued, days 30-60
    expect((await approve(ctx, owner.token, queuedFirst.id)).status).toBe(200);
    const queuedYearly = await submitPlanRequest(ctx, dentist.token, 'basic', 'yearly'); // queued after it, days 60-425
    expect((await approve(ctx, owner.token, queuedYearly.id)).status).toBe(200);
    ctx.advance(5 * DAY_MS);
    // The cases are written straight into the ledger: a CHARGE that takes the plan's last case would start the first queued renewal at once (a paid
    // renewal starts when the plan's cases run out, see queuedStart.test.ts), and this test is about the approval that finds them used up with renewals queued.
    await fillCases(ctx, dentist.id, LIMIT);

    const early = await submitPlanRequest(ctx, dentist.token, 'basic', 'monthly');
    const at = ctx.now();
    expect((await approve(ctx, owner.token, early.id)).status).toBe(200);

    const sub = await overview(ctx, dentist.token);
    expect(sub.current).toMatchObject({ status: 'active', startsAt: iso(at), endsAt: iso(endAfterDays(at, 30)) });
    expect(sub.scheduled).toHaveLength(2);
    expect(sub.scheduled[0]).toMatchObject({ billing: 'monthly', startsAt: iso(endAfterDays(at, 30)), endsAt: iso(endAfterDays(at, 60)) });
    expect(sub.scheduled[1]).toMatchObject({ billing: 'yearly', startsAt: iso(endAfterDays(at, 60)), endsAt: iso(endAfterDays(at, 60 + 365)) });
    expect(sub.history).toHaveLength(1);
    expect(sub.history[0]).toMatchObject({ endedReason: 'renewed_early', endsAt: iso(at) });
    // Nothing overlaps.
    const live = (await ctx.db.select().from(subscriptions).where(eq(subscriptions.userId, dentist.id)).orderBy(asc(subscriptions.startsAt))).filter((s) => s.status !== 'cancelled');
    for (let i = 1; i < live.length; i++) expect(live[i]!.startsAt.getTime()).toBe(live[i - 1]!.endsAt.getTime());
    await ctx.close();
  });
});

describe('early renewal: when it does NOT apply', () => {
  it('a yearly subscription from BEFORE pools existed (no pool) keeps its monthly resets: with the month\'s cases used up it is still queued (it holds paid months)', async () => {
    const { ctx, owner, dentist } = await setup();
    await subscribe(ctx, owner, dentist, 'basic', 'yearly');
    // What every yearly subscription looked like before the pool existed: no pool, so the plan's cases reset every month.
    await ctx.db.update(subscriptions).set({ poolCases: null }).where(eq(subscriptions.userId, dentist.id));
    const yearEnd = endAfterDays(ctx.now(), 365);
    ctx.advance(10 * DAY_MS);
    await useCases(ctx, dentist.token, LIMIT);
    const { preview } = await json(await api(ctx, dentist.token, '/v1/payment-requests/preview', { body: { kind: 'plan', planCode: 'basic', billing: 'yearly' } }));
    expect(preview).toMatchObject({ scheduled: true, renewsNow: false, startsAt: iso(yearEnd), casesLeft: null });
    const request = await submitPlanRequest(ctx, dentist.token, 'basic', 'yearly');
    expect((await approve(ctx, owner.token, request.id)).status).toBe(200);
    const sub = await overview(ctx, dentist.token);
    expect(sub.scheduled).toHaveLength(1);
    expect(sub.scheduled[0]).toMatchObject({ startsAt: iso(yearEnd) });
    expect(sub.history).toEqual([]);
    await ctx.close();
  });

  it('an unlimited plan is never "used up": the renewal is queued however many cases were made', async () => {
    const { ctx, owner, dentist } = await setup();
    await subscribe(ctx, owner, dentist, 'pro', 'monthly');
    const end = endAfterDays(ctx.now(), 30);
    ctx.advance(10 * DAY_MS);
    for (let i = 0; i < 8; i++) expect((await charge(ctx, dentist.token)).status).toBe(200);
    const request = await submitPlanRequest(ctx, dentist.token, 'pro', 'monthly');
    expect(request.id).toBeTruthy();
    const row = (await json(await api(ctx, owner.token, '/v1/admin/payment-requests?status=pending'))).items.find((r: any) => r.id === request.id);
    expect(row.outcome).toMatchObject({ scheduled: true, renewsNow: false, startsAt: iso(end), casesLeft: null });
    expect((await approve(ctx, owner.token, request.id)).status).toBe(200);
    expect((await overview(ctx, dentist.token)).scheduled).toHaveLength(1);
    await ctx.close();
  });

  it('a subscription upgraded with many extra days (a fresh allowance is coming anyway) is queued', async () => {
    const { ctx, owner, dentist } = await setup();
    await subscribe(ctx, owner, dentist, 'basic', 'monthly');
    ctx.advance(10 * DAY_MS);
    await ctx.db.update(plans).set({ casesPerMonth: LIMIT }).where(eq(plans.code, 'pro')); // Pro limited too, for this test
    const up = await submitPlanRequest(ctx, dentist.token, 'pro', 'monthly');
    await approve(ctx, owner.token, up.id); // Pro: 30 + 10 extra days = 40 days, so 10 days come after the first allowance month
    await useCases(ctx, dentist.token, LIMIT);
    const { preview } = await json(await api(ctx, dentist.token, '/v1/payment-requests/preview', { body: { kind: 'plan', planCode: 'pro', billing: 'monthly' } }));
    expect(preview).toMatchObject({ scheduled: true, renewsNow: false });
    await ctx.close();
  });

  it('a plan with a long tail of extra days never promises an early start: with cases left, casesLeft stays null (no "if you use them all first")', async () => {
    const { ctx, owner, dentist } = await setup();
    await subscribe(ctx, owner, dentist, 'basic', 'monthly');
    ctx.advance(10 * DAY_MS);
    await ctx.db.update(plans).set({ casesPerMonth: LIMIT }).where(eq(plans.code, 'pro'));
    const up = await submitPlanRequest(ctx, dentist.token, 'pro', 'monthly');
    await approve(ctx, owner.token, up.id); // 40 days: 10 days come after the first allowance month, so the cases can never start a waiting renewal
    await useCases(ctx, dentist.token, LIMIT - 1);
    const ask = async () => (await json(await api(ctx, dentist.token, '/v1/payment-requests/preview', { body: { kind: 'plan', planCode: 'pro', billing: 'monthly' } }))).preview;
    expect(await ask()).toMatchObject({ scheduled: true, renewsNow: false, casesLeft: null });
    // The same on the saved request (the list the dentist and the owner read).
    const request = await submitPlanRequest(ctx, dentist.token, 'pro', 'monthly');
    const own = (await json(await api(ctx, dentist.token, '/v1/payment-requests'))).requests.find((r: any) => r.id === request.id);
    expect(own.preview).toMatchObject({ scheduled: true, casesLeft: null });
    expect(own.outcome).toMatchObject({ scheduled: true, casesLeft: null });
    // And the notice after approval does not promise it either.
    expect((await approve(ctx, owner.token, request.id)).status).toBe(200);
    const [notice] = (await ctx.db.select().from(notifications).where(eq(notifications.userId, dentist.id))).filter((n) => (n.data as any).requestId === request.id && n.type === 'payment_approved');
    expect(notice!.data).toMatchObject({ scheduled: true, startsWhenUsedUp: false });
    await ctx.close();
  });

  it('an upgrade keeps its own rule (leftover days become extra days), also when the cases are used up', async () => {
    const { ctx, owner, dentist } = await setup();
    await subscribe(ctx, owner, dentist);
    ctx.advance(10 * DAY_MS);
    await useCases(ctx, dentist.token, LIMIT);
    const up = await submitPlanRequest(ctx, dentist.token, 'pro', 'monthly');
    expect((await approve(ctx, owner.token, up.id)).status).toBe(200);
    const sub = await overview(ctx, dentist.token);
    expect(sub.current).toMatchObject({ planCode: 'pro' });
    // 10 days minus the second that passed: whole days only. When a clock change lies inside the 30 calendar days the plan is an hour longer and the leftover is exactly 10 days.
    expect([9, 10]).toContain(sub.current.extraDays);
    expect(sub.history[0]).toMatchObject({ endedReason: 'upgraded' });
    await ctx.close();
  });

  it('a trial dentist or one without a current plan is not affected: the first plan simply starts now', async () => {
    const { ctx, owner, dentist } = await setup();
    const request = await submitPlanRequest(ctx, dentist.token, 'basic', 'monthly');
    const res = await approve(ctx, owner.token, request.id);
    expect((await json(res)).request.outcome).toMatchObject({ renewsNow: false, scheduled: false });
    expect((await overview(ctx, dentist.token)).history).toEqual([]);
    await ctx.close();
  });
});

describe('early renewal: pack cases and credits are not the plan\'s cases', () => {
  it('renews now although pack cases and wallet credits are left, and leaves both untouched', async () => {
    const { ctx, owner, dentist } = await setup();
    await subscribe(ctx, owner, dentist);
    ctx.advance(3 * DAY_MS);
    await useCases(ctx, dentist.token, LIMIT);
    await ctx.db.insert(bonusCredits).values({ userId: dentist.id, cases: 5, source: 'pack:test', createdAt: new Date(ctx.now()) });
    await ctx.db.insert(walletLedger).values({ userId: dentist.id, kind: 'topup', amount: 5_000, createdAt: new Date(ctx.now()) });
    await syncBalanceStmt(ctx.db, dentist.id);
    const ledgerBefore = await ctx.db.select().from(quotaLedger).where(eq(quotaLedger.userId, dentist.id));
    const walletBefore = await ctx.db.select().from(walletLedger).where(eq(walletLedger.userId, dentist.id));

    const request = await submitPlanRequest(ctx, dentist.token, 'basic', 'monthly');
    expect((await approve(ctx, owner.token, request.id)).status).toBe(200);

    const sub = await overview(ctx, dentist.token);
    expect(sub.current).toMatchObject({ startsAt: iso(ctx.now()) });
    expect(sub.usage).toMatchObject({ usedThisPeriod: 0, bonusRemaining: 5 });
    expect(await ctx.db.select().from(quotaLedger).where(eq(quotaLedger.userId, dentist.id))).toEqual(ledgerBefore);
    expect(await ctx.db.select().from(walletLedger).where(eq(walletLedger.userId, dentist.id))).toEqual(walletBefore);
    const [row] = await ctx.db.select({ b: users.walletBalance }).from(users).where(eq(users.id, dentist.id));
    expect(row!.b).toBe(5_000);
    expect(await ctx.db.select().from(bonusCredits).where(eq(bonusCredits.userId, dentist.id))).toHaveLength(1);
    await ctx.close();
  });

  it('cases that were charged to a pack or the wallet do not count as plan cases: the plan still has cases left, so the renewal is queued', async () => {
    const { ctx, owner, dentist } = await setup();
    await subscribe(ctx, owner, dentist);
    ctx.advance(3 * DAY_MS);
    await useCases(ctx, dentist.token, LIMIT - 1);
    // Rows from other allowances in the same month.
    await ctx.db.insert(quotaLedger).values([
      { userId: dentist.id, caseUuid: randomUUID(), eventId: randomUUID(), source: 'bonus', countedAt: new Date(ctx.now()), cycle: 1, reason: 'first' },
      { userId: dentist.id, caseUuid: randomUUID(), eventId: randomUUID(), source: 'wallet', charged: 1000, countedAt: new Date(ctx.now()), cycle: 1, reason: 'first' },
    ]);
    const { preview } = await json(await api(ctx, dentist.token, '/v1/payment-requests/preview', { body: { kind: 'plan', planCode: 'basic', billing: 'monthly' } }));
    expect(preview).toMatchObject({ scheduled: true, renewsNow: false, casesLeft: 1 });
    await ctx.close();
  });
});

describe('early renewal: lists', () => {
  it('only pending plan requests get an outcome, and only when a clock is given', async () => {
    const { ctx, owner, dentist } = await setup();
    await subscribe(ctx, owner, dentist);
    const pending = await submitPlanRequest(ctx, dentist.token, 'basic', 'monthly');
    const withNow = await listOwnRequests(ctx.db, dentist.id, 100, ctx.now());
    expect(withNow.find((r) => r.id === pending.id)?.outcome).toMatchObject({ scheduled: true, renewsNow: false });
    expect(withNow.filter((r) => r.id !== pending.id).every((r) => r.outcome === undefined)).toBe(true);
    expect((await listOwnRequests(ctx.db, dentist.id)).every((r) => r.outcome === undefined)).toBe(true);
    const all = await listAdminRequests(ctx.db, { status: 'all' }, ctx.now());
    expect(all.items.find((r) => r.id === pending.id)?.outcome).toBeTruthy();
    await ctx.close();
  });
});
