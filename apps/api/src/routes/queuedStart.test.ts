import { randomUUID } from 'node:crypto';
import { asc, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { DEFAULT_ENGAGEMENT_SETTINGS } from '@casecapture/shared';
import { createTestContext, type TestContext } from '../test/helpers.js';
import { api, json, licenceOf, makeUser, submitPlanRequest, type TestUser } from '../test/adminHelpers.js';
import { adminAuditLog, appSettings, bonusCredits, notifications, plans, quotaLedger, subscriptions, users, walletLedger } from '../db/schema.js';
import { DAY_MS, endAfterDays } from '../lib/billingMath.js';
import { verifyLicence } from '@casecapture/shared';
import { extendSubscription } from '../services/adminUserActions.js';
import { approveRequest } from '../services/billing.js';
import { chargeOnline } from '../services/onlineCharge.js';
import { syncBalanceStmt } from '../services/quota.js';

/**
 * A renewal that is already PAID and waiting in the queue starts the moment the current plan's cases run out - this month's cases of a monthly plan,
 * or a whole yearly pool - instead of waiting for the period to end. The charge (POST /v1/charges) that takes the plan's LAST case starts it in the same
 * request (the licence card of the answer already shows the fresh allowance); a charge that finds the plan already used up with a renewal waiting starts
 * it too and is taken from the NEW subscription (source 'plan'), never from an extra pack or the wallet. The renewal starts a millisecond after the last
 * case the old plan counted (that case does not count again in the renewal). Same "used up" definition as the early renewal at approval.
 * Basic is given 3 cases a month (a pool of 3 x 12 + 1 = 37) here.
 */

const LIMIT = 3;
const POOL = LIMIT * 12 + 1;

async function setup(opts: { limit?: number | null; bonus?: number } = {}) {
  const ctx = await createTestContext();
  await ctx.db.update(plans).set({ casesPerMonth: opts.limit === undefined ? LIMIT : opts.limit, yearlyBonusCases: opts.bonus ?? 1 }).where(eq(plans.code, 'basic'));
  // Loyalty gifts would put credits in the wallet at 25 and 100 cases: these tests are about the plan, so levels are off.
  await ctx.db.insert(appSettings).values({ key: 'engagement', value: { ...DEFAULT_ENGAGEMENT_SETTINGS, levels: { ...DEFAULT_ENGAGEMENT_SETTINGS.levels, enabled: false } } });
  const owner = await makeUser(ctx, 'owner');
  const dentist = await makeUser(ctx, 'user');
  return { ctx, owner, dentist };
}

const approve = (ctx: TestContext, token: string, id: string) => api(ctx, token, `/v1/admin/payment-requests/${id}/approve`, { method: 'POST' });
const charge = (ctx: TestContext, token: string, caseRef = randomUUID()) => api(ctx, token, '/v1/charges', { body: { caseRef, cycle: 1, reason: 'first' } });
const iso = (ms: number) => new Date(ms).toISOString();

/** Pay and approve a plan (it starts now when the dentist has nothing, otherwise it queues behind what they have). */
async function pay(ctx: TestContext, owner: TestUser, dentist: TestUser, billing: string, planCode = 'basic') {
  const req = await submitPlanRequest(ctx, dentist.token, planCode, billing);
  expect((await approve(ctx, owner.token, req.id)).status).toBe(200);
  return req;
}

/** `n` plan cases in the ledger just before now. */
async function fill(ctx: TestContext, userId: string, n: number) {
  const rows = Array.from({ length: n }, (_, i) => ({ userId, caseUuid: randomUUID(), eventId: randomUUID(), source: 'plan', countedAt: new Date(ctx.now() - 1000 + i), cycle: 1, reason: 'first' }));
  for (let i = 0; i < rows.length; i += 50) await ctx.db.insert(quotaLedger).values(rows.slice(i, i + 50));
}

async function credit(ctx: TestContext, userId: string, amount: number) {
  await ctx.db.insert(walletLedger).values({ userId, kind: 'topup', amount, createdAt: new Date(ctx.now()) });
  await syncBalanceStmt(ctx.db, userId);
}

const subsOf = (ctx: TestContext, userId: string) => ctx.db.select().from(subscriptions).where(eq(subscriptions.userId, userId)).orderBy(asc(subscriptions.startsAt));
const walletOf = async (ctx: TestContext, userId: string) => (await ctx.db.select({ b: users.walletBalance }).from(users).where(eq(users.id, userId)))[0]!.b;
const startedNotices = async (ctx: TestContext, userId: string) => (await ctx.db.select().from(notifications).where(eq(notifications.userId, userId))).filter((n) => (n.data as any).startedFromQueue === true);
const startedAudits = async (ctx: TestContext) => ctx.db.select().from(adminAuditLog).where(eq(adminAuditLog.action, 'subscription.queued_started'));

/** Never two subscriptions in force, and the live ones follow each other without a gap or an overlap. */
async function expectOneInForceAndChained(ctx: TestContext, userId: string) {
  const now = ctx.now();
  const subs = await subsOf(ctx, userId);
  const live = subs.filter((s) => s.status === 'active' || s.status === 'scheduled');
  expect(live.filter((s) => s.startsAt.getTime() <= now && s.endsAt.getTime() > now).length).toBeLessThanOrEqual(1);
  for (let i = 1; i < live.length; i++) expect(live[i]!.startsAt.getTime()).toBe(live[i - 1]!.endsAt.getTime());
  return subs;
}

describe('a paid renewal starts when the monthly cases run out', () => {
  it('the charge that takes the last plan case starts it, the next ones are taken from it (not from the pack or the wallet), and the queue behind it moves up', async () => {
    const { ctx, owner, dentist } = await setup();
    await ctx.db.insert(bonusCredits).values({ userId: dentist.id, cases: 5, source: 'pack:test', createdAt: new Date(ctx.now()) });
    await credit(ctx, dentist.id, 5_000);
    const first = ctx.now();
    await pay(ctx, owner, dentist, 'monthly'); // days 0-30
    await pay(ctx, owner, dentist, 'monthly'); // queued 30-60
    await pay(ctx, owner, dentist, 'monthly'); // queued 60-90
    expect((await subsOf(ctx, dentist.id)).map((s) => s.status)).toEqual(['active', 'scheduled', 'scheduled']);

    // With cases left the queue simply waits.
    ctx.advance(5 * DAY_MS);
    for (let i = 0; i < LIMIT - 1; i++) expect(await json(await charge(ctx, dentist.token))).toMatchObject({ source: 'plan' });
    expect((await subsOf(ctx, dentist.id)).map((s) => s.status)).toEqual(['active', 'scheduled', 'scheduled']);
    expect(await startedAudits(ctx)).toHaveLength(0);

    // The next case is the plan's LAST: it is charged to the plan and starts the renewal in the same request.
    ctx.advance(1000);
    const lastCaseAt = ctx.now();
    const promotedAt = lastCaseAt + 1; // the renewal starts after the case that finished the old plan, so that case does not count again in it
    const res = await charge(ctx, dentist.token);
    expect(res.status).toBe(200);
    const answer = await json(res);
    expect(answer).toMatchObject({ source: 'plan', charged: 0, alreadyCharged: false });

    const subs = await subsOf(ctx, dentist.id);
    expect(subs.map((s) => s.status)).toEqual(['cancelled', 'active', 'scheduled']);
    expect(subs[0]).toMatchObject({ endedReason: 'renewed_early' });
    expect(subs[0]!.startsAt.getTime()).toBe(first);
    expect(subs[0]!.endsAt.getTime()).toBe(promotedAt);
    expect(subs[1]!.startsAt.getTime()).toBe(promotedAt);
    expect(subs[1]!.endsAt.getTime()).toBe(endAfterDays(promotedAt, 30));
    expect(subs[2]!.startsAt.getTime()).toBe(endAfterDays(promotedAt, 30));
    expect(subs[2]!.endsAt.getTime()).toBe(endAfterDays(promotedAt, 60));
    await expectOneInForceAndChained(ctx, dentist.id);

    // The licence card in the answer already shows the renewal: a full month, nothing used (the case that finished the old month is not counted again).
    const card = await verifyLicence(answer.licence, ctx.config.LICENCE_PUBLIC_JWK!);
    expect(card.quota).toMatchObject({ monthlyLimit: LIMIT, usedThisPeriod: 0, periodStart: promotedAt, bonusRemaining: 5, period: 'month' });
    expect(card.subscriptionEnd).toBe(endAfterDays(promotedAt, 30));

    // A moment later the same is true of every other way of asking, and the next case is the renewal's first.
    ctx.advance(1000);
    const licence = await licenceOf(ctx, dentist.token);
    expect(licence.quota).toMatchObject({ monthlyLimit: LIMIT, usedThisPeriod: 0, periodStart: promotedAt, bonusRemaining: 5, period: 'month' });
    const view = await json(await api(ctx, dentist.token, '/v1/subscription'));
    expect(view.current).toMatchObject({ status: 'active', startsAt: iso(promotedAt) });
    expect(view.scheduled).toHaveLength(1);
    expect(view.history[0]).toMatchObject({ status: 'cancelled', endedReason: 'renewed_early' });
    expect(await json(await charge(ctx, dentist.token))).toMatchObject({ source: 'plan', charged: 0 });
    expect((await licenceOf(ctx, dentist.token)).quota).toMatchObject({ usedThisPeriod: 1 });

    // The pack cases and the wallet were not touched, and every case went to the plan.
    expect(await walletOf(ctx, dentist.id)).toBe(5_000);
    const rows = await ctx.db.select().from(quotaLedger).where(eq(quotaLedger.userId, dentist.id)).orderBy(asc(quotaLedger.countedAt));
    expect(rows.map((r) => r.source)).toEqual(Array(LIMIT + 1).fill('plan'));
    expect(rows.every((r) => r.charged === 0)).toBe(true);
    expect(await ctx.db.select().from(walletLedger).where(eq(walletLedger.userId, dentist.id))).toHaveLength(1);

    // An audit row (done by the system, no staff actor) and a notice tell what happened.
    const [audit] = await startedAudits(ctx);
    expect(audit).toMatchObject({ actorId: null, targetType: 'subscription', targetId: subs[1]!.id });
    expect(audit!.data).toMatchObject({ userId: dentist.id, reason: 'cases_used_up', replacedSubscriptionId: subs[0]!.id, billing: 'monthly', poolCases: null });
    const [notice] = await startedNotices(ctx, dentist.id);
    expect(notice).toMatchObject({ type: 'payment_approved' });
    expect(notice!.data).toMatchObject({ kind: 'plan', scheduled: false, renewedEarly: true, startedFromQueue: true, startsAt: iso(promotedAt), endsAt: iso(endAfterDays(promotedAt, 30)), monthlyCases: LIMIT, poolCases: null,
      // The notice says WHY it started now and when it was paid (the moment the approved renewal was written), so it cannot read like a renewal nobody paid for.
      startedBecause: 'cases_used_up', paidAt: iso(subs[1]!.createdAt.getTime()) });

    // The renewal's own cases work, and when its last case is charged the next renewal starts the same way.
    for (let i = 0; i < LIMIT - 2; i++) expect(await json(await charge(ctx, dentist.token))).toMatchObject({ source: 'plan' });
    ctx.advance(1000);
    expect(await json(await charge(ctx, dentist.token))).toMatchObject({ source: 'plan' });
    ctx.advance(1000);
    expect((await subsOf(ctx, dentist.id)).map((s) => s.status)).toEqual(['cancelled', 'cancelled', 'active']);
    expect(await startedAudits(ctx)).toHaveLength(2);
    expect(await walletOf(ctx, dentist.id)).toBe(5_000);
    await expectOneInForceAndChained(ctx, dentist.id);
    await ctx.close();
  });

  it('a charge that finds the plan ALREADY used up (cases counted another way) starts it too and is taken from it, not from the pack or the wallet', async () => {
    const { ctx, owner, dentist } = await setup();
    await ctx.db.insert(bonusCredits).values({ userId: dentist.id, cases: 5, source: 'pack:test', createdAt: new Date(ctx.now()) });
    await credit(ctx, dentist.id, 5_000);
    await pay(ctx, owner, dentist, 'monthly');
    await pay(ctx, owner, dentist, 'monthly');
    await pay(ctx, owner, dentist, 'monthly');
    ctx.advance(5 * DAY_MS);
    await fill(ctx, dentist.id, LIMIT);
    ctx.advance(1000);
    const promotedAt = ctx.now();
    expect(await json(await charge(ctx, dentist.token))).toMatchObject({ source: 'plan', charged: 0 });
    const subs = await subsOf(ctx, dentist.id);
    expect(subs.map((s) => s.status)).toEqual(['cancelled', 'active', 'scheduled']);
    expect(subs[1]!.startsAt.getTime()).toBe(promotedAt);
    expect(subs[2]!.startsAt.getTime()).toBe(endAfterDays(promotedAt, 30));
    expect(await walletOf(ctx, dentist.id)).toBe(5_000);
    ctx.advance(1000);
    expect((await licenceOf(ctx, dentist.token)).quota).toMatchObject({ usedThisPeriod: 1, bonusRemaining: 5 });
    await expectOneInForceAndChained(ctx, dentist.id);
    await ctx.close();
  });

  it('asking again for a case that was already charged never starts anything', async () => {
    const { ctx, owner, dentist } = await setup();
    await pay(ctx, owner, dentist, 'monthly');
    await pay(ctx, owner, dentist, 'monthly');
    ctx.advance(DAY_MS);
    await fill(ctx, dentist.id, LIMIT);
    ctx.advance(1000);
    const caseRef = randomUUID();
    expect((await json(await charge(ctx, dentist.token, caseRef))).alreadyCharged).toBe(false);
    expect(await startedAudits(ctx)).toHaveLength(1);
    // A retry of the same case: a repeat, nothing is taken, nothing more starts.
    expect(await json(await charge(ctx, dentist.token, caseRef))).toMatchObject({ source: 'plan', alreadyCharged: true });
    expect(await startedAudits(ctx)).toHaveLength(1);
    expect(await ctx.db.select().from(quotaLedger).where(eq(quotaLedger.userId, dentist.id))).toHaveLength(LIMIT + 1);
    await ctx.close();
  });

  it('a renewal the owner queued (given, not paid) starts the same way, with a notice that has no payment request', async () => {
    const { ctx, owner, dentist } = await setup();
    await pay(ctx, owner, dentist, 'monthly');
    const granted = await api(ctx, owner.token, `/v1/admin/users/${dentist.id}/grant-plan`, { body: { planCode: 'basic', billing: 'monthly', days: 30, reason: 'Loyalty', queue: true } });
    expect(granted.status).toBe(201);
    ctx.advance(DAY_MS);
    await fill(ctx, dentist.id, LIMIT);
    ctx.advance(1000);
    expect(await json(await charge(ctx, dentist.token))).toMatchObject({ source: 'plan' });
    expect((await subsOf(ctx, dentist.id)).map((s) => [s.status, s.source])).toEqual([
      ['cancelled', 'payment'],
      ['active', 'admin'],
    ]);
    const [notice] = await startedNotices(ctx, dentist.id);
    expect((notice!.data as any).requestId).toBeUndefined();
    await ctx.close();
  });
});

describe('a paid renewal starts when a yearly pool runs out', () => {
  it('pool used up: the next charge starts the queued year with its own fresh pool, and the queue behind it moves up', async () => {
    const { ctx, owner, dentist } = await setup();
    await credit(ctx, dentist.id, 5_000);
    const first = ctx.now();
    await pay(ctx, owner, dentist, 'yearly'); // the year: pool 37
    await pay(ctx, owner, dentist, 'yearly'); // queued behind it, with its own pool
    await pay(ctx, owner, dentist, 'monthly'); // queued behind that
    const yearEnd = endAfterDays(first, 365);
    expect((await subsOf(ctx, dentist.id)).map((s) => [s.status, s.poolCases])).toEqual([
      ['active', POOL],
      ['scheduled', POOL],
      ['scheduled', null],
    ]);

    ctx.advance(40 * DAY_MS);
    await fill(ctx, dentist.id, POOL - 2);
    ctx.advance(1000);
    // Two cases left: the next one leaves one, still the old year, still queued.
    expect(await json(await charge(ctx, dentist.token))).toMatchObject({ source: 'plan' });
    expect((await subsOf(ctx, dentist.id)).map((s) => s.status)).toEqual(['active', 'scheduled', 'scheduled']);

    // The last pool case starts the queued year in the same request.
    ctx.advance(1000);
    const promotedAt = ctx.now() + 1;
    const res = await charge(ctx, dentist.token);
    expect(res.status).toBe(200);
    const answer = await json(res);
    expect(answer).toMatchObject({ source: 'plan', charged: 0 });
    expect((await verifyLicence(answer.licence, ctx.config.LICENCE_PUBLIC_JWK!)).quota).toMatchObject({ monthlyLimit: POOL, usedThisPeriod: 0, period: 'year', periodStart: promotedAt });
    ctx.advance(1000);
    expect(await json(await charge(ctx, dentist.token))).toMatchObject({ source: 'plan', charged: 0 });

    const subs = await subsOf(ctx, dentist.id);
    expect(subs.map((s) => [s.status, s.endedReason])).toEqual([
      ['cancelled', 'renewed_early'],
      ['active', null],
      ['scheduled', null],
    ]);
    expect(subs[0]!.endsAt.getTime()).toBe(promotedAt);
    expect(subs[1]).toMatchObject({ billing: 'yearly', poolCases: POOL }); // its pool snapshot is kept
    expect(subs[1]!.startsAt.getTime()).toBe(promotedAt);
    expect(subs[1]!.endsAt.getTime()).toBe(endAfterDays(promotedAt, 365));
    expect(subs[1]!.endsAt.getTime()).toBeLessThan(yearEnd + 366 * DAY_MS);
    expect(subs[2]!.startsAt.getTime()).toBe(endAfterDays(promotedAt, 365));
    expect(subs[2]!.endsAt.getTime()).toBe(endAfterDays(endAfterDays(promotedAt, 365), 30));
    await expectOneInForceAndChained(ctx, dentist.id);

    const licence = await licenceOf(ctx, dentist.token);
    expect(licence.quota).toMatchObject({ monthlyLimit: POOL, usedThisPeriod: 1, period: 'year', periodStart: promotedAt, periodEnd: endAfterDays(promotedAt, 365) });
    expect(await walletOf(ctx, dentist.id)).toBe(5_000);
    const [notice] = await startedNotices(ctx, dentist.id);
    expect(notice!.data).toMatchObject({ billing: 'yearly', renewedEarly: true, poolCases: POOL, startedFromQueue: true, startedBecause: 'cases_used_up', paidAt: iso(subs[1]!.createdAt.getTime()), monthlyCases: LIMIT });
    const [audit] = await startedAudits(ctx);
    expect(audit!.data).toMatchObject({ poolCases: POOL, reason: 'cases_used_up' });
    await ctx.close();
  });
});

describe('when a queued renewal does NOT start early', () => {
  it('nothing is queued: the charge is exactly what it was (the wallet pays, or it is refused)', async () => {
    const { ctx, owner, dentist } = await setup();
    await pay(ctx, owner, dentist, 'monthly');
    ctx.advance(DAY_MS);
    await fill(ctx, dentist.id, LIMIT);
    ctx.advance(1000);
    expect((await charge(ctx, dentist.token)).status).toBe(402);
    await credit(ctx, dentist.id, 5_000);
    expect(await json(await charge(ctx, dentist.token))).toMatchObject({ source: 'wallet', charged: 500 });
    expect(await startedAudits(ctx)).toHaveLength(0);
    expect((await subsOf(ctx, dentist.id)).map((s) => s.status)).toEqual(['active']);
    await ctx.close();
  });

  it('an unlimited plan can never run out: its queued renewal waits for its date', async () => {
    const { ctx, owner, dentist } = await setup();
    await pay(ctx, owner, dentist, 'monthly', 'pro');
    await pay(ctx, owner, dentist, 'monthly', 'pro');
    ctx.advance(DAY_MS);
    for (let i = 0; i < 6; i++) expect(await json(await charge(ctx, dentist.token))).toMatchObject({ source: 'plan' });
    expect((await subsOf(ctx, dentist.id)).map((s) => s.status)).toEqual(['active', 'scheduled']);
    expect(await startedAudits(ctx)).toHaveLength(0);
    await ctx.close();
  });

  it('a yearly subscription from before pools (it holds paid months) keeps its renewal queued even with the month\'s cases used up', async () => {
    const { ctx, owner, dentist } = await setup();
    const [basic] = await ctx.db.select().from(plans).where(eq(plans.code, 'basic'));
    const start = ctx.now();
    await ctx.db.insert(subscriptions).values({ userId: dentist.id, planId: basic!.id, billing: 'yearly', status: 'active', startsAt: new Date(start), endsAt: new Date(endAfterDays(start, 365)), pricePaid: 300_000 });
    await pay(ctx, owner, dentist, 'monthly'); // queued at the end of the year
    await credit(ctx, dentist.id, 5_000);
    ctx.advance(DAY_MS);
    await fill(ctx, dentist.id, LIMIT);
    ctx.advance(1000);
    expect(await json(await charge(ctx, dentist.token))).toMatchObject({ source: 'wallet' });
    expect((await subsOf(ctx, dentist.id)).map((s) => s.status)).toEqual(['active', 'scheduled']);
    expect(await startedAudits(ctx)).toHaveLength(0);
    await ctx.close();
  });

  it('a plan with extra days still to come (a fresh allowance month is coming anyway) keeps its renewal queued', async () => {
    const { ctx, owner, dentist } = await setup();
    const [basic] = await ctx.db.select().from(plans).where(eq(plans.code, 'basic'));
    const start = ctx.now();
    await ctx.db.insert(subscriptions).values({ userId: dentist.id, planId: basic!.id, billing: 'monthly', status: 'active', startsAt: new Date(start), endsAt: new Date(start + 40 * DAY_MS), pricePaid: 30_000, extraDays: 10 });
    await pay(ctx, owner, dentist, 'monthly');
    await credit(ctx, dentist.id, 5_000);
    ctx.advance(DAY_MS);
    await fill(ctx, dentist.id, LIMIT);
    ctx.advance(1000);
    expect(await json(await charge(ctx, dentist.token))).toMatchObject({ source: 'wallet' });
    expect((await subsOf(ctx, dentist.id)).map((s) => s.status)).toEqual(['active', 'scheduled']);
    await ctx.close();
  });

  it('the free trial has nothing to renew: unchanged', async () => {
    const { ctx, dentist } = await setup();
    expect(await json(await charge(ctx, dentist.token))).toMatchObject({ source: 'trial' });
    await ctx.close();
  });
});

describe('starting a queued renewal is race-safe', () => {
  async function exhaustedWithQueue(queued = 2) {
    const { ctx, owner, dentist } = await setup();
    await credit(ctx, dentist.id, 50_000); // a funded wallet: any case that falls to it instead of the new plan is a bug
    await pay(ctx, owner, dentist, 'monthly');
    for (let i = 0; i < queued; i++) await pay(ctx, owner, dentist, 'monthly');
    ctx.advance(DAY_MS);
    await fill(ctx, dentist.id, LIMIT);
    ctx.advance(1000);
    return { ctx, owner, dentist, promotedAt: ctx.now() };
  }
  const planRowsSince = async (ctx: TestContext, userId: string, at: number) =>
    (await ctx.db.select().from(quotaLedger).where(eq(quotaLedger.userId, userId))).filter((r) => r.countedAt.getTime() >= at);

  it('several charges at the same moment: exactly one renewal starts, every case is charged once from the plan, none from the wallet', async () => {
    const { ctx, dentist, promotedAt } = await exhaustedWithQueue();
    // The new month holds 3 cases and two charges leave one: only one renewal starts.
    const results = await Promise.all([1, 2].map(() => charge(ctx, dentist.token)));
    expect(results.map((r) => r.status)).toEqual([200, 200]);
    expect((await Promise.all(results.map((r) => json(r)))).map((b) => b.source)).toEqual(['plan', 'plan']);
    expect(await startedAudits(ctx)).toHaveLength(1);
    expect(await startedNotices(ctx, dentist.id)).toHaveLength(1);
    ctx.advance(1000);
    const subs = await expectOneInForceAndChained(ctx, dentist.id);
    expect(subs.map((s) => s.status)).toEqual(['cancelled', 'active', 'scheduled']);
    const fresh = await planRowsSince(ctx, dentist.id, promotedAt);
    expect(fresh).toHaveLength(2);
    expect(fresh.every((r) => r.source === 'plan' && r.charged === 0)).toBe(true);
    expect(await walletOf(ctx, dentist.id)).toBe(50_000);
    expect((await licenceOf(ctx, dentist.token)).quota).toMatchObject({ usedThisPeriod: 2, monthlyLimit: LIMIT });
    await ctx.close();
  });

  it('as many charges at the same moment as the renewal holds: each one is charged from the plan, and the last of them starts the next renewal', async () => {
    const { ctx, dentist } = await exhaustedWithQueue();
    // 3 charges use the whole new month (and its last case starts the next renewal).
    const results = await Promise.all([1, 2, 3].map(() => charge(ctx, dentist.token)));
    expect(results.map((r) => r.status)).toEqual([200, 200, 200]);
    expect((await Promise.all(results.map((r) => json(r)))).map((b) => b.source)).toEqual(['plan', 'plan', 'plan']);
    expect(await startedAudits(ctx)).toHaveLength(2);
    ctx.advance(1000);
    const subs = await expectOneInForceAndChained(ctx, dentist.id);
    expect(subs.map((s) => s.status)).toEqual(['cancelled', 'cancelled', 'active']);
    expect(await walletOf(ctx, dentist.id)).toBe(50_000);
    expect((await licenceOf(ctx, dentist.token)).quota).toMatchObject({ usedThisPeriod: 0, monthlyLimit: LIMIT });
    await ctx.close();
  });

  it('a charge and the approval of another renewal at the same moment: one subscription in force, nothing lost, the wallet untouched', async () => {
    const { ctx, owner, dentist, promotedAt } = await exhaustedWithQueue(1);
    const request = await submitPlanRequest(ctx, dentist.token, 'basic', 'monthly');
    const [c, a] = await Promise.all([charge(ctx, dentist.token), approve(ctx, owner.token, request.id)]);
    expect(c.status).toBe(200);
    expect(a.status).toBe(200);
    expect((await json(c)).source).toBe('plan');
    await expectOneInForceAndChained(ctx, dentist.id);
    const subs = await subsOf(ctx, dentist.id);
    // The old subscription is over, and all three paid renewals are still there (none lost, none started twice).
    expect(subs.filter((s) => s.status === 'cancelled')).toHaveLength(1);
    expect(subs.filter((s) => s.status === 'active')).toHaveLength(1);
    expect(subs.filter((s) => s.status === 'scheduled')).toHaveLength(1);
    expect(subs).toHaveLength(3);
    expect(await planRowsSince(ctx, dentist.id, promotedAt)).toHaveLength(1);
    expect(await walletOf(ctx, dentist.id)).toBe(50_000);
    await ctx.close();
  });

  for (const action of ['extend', 'cancel', 'grant'] as const) {
    it(`a charge and a console "${action}" at the same moment: one subscription in force, the case is charged once, never from the wallet`, async () => {
      const { ctx, owner, dentist, promotedAt } = await exhaustedWithQueue(1);
      const current = (await subsOf(ctx, dentist.id))[0]!;
      const console = () =>
        action === 'extend'
          ? api(ctx, owner.token, `/v1/admin/users/${dentist.id}/extend`, { body: { days: 5, reason: 'goodwill' } })
          : action === 'cancel'
            ? api(ctx, owner.token, `/v1/admin/subscriptions/${current.id}/cancel`, { body: { reason: 'refund' } })
            : api(ctx, owner.token, `/v1/admin/users/${dentist.id}/grant-plan`, { body: { planCode: 'basic', billing: 'monthly', days: 30, reason: 'gift' } });
      const [c, k] = await Promise.all([charge(ctx, dentist.token), console()]);
      expect(c.status).toBe(200);
      expect([200, 201, 409]).toContain(k.status); // a cancel of a subscription that was just replaced is refused with a clear 409, never a crash
      const body = await json(c);
      expect(['plan', 'trial']).toContain(body.source); // after a cancel the dentist can be back on the free trial
      await expectOneInForceAndChained(ctx, dentist.id);
      expect(await planRowsSince(ctx, dentist.id, promotedAt)).toHaveLength(1);
      expect(await walletOf(ctx, dentist.id)).toBe(50_000);
      await ctx.close();
    });
  }

  /**
   * The charge in the middle of the flow, with a competing change landing at an exact moment: the database is wrapped so that right before its
   * `onBatch`-th write batch (1 = the charge that finds the renewal waiting and writes nothing, 2 = the batch that starts the renewal) `compete` runs.
   */
  async function chargeWithCompetitor(ctx: TestContext, userId: string, onBatch: number, compete: () => Promise<void>) {
    let batches = 0;
    const db = new Proxy(ctx.db, {
      get(target, prop) {
        if (prop === 'batch') {
          return async (items: unknown) => {
            batches += 1;
            if (batches === onBatch) await compete();
            return (target.batch as (i: unknown) => Promise<unknown>).call(target, items);
          };
        }
        const value = Reflect.get(target, prop);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    const result = await chargeOnline(db, userId, { caseRef: randomUUID(), cycle: 1, reason: 'first' }, ctx.now());
    return { result, batches };
  }

  it('a console action lands between the read and the start of the renewal: the start is rolled back, decided again from the new state, and still never skips the plan', async () => {
    const { ctx, owner, dentist, promotedAt } = await exhaustedWithQueue(2);
    const { result, batches } = await chargeWithCompetitor(ctx, dentist.id, 2, async () => {
      await extendSubscription(ctx.db, { actorId: owner.id, now: ctx.now() }, dentist.id, 2, 'goodwill');
    });
    expect(result).toMatchObject({ ok: true, source: 'plan', charged: 0 });
    expect(batches).toBeGreaterThanOrEqual(4); // the deferred charge, the start that tripped its guard, then the start and the charge again
    const subs = await expectOneInForceAndChained(ctx, dentist.id);
    expect(subs.map((s) => s.status)).toEqual(['cancelled', 'active', 'scheduled']);
    expect(await startedAudits(ctx)).toHaveLength(1);
    expect((await planRowsSince(ctx, dentist.id, promotedAt)).map((r) => r.source)).toEqual(['plan']);
    expect(await walletOf(ctx, dentist.id)).toBe(50_000);
    await ctx.close();
  });

  it('another approval lands between the read and the start: the approval wins, the start is rolled back, and the case is charged from what the approval started', async () => {
    const { ctx, owner, dentist, promotedAt } = await exhaustedWithQueue(1);
    const request = await submitPlanRequest(ctx, dentist.token, 'basic', 'monthly');
    const { result } = await chargeWithCompetitor(ctx, dentist.id, 2, async () => {
      await approveRequest({ db: ctx.db, mailer: ctx.mailer, config: ctx.config, now: ctx.now, storage: ctx.storage }, { actorId: owner.id, now: ctx.now() }, request.id);
    });
    expect(result).toMatchObject({ ok: true, source: 'plan' });
    // The approval renewed early (the cases were used up), so the paid request started now, and the earlier queued renewal was moved behind it.
    expect(await startedAudits(ctx)).toHaveLength(0);
    const subs = await expectOneInForceAndChained(ctx, dentist.id);
    expect(subs.map((s) => s.status)).toEqual(['cancelled', 'active', 'scheduled']);
    expect(subs[1]!.sourceRequestId).toBe(request.id);
    expect((await planRowsSince(ctx, dentist.id, promotedAt)).map((r) => r.source)).toEqual(['plan']);
    expect(await walletOf(ctx, dentist.id)).toBe(50_000);
    await ctx.close();
  });

  it('another charge starts the renewal between our read and our start: ours is rolled back and charged from the renewal the other one started', async () => {
    const { ctx, dentist, promotedAt } = await exhaustedWithQueue(2);
    const { result } = await chargeWithCompetitor(ctx, dentist.id, 2, async () => {
      const other = await chargeOnline(ctx.db, dentist.id, { caseRef: randomUUID(), cycle: 1, reason: 'first' }, ctx.now());
      expect(other).toMatchObject({ ok: true, source: 'plan' });
    });
    expect(result).toMatchObject({ ok: true, source: 'plan' });
    expect(await startedAudits(ctx)).toHaveLength(1); // one renewal started, not two
    const subs = await expectOneInForceAndChained(ctx, dentist.id);
    expect(subs.map((s) => s.status)).toEqual(['cancelled', 'active', 'scheduled']);
    expect((await planRowsSince(ctx, dentist.id, promotedAt)).map((r) => r.source)).toEqual(['plan', 'plan']);
    expect(await walletOf(ctx, dentist.id)).toBe(50_000);
    await ctx.close();
  });

  it('the owner raises the monthly cases between the read and the start: the dentist is no longer out of cases, so the renewal keeps waiting', async () => {
    const { ctx, dentist, promotedAt } = await exhaustedWithQueue(1);
    const { result } = await chargeWithCompetitor(ctx, dentist.id, 2, async () => {
      await ctx.db.update(plans).set({ casesPerMonth: 10, updatedAt: new Date(ctx.now() + 5) }).where(eq(plans.code, 'basic'));
    });
    expect(result).toMatchObject({ ok: true, source: 'plan' });
    expect(await startedAudits(ctx)).toHaveLength(0);
    expect((await subsOf(ctx, dentist.id)).map((s) => s.status)).toEqual(['active', 'scheduled']);
    expect((await planRowsSince(ctx, dentist.id, promotedAt)).map((r) => r.source)).toEqual(['plan']);
    await ctx.close();
  });

  it('the renewal is cancelled between the read and the start: nothing is started and the case is charged as the new state says', async () => {
    const { ctx, owner, dentist } = await exhaustedWithQueue(1);
    const queued = (await subsOf(ctx, dentist.id))[1]!;
    const { result } = await chargeWithCompetitor(ctx, dentist.id, 2, async () => {
      expect((await api(ctx, owner.token, `/v1/admin/subscriptions/${queued.id}/cancel`, { body: { reason: 'refunded' } })).status).toBe(200);
    });
    // Nothing is waiting any more: the plan is used up, so the wallet pays - exactly as for any dentist without a queued renewal.
    expect(result).toMatchObject({ ok: true, source: 'wallet' });
    expect(await startedAudits(ctx)).toHaveLength(0);
    expect((await subsOf(ctx, dentist.id)).map((s) => s.status)).toEqual(['active', 'cancelled']);
    await ctx.close();
  });

  it('the renewal starts from the data as it is NOW: a console change just before the start (the plan limit raised) means there is nothing to start', async () => {
    const { ctx, owner, dentist } = await exhaustedWithQueue(1);
    // The owner raises the plan's cases: the dentist is no longer out of cases, so the charge simply uses the plan and the renewal keeps waiting.
    expect((await api(ctx, owner.token, '/v1/admin/plans/basic', { method: 'PATCH', body: { casesPerMonth: 10 } })).status).toBe(200);
    expect(await json(await charge(ctx, dentist.token))).toMatchObject({ source: 'plan' });
    expect((await subsOf(ctx, dentist.id)).map((s) => s.status)).toEqual(['active', 'scheduled']);
    expect(await startedAudits(ctx)).toHaveLength(0);
    await ctx.close();
  });
});
