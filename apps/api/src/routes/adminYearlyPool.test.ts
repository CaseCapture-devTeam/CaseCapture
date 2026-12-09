import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createTestContext } from '../test/helpers.js';
import { api, json, licenceOf, makeUser } from '../test/adminHelpers.js';
import { adminAuditLog, plans, quotaLedger, subscriptions } from '../db/schema.js';
import { DAY_MS, endAfterDays } from '../lib/billingMath.js';

/**
 * The owner console and the public catalogue for the yearly pool: the "yearly bonus cases" field of a plan, a year given from the console, "extend"
 * (days, never cases), and what the dentists table and the dentist's page show for a pool.
 */

const FEATURES = { formats: ['pptx', 'pdf'], watermark: false, branding: true, driveBackup: true, templates: false, maxDevices: 2, prioritySupport: false };
const newPlan = (over: Record<string, unknown> = {}) => ({ code: 'solo', nameEn: 'Solo', nameAr: 'منفرد', priceMonthly: 10_000, priceYearly: 100_000, casesPerMonth: 15, features: FEATURES, ...over });

async function setup() {
  const ctx = await createTestContext();
  const owner = await makeUser(ctx, 'owner');
  const dentist = await makeUser(ctx, 'user');
  return { ctx, owner, dentist };
}

const grant = (ctx: Awaited<ReturnType<typeof setup>>['ctx'], token: string, userId: string, body: Record<string, unknown>) =>
  api(ctx, token, `/v1/admin/users/${userId}/grant-plan`, { body: { planCode: 'basic', billing: 'yearly', days: 365, reason: 'prize', ...body } });

describe('plans: the yearly bonus cases field', () => {
  it('is created, listed, edited and shown in the public catalogue; a missing value is 0', async () => {
    const { ctx, owner } = await setup();
    const created = await api(ctx, owner.token, '/v1/admin/plans', { body: newPlan({ yearlyBonusCases: 20 }) });
    expect(created.status).toBe(201);
    expect((await json(created)).plan).toMatchObject({ code: 'solo', casesPerMonth: 15, yearlyBonusCases: 20 });

    const plain = await api(ctx, owner.token, '/v1/admin/plans', { body: newPlan({ code: 'plain' }) }); // an older console that does not send the field
    expect(plain.status).toBe(201);
    expect((await json(plain)).plan.yearlyBonusCases).toBe(0);

    const list = (await json(await api(ctx, owner.token, '/v1/admin/plans'))).plans;
    expect(list.find((p: any) => p.code === 'solo').yearlyBonusCases).toBe(20);
    expect(list.find((p: any) => p.code === 'basic').yearlyBonusCases).toBe(0); // every existing plan: no bonus

    const patched = await api(ctx, owner.token, '/v1/admin/plans/solo', { method: 'PATCH', body: { yearlyBonusCases: 40 } });
    expect(patched.status).toBe(200);
    expect((await json(patched)).plan).toMatchObject({ yearlyBonusCases: 40, casesPerMonth: 15, priceYearly: 100_000 });
    // An edit that does not mention the bonus (an older console) leaves it as it was.
    expect((await json(await api(ctx, owner.token, '/v1/admin/plans/solo', { method: 'PATCH', body: { priceMonthly: 12_000 } }))).plan.yearlyBonusCases).toBe(40);

    const catalogue = (await json(await ctx.app.request('/v1/plans'))).plans;
    expect(catalogue.find((p: any) => p.code === 'solo')).toMatchObject({ casesPerMonth: 15, yearlyBonusCases: 40, priceYearly: 100_000 });

    // The change is in the audit trail.
    const [audit] = (await ctx.db.select().from(adminAuditLog).where(eq(adminAuditLog.action, 'plan.update'))).filter((a) => a.targetId === 'solo' && (a.after as any).yearlyBonusCases === 40);
    expect((audit!.before as any).yearlyBonusCases).toBe(20);
    await ctx.close();
  });

  it('must be a whole number of cases from 0 to 100000', async () => {
    const { ctx, owner } = await setup();
    for (const bad of [-1, 100_001, 1.5, '20', null]) {
      const created = await api(ctx, owner.token, '/v1/admin/plans', { body: newPlan({ code: 'bad', yearlyBonusCases: bad }) });
      expect([String(bad), created.status]).toEqual([String(bad), 422]);
      expect((await json(created)).error.fields).toContainEqual({ path: 'yearlyBonusCases', code: 'cases_invalid' });
      expect([String(bad), (await api(ctx, owner.token, '/v1/admin/plans/basic', { method: 'PATCH', body: { yearlyBonusCases: bad } })).status]).toEqual([String(bad), 422]);
    }
    expect((await api(ctx, owner.token, '/v1/admin/plans/basic', { method: 'PATCH', body: { yearlyBonusCases: 0 } })).status).toBe(200);
    expect((await api(ctx, owner.token, '/v1/admin/plans/basic', { method: 'PATCH', body: { yearlyBonusCases: 100_000 } })).status).toBe(200);
    expect((await ctx.db.select().from(plans).where(eq(plans.code, 'basic')))[0]!.yearlyBonusCases).toBe(100_000);
    await ctx.close();
  });
});

describe('a year given from the console is a pool too', () => {
  it('a whole year on a limited plan gives the pool (cases x 12 + the bonus) as it is at that moment, and a later plan edit does not change it', async () => {
    const { ctx, owner, dentist } = await setup();
    await api(ctx, owner.token, '/v1/admin/plans/basic', { method: 'PATCH', body: { casesPerMonth: 15, yearlyBonusCases: 20 } });
    const res = await grant(ctx, owner.token, dentist.id, {});
    expect(res.status).toBe(201);
    const granted = await json(res);
    expect(granted).toMatchObject({ status: 'active', poolCases: 200 });
    const [sub] = await ctx.db.select().from(subscriptions).where(eq(subscriptions.userId, dentist.id));
    expect(sub).toMatchObject({ source: 'admin', billing: 'yearly', poolCases: 200, pricePaid: 0 });
    expect((await licenceOf(ctx, dentist.token)).quota).toMatchObject({ monthlyLimit: 200, period: 'year', periodEnd: Date.parse(granted.endsAt) });
    const [audit] = (await ctx.db.select().from(adminAuditLog).where(eq(adminAuditLog.action, 'user.grant_plan'))).filter((a) => a.targetId === dentist.id);
    expect((audit!.after as any).poolCases).toBe(200);

    await api(ctx, owner.token, '/v1/admin/plans/basic', { method: 'PATCH', body: { yearlyBonusCases: 90 } });
    expect((await licenceOf(ctx, dentist.token)).quota.monthlyLimit).toBe(200);
    await ctx.close();
  });

  it('only EXACTLY a year on a LIMITED plan: a monthly grant, a shorter or a longer "yearly" grant and an unlimited plan keep the monthly way', async () => {
    const { ctx, owner } = await setup();
    const pooled = async (body: Record<string, unknown>) => {
      const d = await makeUser(ctx, 'user');
      const res = await grant(ctx, owner.token, d.id, body);
      expect(res.status).toBe(201);
      return (await json(res)).poolCases;
    };
    expect(await pooled({})).toBe(240); // Basic: 20 x 12, no bonus
    // A longer gift (a year and some days, two years) keeps the monthly resets as before pools: one year's pool would give fewer cases than 24 months of monthly cases.
    expect(await pooled({ days: 400 })).toBeNull();
    expect(await pooled({ days: 730 })).toBeNull();
    expect(await pooled({ days: 366 })).toBeNull();
    expect(await pooled({ billing: 'monthly', days: 30 })).toBeNull();
    expect(await pooled({ billing: 'yearly', days: 30 })).toBeNull(); // a short gift is not a year
    expect(await pooled({ billing: 'yearly', days: 364 })).toBeNull();
    expect(await pooled({ planCode: 'pro' })).toBeNull(); // unlimited stays unlimited

    // A two-year gift therefore behaves as it always did: the plan's cases every month (no pool, a monthly window), for the whole two years.
    const twoYears = await makeUser(ctx, 'user');
    expect((await grant(ctx, owner.token, twoYears.id, { days: 730 })).status).toBe(201);
    const card = await licenceOf(ctx, twoYears.token);
    expect(card.quota).toMatchObject({ monthlyLimit: 20, period: 'month' });
    expect(card.subscriptionEnd).toBe(endAfterDays(ctx.now(), 730)); // 730 calendar days at the same clock time, not 730 x 24 h
    await ctx.close();
  });

  it('a year granted behind the current plan (queued) keeps its pool and uses it when it starts', async () => {
    const { ctx, owner, dentist } = await setup();
    await grant(ctx, owner.token, dentist.id, { billing: 'monthly', days: 30 });
    const queued = await json(await grant(ctx, owner.token, dentist.id, { queue: true }));
    expect(queued).toMatchObject({ status: 'scheduled', poolCases: 240 });
    ctx.advance(31 * DAY_MS);
    expect((await licenceOf(ctx, dentist.token)).quota).toMatchObject({ monthlyLimit: 240, period: 'year', usedThisPeriod: 0 });
    await ctx.close();
  });

  it('"extend" adds days, never cases: the pool keeps its size and simply lasts longer', async () => {
    const { ctx, owner, dentist } = await setup();
    const granted = await json(await grant(ctx, owner.token, dentist.id, {}));
    const before = await licenceOf(ctx, dentist.token);
    const res = await api(ctx, owner.token, `/v1/admin/users/${dentist.id}/extend`, { body: { days: 10, reason: 'goodwill' } });
    expect(res.status).toBe(200);
    expect(await json(res)).toMatchObject({ poolCases: 240, endsAt: new Date(endAfterDays(Date.parse(granted.endsAt), 10)).toISOString() });
    const after = await licenceOf(ctx, dentist.token);
    expect(after.quota.monthlyLimit).toBe(before.quota.monthlyLimit);
    expect(after.quota.periodEnd).toBe(endAfterDays(before.quota.periodEnd, 10));
    expect(after.subscriptionEnd).toBe(endAfterDays(before.subscriptionEnd as number, 10));
    const [audit] = (await ctx.db.select().from(adminAuditLog).where(eq(adminAuditLog.action, 'user.extend_subscription'))).filter((a) => a.targetId === dentist.id);
    expect(audit!.data).toMatchObject({ days: 10, poolCases: 240 });
    await ctx.close();
  });
});

describe('what the console shows for a pool', () => {
  it('the dentist\'s page: the quota is a year (period "year"), the subscription carries its pool', async () => {
    const { ctx, owner, dentist } = await setup();
    await grant(ctx, owner.token, dentist.id, {});
    const detail = await json(await api(ctx, owner.token, `/v1/admin/users/${dentist.id}`));
    expect(detail.quota).toMatchObject({ monthlyLimit: 240, usedThisPeriod: 0, period: 'year' });
    expect(detail.subscriptions.current).toMatchObject({ billing: 'yearly', poolCases: 240, source: 'admin' });
    const monthly = await makeUser(ctx, 'user');
    await grant(ctx, owner.token, monthly.id, { billing: 'monthly', days: 30 });
    const other = await json(await api(ctx, owner.token, `/v1/admin/users/${monthly.id}`));
    expect(other.quota).toMatchObject({ monthlyLimit: 20, period: 'month' });
    expect(other.subscriptions.current.poolCases).toBeNull();
    await ctx.close();
  });

  it('the dentists table counts a pool\'s cases over the WHOLE year, and a monthly plan\'s only in the current month', async () => {
    const { ctx, owner, dentist } = await setup();
    const monthly = await makeUser(ctx, 'user');
    await grant(ctx, owner.token, dentist.id, {}); // a year, pool
    await grant(ctx, owner.token, monthly.id, { billing: 'monthly', days: 365 }); // a 365-day plan that resets monthly
    ctx.advance(DAY_MS);
    const spend = async (userId: string, n: number) => {
      for (let i = 0; i < n; i++) await ctx.db.insert(quotaLedger).values({ userId, caseUuid: randomUUID(), eventId: randomUUID(), source: 'plan', countedAt: new Date(ctx.now() - 1000 + i), cycle: 1, reason: 'first' });
    };
    await spend(dentist.id, 3);
    await spend(monthly.id, 3);
    ctx.advance(65 * DAY_MS); // two month boundaries later
    await spend(dentist.id, 2);
    await spend(monthly.id, 2);
    ctx.advance(1000);
    const rows = (await json(await api(ctx, owner.token, '/v1/admin/users?role=user'))).items;
    expect(rows.find((r: any) => r.id === dentist.id)).toMatchObject({ casesUsedThisPeriod: 5, planCode: 'basic', billing: 'yearly' });
    expect(rows.find((r: any) => r.id === monthly.id)).toMatchObject({ casesUsedThisPeriod: 2, planCode: 'basic' });
    // and the detail page agrees with the table
    expect((await json(await api(ctx, owner.token, `/v1/admin/users/${dentist.id}`))).quota.usedThisPeriod).toBe(5);
    expect((await json(await api(ctx, owner.token, `/v1/admin/users/${monthly.id}`))).quota.usedThisPeriod).toBe(2);
    await ctx.close();
  });
});

describe('the support assistant', () => {
  it('"cases left" for a pool talks about the year, not a month', async () => {
    const { ctx, owner, dentist } = await setup();
    await grant(ctx, owner.token, dentist.id, {});
    const res = await api(ctx, dentist.token, '/v1/support/quick', { body: { id: 'cases_left', lang: 'en', clientId: randomUUID() } });
    expect(res.status).toBe(200);
    const body = (await json(res)).messages[1].body as string;
    expect(body).toMatch(/Your Basic plan: 240 of 240 cases left for the year\. Use them any time until/);
    expect(body).not.toContain('this month');
    await ctx.close();
  });
});
