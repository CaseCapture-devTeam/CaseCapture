import { randomUUID } from 'node:crypto';
import { asc, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { DEFAULT_ENGAGEMENT_SETTINGS } from '@casecapture/shared';
import { createTestContext, type TestContext } from '../test/helpers.js';
import { api, json, licenceOf, makeUser, submitPlanRequest, type TestUser } from '../test/adminHelpers.js';
import { adminAuditLog, appSettings, bonusCredits, notifications, paymentRequests, plans, quotaLedger, subscriptions, walletLedger } from '../db/schema.js';
import { DAY_MS, extraDaysFor, endAfterDays } from '../lib/billingMath.js';
import { approveRequest } from '../services/billing.js';
import { syncBalanceStmt } from '../services/quota.js';

/**
 * The yearly pool: a YEARLY subscription on a limited plan gives the year's cases as ONE pool = cases per month x 12 + the plan's yearly bonus cases,
 * usable at any speed, with no monthly reset and no carry-over. Pool size is fixed when the dentist asks for it. Subscriptions bought before pools
 * existed (no pool) keep their monthly resets.
 * Basic is given 2 cases a month and a bonus of 1 here, so a pool is 25 cases and "used up" takes 25 charges.
 */

const LIMIT = 2;
const BONUS = 1;
const POOL = LIMIT * 12 + BONUS; // 25

async function setup(opts: { limit?: number | null; bonus?: number } = {}) {
  const ctx = await createTestContext();
  await ctx.db
    .update(plans)
    .set({ casesPerMonth: opts.limit === undefined ? LIMIT : opts.limit, yearlyBonusCases: opts.bonus ?? BONUS })
    .where(eq(plans.code, 'basic'));
  // Loyalty gifts would put credits in the wallet at 25 and 100 cases: these tests are about the plan, so levels are off.
  await ctx.db.insert(appSettings).values({ key: 'engagement', value: { ...DEFAULT_ENGAGEMENT_SETTINGS, levels: { ...DEFAULT_ENGAGEMENT_SETTINGS.levels, enabled: false } } });
  const owner = await makeUser(ctx, 'owner');
  const dentist = await makeUser(ctx, 'user');
  return { ctx, owner, dentist };
}

const approve = (ctx: TestContext, token: string, id: string) => api(ctx, token, `/v1/admin/payment-requests/${id}/approve`, { method: 'POST' });
const charge = (ctx: TestContext, token: string) => api(ctx, token, '/v1/charges', { body: { caseRef: randomUUID(), cycle: 1, reason: 'first' } });
const overview = async (ctx: TestContext, token: string) => json(await api(ctx, token, '/v1/subscription'));
const iso = (ms: number) => new Date(ms).toISOString();

/** Pay and approve a plan right away (starts now). */
async function subscribe(ctx: TestContext, owner: TestUser, dentist: TestUser, billing = 'yearly', planCode = 'basic') {
  const req = await submitPlanRequest(ctx, dentist.token, planCode, billing);
  const startedAt = ctx.now();
  const res = await approve(ctx, owner.token, req.id);
  expect(res.status).toBe(200);
  return { requestId: req.id, startedAt };
}

/** Put `n` plan cases in the ledger just before now (what charges would have written). */
async function fill(ctx: TestContext, userId: string, n: number, source: 'plan' | 'bonus' | 'wallet' = 'plan') {
  const rows = Array.from({ length: n }, (_, i) => ({ userId, caseUuid: randomUUID(), eventId: randomUUID(), source, countedAt: new Date(ctx.now() - 1000 + i), cycle: 1, reason: 'first' }));
  for (let i = 0; i < rows.length; i += 50) await ctx.db.insert(quotaLedger).values(rows.slice(i, i + 50));
}

async function credit(ctx: TestContext, userId: string, amount: number) {
  await ctx.db.insert(walletLedger).values({ userId, kind: 'topup', amount, createdAt: new Date(ctx.now()) });
  await syncBalanceStmt(ctx.db, userId);
}

const subsOf = (ctx: TestContext, userId: string) => ctx.db.select().from(subscriptions).where(eq(subscriptions.userId, userId)).orderBy(asc(subscriptions.startsAt));

describe('a yearly payment becomes one pool', () => {
  it('the preview promises it, the approval writes it, and the licence, the usage page, the notice, the audit row and the email all carry it', async () => {
    const { ctx, owner, dentist } = await setup({ limit: 15, bonus: 20 }); // 15 x 12 + 20 = 200
    const { preview } = await json(await api(ctx, dentist.token, '/v1/payment-requests/preview', { body: { kind: 'plan', planCode: 'basic', billing: 'yearly' } }));
    expect(preview).toMatchObject({ poolCases: 200, scheduled: false, renewsNow: false, casesLeft: null });
    const request = await submitPlanRequest(ctx, dentist.token, 'basic', 'yearly');
    const saved = (await json(await api(ctx, dentist.token, '/v1/payment-requests'))).requests.find((r: any) => r.id === request.id);
    expect(saved.preview.poolCases).toBe(200);

    const startedAt = ctx.now();
    const res = await approve(ctx, owner.token, request.id);
    expect(res.status).toBe(200);
    expect((await json(res)).request.outcome).toMatchObject({ poolCases: 200 });
    const [sub] = await subsOf(ctx, dentist.id);
    expect(sub).toMatchObject({ billing: 'yearly', status: 'active', poolCases: 200 });

    const endsAt = endAfterDays(startedAt, 365);
    const view = await overview(ctx, dentist.token);
    expect(view.current).toMatchObject({ billing: 'yearly', poolCases: 200, startsAt: iso(startedAt), endsAt: iso(endsAt) });
    expect(view.usage).toMatchObject({ monthlyLimit: 200, usedThisPeriod: 0, period: 'year', periodStart: iso(startedAt), periodEnd: iso(endsAt) });
    const licence = await licenceOf(ctx, dentist.token);
    expect(licence.plan).toMatchObject({ id: 'basic', billing: 'yearly' });
    // The licence keeps its shape: the limit is the pool, the period is the whole subscription. Old apps read exactly these numbers.
    expect(licence.quota).toMatchObject({ isTrial: false, monthlyLimit: 200, usedThisPeriod: 0, period: 'year', periodStart: startedAt, periodEnd: endsAt });
    expect(licence.subscriptionEnd).toBe(endsAt);

    const [audit] = (await ctx.db.select().from(adminAuditLog).where(eq(adminAuditLog.action, 'payment_request.approve'))).filter((a) => a.targetId === request.id);
    expect(audit!.data).toMatchObject({ poolCases: 200, scheduled: false });
    const [notice] = (await ctx.db.select().from(notifications).where(eq(notifications.userId, dentist.id))).filter((n) => n.type === 'payment_approved');
    expect(notice!.data).toMatchObject({ kind: 'plan', billing: 'yearly', poolCases: 200, monthlyCases: 15 });
    const mail = ctx.mailer.lastTo(dentist.email)!;
    expect(mail.text).toContain('200 cases for the whole year, to use any time');
    expect(mail.text).toContain('Unused cases end with the year');
    expect(mail.text).toContain('للسنة كلها');
    await ctx.close();
  });

  it('a monthly payment gets no pool, and neither does an unlimited plan paid yearly', async () => {
    const { ctx, owner, dentist } = await setup({ limit: 15, bonus: 20 });
    const other = await makeUser(ctx, 'user');
    expect(((await json(await api(ctx, dentist.token, '/v1/payment-requests/preview', { body: { kind: 'plan', planCode: 'basic', billing: 'monthly' } }))).preview).poolCases).toBeNull();
    await subscribe(ctx, owner, dentist, 'monthly');
    const [monthly] = await subsOf(ctx, dentist.id);
    expect(monthly!.poolCases).toBeNull();
    expect((await overview(ctx, dentist.token)).usage).toMatchObject({ monthlyLimit: 15, period: 'month' });

    // Pro is unlimited: a year of it is unlimited, not a pool.
    expect(((await json(await api(ctx, other.token, '/v1/payment-requests/preview', { body: { kind: 'plan', planCode: 'pro', billing: 'yearly' } }))).preview).poolCases).toBeNull();
    await subscribe(ctx, owner, other, 'yearly', 'pro');
    const [unlimited] = await subsOf(ctx, other.id);
    expect(unlimited).toMatchObject({ billing: 'yearly', poolCases: null });
    const licence = await licenceOf(ctx, other.token);
    expect(licence.quota).toMatchObject({ monthlyLimit: null, period: 'month' });
    await ctx.close();
  });

  it('a yearly bonus of 0 is a pool of exactly 12 months of cases', async () => {
    const { ctx, owner, dentist } = await setup({ limit: 15, bonus: 0 });
    await subscribe(ctx, owner, dentist);
    expect((await licenceOf(ctx, dentist.token)).quota).toMatchObject({ monthlyLimit: 180, period: 'year' });
    await ctx.close();
  });
});

describe('a yearly pool is used at any speed', () => {
  it('case 180 comes from the plan - after 100 in the first days and 79 more two months later - and case 181 comes from the wallet, or is refused', async () => {
    const { ctx, owner, dentist } = await setup({ limit: 15, bonus: 0 }); // 180
    const broke = await makeUser(ctx, 'user');
    await subscribe(ctx, owner, dentist);
    await subscribe(ctx, owner, broke);
    ctx.advance(2 * DAY_MS);
    await fill(ctx, dentist.id, 100); // far more than 15 in a month
    ctx.advance(45 * DAY_MS); // a monthly boundary has passed: a monthly plan would have reset to 0 used
    await fill(ctx, dentist.id, 79); // 179 used in all
    ctx.advance(1000);
    expect((await licenceOf(ctx, dentist.token)).quota).toMatchObject({ monthlyLimit: 180, usedThisPeriod: 179, period: 'year' });

    const c180 = await charge(ctx, dentist.token);
    expect(c180.status).toBe(200);
    expect(await json(c180)).toMatchObject({ source: 'plan', charged: 0 });
    expect((await licenceOf(ctx, dentist.token)).quota.usedThisPeriod).toBe(180);

    // Case 181 with credits in the wallet: the wallet pays (at today's price per case).
    await credit(ctx, dentist.id, 5_000);
    const c181 = await charge(ctx, dentist.token);
    expect(c181.status).toBe(200);
    expect(await json(c181)).toMatchObject({ source: 'wallet', charged: 500 });

    // Case 181 with nothing else: refused (never a free case).
    await fill(ctx, broke.id, 180);
    ctx.advance(1000);
    const refused = await charge(ctx, broke.token);
    expect(refused.status).toBe(402);
    expect((await json(refused)).error.code).toBe('no_allowance');
    await ctx.close();
  });

  it('cases spread over the year all count: nothing resets at month ends, and the usage page counts the whole year', async () => {
    const { ctx, owner, dentist } = await setup();
    await subscribe(ctx, owner, dentist);
    for (let month = 0; month < 6; month++) {
      ctx.advance(31 * DAY_MS);
      await fill(ctx, dentist.id, 3); // 3 a month: more than the 2 a month of the plan, well inside a pool of 25
    }
    ctx.advance(1000);
    expect((await overview(ctx, dentist.token)).usage).toMatchObject({ monthlyLimit: POOL, usedThisPeriod: 18, period: 'year' });
    // 7 cases are still left, whatever the month
    for (let i = 0; i < 7; i++) expect(await json(await charge(ctx, dentist.token))).toMatchObject({ source: 'plan' });
    expect((await charge(ctx, dentist.token)).status).toBe(402);
    await ctx.close();
  });

  it('extra-pack cases and the wallet come after the pool, never before it', async () => {
    const { ctx, owner, dentist } = await setup();
    await subscribe(ctx, owner, dentist);
    await ctx.db.insert(bonusCredits).values({ userId: dentist.id, cases: 2, source: 'pack:test', createdAt: new Date(ctx.now()) });
    await credit(ctx, dentist.id, 5_000);
    ctx.advance(DAY_MS);
    await fill(ctx, dentist.id, POOL - 1);
    ctx.advance(1000);
    const sources: string[] = [];
    for (let i = 0; i < 4; i++) sources.push((await json(await charge(ctx, dentist.token))).source);
    expect(sources).toEqual(['plan', 'bonus', 'bonus', 'wallet']);
    await ctx.close();
  });
});

describe('unused pool cases end with the year', () => {
  it('when the year ends the queued renewal starts with a fresh pool: nothing is carried over', async () => {
    const { ctx, owner, dentist } = await setup();
    const first = await subscribe(ctx, owner, dentist);
    const yearEnd = endAfterDays(first.startedAt, 365);
    ctx.advance(10 * DAY_MS);
    await fill(ctx, dentist.id, 5); // 20 of 25 left
    await subscribe(ctx, owner, dentist); // a renewal: cases are left, so it is queued behind this year
    expect((await subsOf(ctx, dentist.id)).map((s) => s.status)).toEqual(['active', 'scheduled']);
    ctx.setNow(yearEnd + 60_000);
    const view = await overview(ctx, dentist.token);
    expect(view.current).toMatchObject({ startsAt: iso(yearEnd), poolCases: POOL });
    expect(view.usage).toMatchObject({ monthlyLimit: POOL, usedThisPeriod: 0, period: 'year', periodStart: iso(yearEnd) });
    await ctx.close();
  });

  it('with nothing queued the pool simply ends with the subscription: the dentist is back on the trial', async () => {
    const { ctx, owner, dentist } = await setup();
    const first = await subscribe(ctx, owner, dentist);
    ctx.setNow(endAfterDays(first.startedAt, 365) + 60_000);
    expect((await licenceOf(ctx, dentist.token)).quota).toMatchObject({ isTrial: true, monthlyLimit: null, period: 'month' });
    await ctx.close();
  });
});

describe('the pool is fixed when the dentist asks', () => {
  it('a console edit before the approval, or after it, never changes a year that was requested or paid', async () => {
    const { ctx, owner, dentist } = await setup({ limit: 15, bonus: 20 }); // 200
    const request = await submitPlanRequest(ctx, dentist.token, 'basic', 'yearly');
    // The owner edits the plan before approving: more cases a month, a bigger bonus.
    expect((await api(ctx, owner.token, '/v1/admin/plans/basic', { method: 'PATCH', body: { casesPerMonth: 20, yearlyBonusCases: 50 } })).status).toBe(200);
    // The queue and the dentist's list still promise what was asked.
    const queueRow = (await json(await api(ctx, owner.token, '/v1/admin/payment-requests?status=pending'))).items.find((r: any) => r.id === request.id);
    expect(queueRow.preview.poolCases).toBe(200);
    expect(queueRow.outcome.poolCases).toBe(200);
    expect((await approve(ctx, owner.token, request.id)).status).toBe(200);
    expect((await subsOf(ctx, dentist.id))[0]).toMatchObject({ poolCases: 200 });
    expect((await licenceOf(ctx, dentist.token)).quota.monthlyLimit).toBe(200);

    // Another edit after the approval: the running year does not move.
    expect((await api(ctx, owner.token, '/v1/admin/plans/basic', { method: 'PATCH', body: { yearlyBonusCases: 99 } })).status).toBe(200);
    expect((await licenceOf(ctx, dentist.token)).quota).toMatchObject({ monthlyLimit: 200, period: 'year' });
    // A NEW request promises the new pool.
    const { preview } = await json(await api(ctx, dentist.token, '/v1/payment-requests/preview', { body: { kind: 'plan', planCode: 'basic', billing: 'yearly' } }));
    expect(preview.poolCases).toBe(20 * 12 + 99);
    await ctx.close();
  });

  it('a request saved before pools existed has no promise: its pool is worked out from the plan at approval', async () => {
    const { ctx, owner, dentist } = await setup({ limit: 15, bonus: 20 });
    const request = await submitPlanRequest(ctx, dentist.token, 'basic', 'yearly');
    const [row] = await ctx.db.select().from(paymentRequests).where(eq(paymentRequests.id, request.id));
    const { poolCases: _gone, ...old } = row!.preview as Record<string, unknown>;
    void _gone;
    await ctx.db.update(paymentRequests).set({ preview: old }).where(eq(paymentRequests.id, request.id));
    await api(ctx, owner.token, '/v1/admin/plans/basic', { method: 'PATCH', body: { yearlyBonusCases: 30 } });
    expect((await approve(ctx, owner.token, request.id)).status).toBe(200);
    expect((await subsOf(ctx, dentist.id))[0]).toMatchObject({ poolCases: 15 * 12 + 30 });
    await ctx.close();
  });

  it('the owner editing the plan between the read and the write of the approval cannot change the pool: the batch starts again and the promised pool is kept', async () => {
    const { ctx, owner, dentist } = await setup({ limit: 15, bonus: 20 });
    const request = await submitPlanRequest(ctx, dentist.token, 'basic', 'yearly');
    let batches = 0;
    const approvedAt = ctx.now();
    const db = new Proxy(ctx.db, {
      get(target, prop) {
        if (prop === 'batch') {
          return async (items: unknown) => {
            batches += 1;
            if (batches === 1) await ctx.db.update(plans).set({ yearlyBonusCases: 99, updatedAt: new Date(approvedAt + 5) }).where(eq(plans.code, 'basic'));
            return (target.batch as (i: unknown) => Promise<unknown>).call(target, items);
          };
        }
        const value = Reflect.get(target, prop);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    const done = await approveRequest({ db, mailer: ctx.mailer, config: ctx.config, now: ctx.now, storage: ctx.storage }, { actorId: owner.id, now: approvedAt }, request.id);
    expect(batches).toBe(2); // the first batch tripped the plan guard and wrote nothing
    expect(done.outcome).toMatchObject({ poolCases: 200 });
    expect((await subsOf(ctx, dentist.id))[0]).toMatchObject({ poolCases: 200 });
    await ctx.close();
  });
});

describe('a yearly subscription from before pools existed keeps its monthly resets', () => {
  async function grandfathered() {
    const { ctx, owner, dentist } = await setup({ limit: 3, bonus: 50 });
    const [basic] = await ctx.db.select().from(plans).where(eq(plans.code, 'basic'));
    await ctx.db.insert(subscriptions).values({
      userId: dentist.id,
      planId: basic!.id,
      billing: 'yearly',
      status: 'active',
      startsAt: new Date(ctx.now()),
      endsAt: new Date(endAfterDays(ctx.now(), 365)),
      pricePaid: 300_000,
      // no pool: the way every yearly subscription looked before
    });
    return { ctx, owner, dentist, startedAt: ctx.now() };
  }

  it('3 cases a month, then the next month starts again from zero', async () => {
    const { ctx, dentist, startedAt } = await grandfathered();
    ctx.advance(DAY_MS);
    for (let i = 0; i < 3; i++) expect(await json(await charge(ctx, dentist.token))).toMatchObject({ source: 'plan' });
    expect((await charge(ctx, dentist.token)).status).toBe(402); // no pool of 86 behind it
    const licence = await licenceOf(ctx, dentist.token);
    expect(licence.quota).toMatchObject({ monthlyLimit: 3, usedThisPeriod: 3, period: 'month', periodStart: startedAt });
    expect(licence.quota.periodEnd).toBeLessThan(startedAt + 32 * DAY_MS);
    ctx.advance(31 * DAY_MS);
    expect(await json(await charge(ctx, dentist.token))).toMatchObject({ source: 'plan' });
    expect((await overview(ctx, dentist.token)).usage).toMatchObject({ monthlyLimit: 3, usedThisPeriod: 1, period: 'month' });
    await ctx.close();
  });

  it('with the month\'s cases used up a renewal is still queued, never started early (it holds paid months)', async () => {
    const { ctx, owner, dentist, startedAt } = await grandfathered();
    ctx.advance(DAY_MS);
    await fill(ctx, dentist.id, 3);
    ctx.advance(1000);
    const { preview } = await json(await api(ctx, dentist.token, '/v1/payment-requests/preview', { body: { kind: 'plan', planCode: 'basic', billing: 'yearly' } }));
    expect(preview).toMatchObject({ scheduled: true, renewsNow: false, casesLeft: null, startsAt: iso(endAfterDays(startedAt, 365)) });
    await subscribe(ctx, owner, dentist);
    expect((await subsOf(ctx, dentist.id)).map((s) => s.status)).toEqual(['active', 'scheduled']);
    await ctx.close();
  });
});

describe('early renewal with a pool', () => {
  it('pool used up: a renewal for a YEAR starts now, the old year ends then, and the new one has a fresh pool', async () => {
    const { ctx, owner, dentist } = await setup();
    const first = await subscribe(ctx, owner, dentist);
    ctx.advance(20 * DAY_MS);
    await fill(ctx, dentist.id, POOL);
    ctx.advance(1000);
    expect((await licenceOf(ctx, dentist.token)).quota).toMatchObject({ monthlyLimit: POOL, usedThisPeriod: POOL });
    expect((await charge(ctx, dentist.token)).status).toBe(402);

    const { preview } = await json(await api(ctx, dentist.token, '/v1/payment-requests/preview', { body: { kind: 'plan', planCode: 'basic', billing: 'yearly' } }));
    expect(preview).toMatchObject({ renewsNow: true, scheduled: false, poolCases: POOL, casesLeft: null, startsAt: iso(ctx.now()), endsAt: iso(endAfterDays(ctx.now(), 365)) });
    const request = await submitPlanRequest(ctx, dentist.token, 'basic', 'yearly');
    const pending = (await json(await api(ctx, owner.token, '/v1/admin/payment-requests?status=pending'))).items.find((r: any) => r.id === request.id);
    expect(pending.outcome).toMatchObject({ renewsNow: true, scheduled: false, poolCases: POOL });

    ctx.advance(2 * 60 * 60 * 1000);
    const approvedAt = ctx.now();
    const res = await approve(ctx, owner.token, request.id);
    expect(res.status).toBe(200);
    expect((await json(res)).request.outcome).toMatchObject({ renewsNow: true, scheduled: false, startsAt: iso(approvedAt), poolCases: POOL });

    const view = await overview(ctx, dentist.token);
    expect(view.current).toMatchObject({ status: 'active', billing: 'yearly', startsAt: iso(approvedAt), endsAt: iso(endAfterDays(approvedAt, 365)), poolCases: POOL });
    expect(view.scheduled).toEqual([]);
    expect(view.history).toHaveLength(1);
    expect(view.history[0]).toMatchObject({ status: 'cancelled', endedReason: 'renewed_early', startsAt: iso(first.startedAt), endsAt: iso(approvedAt), poolCases: POOL });
    expect(view.usage).toMatchObject({ monthlyLimit: POOL, usedThisPeriod: 0, period: 'year', periodStart: iso(approvedAt) });
    // The fresh pool really works, and only that many.
    for (let i = 0; i < POOL; i++) expect(await json(await charge(ctx, dentist.token))).toMatchObject({ source: 'plan' });
    expect((await charge(ctx, dentist.token)).status).toBe(402);

    const [notice] = (await ctx.db.select().from(notifications).where(eq(notifications.userId, dentist.id))).filter((n) => n.type === 'payment_approved' && (n.data as any).requestId === request.id);
    expect(notice!.data).toMatchObject({ kind: 'plan', renewedEarly: true, scheduled: false, poolCases: POOL, startsAt: iso(approvedAt) });
    const mail = ctx.mailer.lastTo(dentist.email)!;
    expect(mail.text).toContain(`${POOL} cases for the whole year`);
    expect(mail.text).toContain('Your previous cases were all used, so your new year starts now');
    await ctx.close();
  });

  it('pool used up: a renewal for a MONTH starts now too, as a normal monthly plan (no pool, monthly cases)', async () => {
    const { ctx, owner, dentist } = await setup();
    await subscribe(ctx, owner, dentist);
    ctx.advance(20 * DAY_MS);
    await fill(ctx, dentist.id, POOL);
    ctx.advance(1000);
    const { preview } = await json(await api(ctx, dentist.token, '/v1/payment-requests/preview', { body: { kind: 'plan', planCode: 'basic', billing: 'monthly' } }));
    expect(preview).toMatchObject({ renewsNow: true, scheduled: false, poolCases: null, endsAt: iso(endAfterDays(ctx.now(), 30)) });
    const approvedAt = ctx.now();
    await subscribe(ctx, owner, dentist, 'monthly');
    const [old, fresh] = await subsOf(ctx, dentist.id);
    expect(old).toMatchObject({ status: 'cancelled', endedReason: 'renewed_early' });
    expect(fresh).toMatchObject({ status: 'active', billing: 'monthly', poolCases: null });
    expect(fresh!.endsAt.getTime()).toBe(endAfterDays(approvedAt, 30));
    expect((await licenceOf(ctx, dentist.token)).quota).toMatchObject({ monthlyLimit: LIMIT, usedThisPeriod: 0, period: 'month' });
    expect(ctx.mailer.lastTo(dentist.email)!.text).toContain('Your previous cases were all used, so your new month starts now');
    await ctx.close();
  });

  it('pool with cases left: the renewal is queued to the end of the year, and the dentist is told how many cases are left', async () => {
    const { ctx, owner, dentist } = await setup();
    const first = await subscribe(ctx, owner, dentist);
    const yearEnd = endAfterDays(first.startedAt, 365);
    ctx.advance(10 * DAY_MS);
    await fill(ctx, dentist.id, 5);
    ctx.advance(1000);
    const request = await submitPlanRequest(ctx, dentist.token, 'basic', 'yearly');
    const row = (await json(await api(ctx, owner.token, '/v1/admin/payment-requests?status=pending'))).items.find((r: any) => r.id === request.id);
    expect(row.preview).toMatchObject({ scheduled: true, renewsNow: false, casesLeft: POOL - 5, poolCases: POOL, startsAt: iso(yearEnd) });
    expect(row.outcome).toMatchObject({ scheduled: true, renewsNow: false, casesLeft: POOL - 5, poolCases: POOL });

    expect((await approve(ctx, owner.token, request.id)).status).toBe(200);
    const view = await overview(ctx, dentist.token);
    expect(view.current).toMatchObject({ status: 'active', endsAt: iso(yearEnd), poolCases: POOL });
    expect(view.scheduled).toHaveLength(1);
    expect(view.scheduled[0]).toMatchObject({ status: 'scheduled', billing: 'yearly', startsAt: iso(yearEnd), endsAt: iso(endAfterDays(yearEnd, 365)), poolCases: POOL });
    expect(view.history).toEqual([]);
    const mail = ctx.mailer.lastTo(dentist.email)!;
    expect(mail.text).toContain('or as soon as the cases of your current plan are used up');
    expect(mail.text).toContain(`${POOL} cases for the whole year`);
    await ctx.close();
  });

  it('the dentist uses the LAST pool case between asking and approval: the real outcome wins (starts now) and nobody is rejected', async () => {
    const { ctx, owner, dentist } = await setup();
    await subscribe(ctx, owner, dentist);
    ctx.advance(10 * DAY_MS);
    await fill(ctx, dentist.id, POOL - 1);
    ctx.advance(1000);
    const request = await submitPlanRequest(ctx, dentist.token, 'basic', 'yearly');
    expect((await json(await api(ctx, dentist.token, '/v1/payment-requests'))).requests.find((r: any) => r.id === request.id).preview).toMatchObject({ scheduled: true, casesLeft: 1 });

    let batches = 0;
    const approvedAt = ctx.now();
    const db = new Proxy(ctx.db, {
      get(target, prop) {
        if (prop === 'batch') {
          return async (items: unknown) => {
            batches += 1;
            if (batches === 1) await ctx.db.insert(quotaLedger).values({ userId: dentist.id, caseUuid: randomUUID(), eventId: randomUUID(), source: 'plan', countedAt: new Date(approvedAt - 1), cycle: 1, reason: 'first' });
            return (target.batch as (i: unknown) => Promise<unknown>).call(target, items);
          };
        }
        const value = Reflect.get(target, prop);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    const done = await approveRequest({ db, mailer: ctx.mailer, config: ctx.config, now: ctx.now, storage: ctx.storage }, { actorId: owner.id, now: approvedAt }, request.id);
    expect(batches).toBe(2); // the first batch tripped its guard and wrote nothing; the second used the fresh count
    expect(done.outcome).toMatchObject({ renewsNow: true, scheduled: false, poolCases: POOL });
    expect((await subsOf(ctx, dentist.id)).map((s) => [s.status, s.endedReason])).toEqual([
      ['cancelled', 'renewed_early'],
      ['active', null],
    ]);
    await ctx.close();
  });

  it('a charge at the same moment as the approval: whichever goes first, the result is consistent (one subscription in force, no lost case)', async () => {
    const { ctx, owner, dentist } = await setup();
    await subscribe(ctx, owner, dentist);
    ctx.advance(10 * DAY_MS);
    await fill(ctx, dentist.id, POOL - 1);
    ctx.advance(1000);
    const request = await submitPlanRequest(ctx, dentist.token, 'basic', 'yearly');
    const [a, c] = await Promise.all([approve(ctx, owner.token, request.id), charge(ctx, dentist.token)]);
    expect(a.status).toBe(200);
    expect(c.status).toBe(200);
    // A renewal that starts right after a case was counted starts a millisecond after it (the case belongs to the plan before): look a moment later.
    ctx.advance(1000);
    const now = ctx.now();
    const subs = await subsOf(ctx, dentist.id);
    expect(subs.filter((s) => (s.status === 'active' || s.status === 'scheduled') && s.startsAt.getTime() <= now && s.endsAt.getTime() > now)).toHaveLength(1);
    expect(await ctx.db.select().from(quotaLedger).where(eq(quotaLedger.userId, dentist.id))).toHaveLength(POOL);
    // Either the charge came first (the pool was then used up, the approval renewed early) or the approval came first (the renewal was queued and the charge, which
    // took the pool's last case, started it at once): the old year is over and the paid renewal is the one running.
    expect(subs.map((s) => s.status)).toEqual(['cancelled', 'active']);
    expect(subs[0]!.endedReason).toBe('renewed_early');
    await ctx.close();
  });

  it('a subscription with all its cases used but a long tail of extra days is NOT stuck: its renewal is approved and queued (it used to be refused as "changed at the same moment")', async () => {
    const { ctx, owner, dentist } = await setup({ limit: 3 });
    const [basic] = await ctx.db.select().from(plans).where(eq(plans.code, 'basic'));
    const start = ctx.now();
    // A monthly plan upgraded with 10 extra days: 40 days in all, so a fresh allowance month is still to come after the first one.
    await ctx.db.insert(subscriptions).values({ userId: dentist.id, planId: basic!.id, billing: 'monthly', status: 'active', startsAt: new Date(start), endsAt: new Date(start + 40 * DAY_MS), pricePaid: 30_000, extraDays: 10 });
    ctx.advance(DAY_MS);
    await fill(ctx, dentist.id, 3);
    ctx.advance(1000);
    const request = await submitPlanRequest(ctx, dentist.token, 'basic', 'monthly');
    const res = await approve(ctx, owner.token, request.id);
    expect(res.status).toBe(200);
    expect((await json(res)).request.outcome).toMatchObject({ scheduled: true, renewsNow: false });
    expect((await subsOf(ctx, dentist.id)).map((s) => s.status)).toEqual(['active', 'scheduled']);
    await ctx.close();
  });
});

describe('upgrading out of a yearly pool: the old year is worth the smaller of the time left and the cases left', () => {
  async function onPoolWithPro() {
    const { ctx, owner, dentist } = await setup({ limit: 2, bonus: 0 }); // 24
    // Make Pro cheaper than a year of Basic would suggest is not needed: Pro is 600 EGP a month, Basic a year is 3000 EGP, so Pro is an upgrade.
    const first = await subscribe(ctx, owner, dentist);
    return { ctx, owner, dentist, first };
  }

  it('the whole pool spent early converts nothing: the upgrade is the new plan\'s own period only', async () => {
    const { ctx, owner, dentist } = await onPoolWithPro();
    ctx.advance(30 * DAY_MS);
    await fill(ctx, dentist.id, 24);
    ctx.advance(1000);
    const request = await submitPlanRequest(ctx, dentist.token, 'pro', 'monthly');
    const approvedAt = ctx.now();
    expect((await approve(ctx, owner.token, request.id)).status).toBe(200);
    const view = await overview(ctx, dentist.token);
    expect(view.current).toMatchObject({ planCode: 'pro', extraDays: 0, startsAt: iso(approvedAt), endsAt: iso(endAfterDays(approvedAt, 30)) });
    expect(view.history[0]).toMatchObject({ endedReason: 'upgraded', poolCases: 24 });
    await ctx.close();
  });

  it('a pool that is mostly unspent late in the year converts the (smaller) time left; one that is mostly spent converts the cases left', async () => {
    const { ctx, owner, dentist, first } = await onPoolWithPro();
    ctx.advance(300 * DAY_MS); // 65 of 365 days left
    const asked = ctx.now();
    const request = await submitPlanRequest(ctx, dentist.token, 'pro', 'monthly');
    expect((await approve(ctx, owner.token, request.id)).status).toBe(200);
    const upgraded = (await overview(ctx, dentist.token)).current;
    const byTime = extraDaysFor({ pricePaid: 300_000, startsAt: first.startedAt, endsAt: endAfterDays(first.startedAt, 365) }, 60_000, 'monthly', asked);
    expect(upgraded.extraDays).toBe(byTime); // time left (17.8%) is smaller than the cases left (100%)
    expect(byTime).toBeGreaterThan(0);
    await ctx.close();

    // The same dentist 10 days in, with 6 of 24 cases left (25%): the cases left decide, not the 97% of time left.
    const again = await onPoolWithPro();
    again.ctx.advance(10 * DAY_MS);
    await fill(again.ctx, again.dentist.id, 18);
    again.ctx.advance(1000);
    const asked2 = again.ctx.now();
    const request2 = await submitPlanRequest(again.ctx, again.dentist.token, 'pro', 'monthly');
    expect((await approve(again.ctx, again.owner.token, request2.id)).status).toBe(200);
    const byCases = extraDaysFor({ pricePaid: 300_000, startsAt: again.first.startedAt, endsAt: endAfterDays(again.first.startedAt, 365), pool: { cases: 24, left: 6 } }, 60_000, 'monthly', asked2);
    const byTime2 = extraDaysFor({ pricePaid: 300_000, startsAt: again.first.startedAt, endsAt: endAfterDays(again.first.startedAt, 365) }, 60_000, 'monthly', asked2);
    const got = (await overview(again.ctx, again.dentist.token)).current.extraDays;
    expect(got).toBe(byCases);
    expect(byCases).toBeLessThan(byTime2);
    await again.ctx.close();
  });
});
