import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { wallToUtc } from '@casecapture/shared';
import { createTestContext, type TestContext } from '../test/helpers.js';
import { plans, subscriptions, users } from '../db/schema.js';
import { DAY_MS } from '../lib/billingMath.js';
import { getEntitlement } from './entitlement.js';
import { getCurrentSubscription, getQueuedSubscriptions } from './subscriptions.js';

async function setup(ctx: TestContext) {
  const [user] = await ctx.db.insert(users).values({ name: 'Dr Test', email: 't@example.com', phone: '+201000000001', passwordHash: 'x' }).returning();
  const [basic] = await ctx.db.select().from(plans).where(eq(plans.code, 'basic'));
  return { userId: user!.id, basicId: basic!.id };
}

function sub(userId: string, planId: string, startsAt: number, endsAt: number, status = 'active') {
  return { userId, planId, billing: 'monthly', status, startsAt: new Date(startsAt), endsAt: new Date(endsAt), pricePaid: 30_000 };
}

describe('getEntitlement with subscriptions', () => {
  it('is the trial when there is no subscription', async () => {
    const ctx = await createTestContext();
    const { userId } = await setup(ctx);
    const ent = await getEntitlement(ctx.db, userId, ctx.now());
    expect(ent).toMatchObject({ isTrial: true, plan: { id: 'trial', billing: null }, monthlyLimit: null, subscriptionEnd: null, trialLimit: 3 });
    await ctx.close();
  });

  it('follows the plan: code, English name, billing, features, monthly limit and end', async () => {
    const ctx = await createTestContext();
    const { userId, basicId } = await setup(ctx);
    const now = ctx.now();
    await ctx.db.insert(subscriptions).values(sub(userId, basicId, now - DAY_MS, now + 29 * DAY_MS));
    const ent = await getEntitlement(ctx.db, userId, now);
    expect(ent).toMatchObject({
      isTrial: false,
      plan: { id: 'basic', name: 'Basic', billing: 'monthly' },
      monthlyLimit: 20,
      subscriptionEnd: now + 29 * DAY_MS,
      trialLimit: 3,
    });
    expect(ent.features).toEqual({ formats: ['pptx', 'pdf', 'html'], watermark: false, branding: true, driveBackup: false, templates: true });
    await ctx.close();
  });

  it('the monthly window is the monthly anniversary of the subscription start, clamped at month ends (Jan 31 -> Feb 28 -> Mar 31)', async () => {
    const ctx = await createTestContext();
    const { userId, basicId } = await setup(ctx);
    const start = Date.UTC(2027, 0, 31, 10, 0, 0);
    await ctx.db.insert(subscriptions).values(sub(userId, basicId, start, start + 365 * DAY_MS));

    // Late January: first window Jan 31 - Feb 28.
    let ent = await getEntitlement(ctx.db, userId, Date.UTC(2027, 1, 15));
    const noon = (m: number, d: number) => wallToUtc(2027, m, d, 12, 0, 0, 0, 'Africa/Cairo'); // the start (10:00 UTC in January) is noon in Cairo; every anniversary is noon in Cairo, summer time included
    expect([ent.periodStart, ent.periodEnd]).toEqual([start, noon(2, 28)]);
    // Feb 28 noon: the window has rolled over to Feb 28 - Mar 31 (not Mar 28).
    ent = await getEntitlement(ctx.db, userId, Date.UTC(2027, 1, 28, 12, 0, 0));
    expect([ent.periodStart, ent.periodEnd]).toEqual([noon(2, 28), noon(3, 31)]);
    // April 30 (30 days): Mar 31 - Apr 30.
    ent = await getEntitlement(ctx.db, userId, Date.UTC(2027, 3, 30, 10, 0, 1));
    expect([ent.periodStart, ent.periodEnd]).toEqual([noon(4, 30), noon(5, 31)]);
    await ctx.close();
  });

  it('a queued subscription becomes the active one once time reaches its start, and finished ones are marked expired', async () => {
    const ctx = await createTestContext();
    const { userId, basicId } = await setup(ctx);
    const now = ctx.now();
    await ctx.db.insert(subscriptions).values([
      sub(userId, basicId, now - 10 * DAY_MS, now + 20 * DAY_MS, 'active'),
      sub(userId, basicId, now + 20 * DAY_MS, now + 50 * DAY_MS, 'scheduled'),
    ]);
    expect((await getQueuedSubscriptions(ctx.db, userId, now)).map((q) => q.sub.status)).toEqual(['scheduled']);

    ctx.setNow(now + 25 * DAY_MS);
    const current = await getCurrentSubscription(ctx.db, userId, ctx.now());
    expect(current?.sub.startsAt.getTime()).toBe(now + 20 * DAY_MS);
    const rows = await ctx.db.select().from(subscriptions).where(eq(subscriptions.userId, userId));
    expect(rows.map((r) => r.status).sort()).toEqual(['active', 'expired']);

    ctx.setNow(now + 60 * DAY_MS);
    expect(await getCurrentSubscription(ctx.db, userId, ctx.now())).toBeUndefined();
    expect((await getEntitlement(ctx.db, userId, ctx.now())).isTrial).toBe(true);
    await ctx.close();
  });

  it('a yearly POOL is one window for the whole subscription: the pool is the limit, the period is a year, and no month ever resets it', async () => {
    const ctx = await createTestContext();
    const { userId, basicId } = await setup(ctx);
    const start = Date.UTC(2027, 0, 31, 10, 0, 0);
    await ctx.db.insert(subscriptions).values({ ...sub(userId, basicId, start, start + 365 * DAY_MS), billing: 'yearly', poolCases: 240 });
    for (const now of [start, Date.UTC(2027, 1, 15), Date.UTC(2027, 1, 28, 12), Date.UTC(2027, 8, 1), start + 364 * DAY_MS]) {
      const ent = await getEntitlement(ctx.db, userId, now);
      expect(ent).toMatchObject({ isTrial: false, monthlyLimit: 240, period: 'year', periodStart: start, periodEnd: start + 365 * DAY_MS, subscriptionEnd: start + 365 * DAY_MS });
      expect(ent.plan).toEqual({ id: 'basic', name: 'Basic', billing: 'yearly' });
    }
    await ctx.close();
  });

  it('a yearly subscription WITHOUT a pool (made before pools existed) keeps the monthly windows and the plan\'s monthly cases', async () => {
    const ctx = await createTestContext();
    const { userId, basicId } = await setup(ctx);
    const start = Date.UTC(2027, 0, 31, 10, 0, 0);
    await ctx.db.insert(subscriptions).values({ ...sub(userId, basicId, start, start + 365 * DAY_MS), billing: 'yearly' });
    const ent = await getEntitlement(ctx.db, userId, Date.UTC(2027, 1, 15));
    expect(ent).toMatchObject({ monthlyLimit: 20, period: 'month', periodStart: start, periodEnd: Date.UTC(2027, 1, 28, 10, 0, 0), subscriptionEnd: start + 365 * DAY_MS });
    await ctx.close();
  });

  it('an unlimited plan is unlimited whatever pool the row carries (the owner made the plan unlimited later)', async () => {
    const ctx = await createTestContext();
    const { userId, basicId } = await setup(ctx);
    await ctx.db.update(plans).set({ casesPerMonth: null }).where(eq(plans.id, basicId));
    const start = ctx.now() - DAY_MS;
    await ctx.db.insert(subscriptions).values({ ...sub(userId, basicId, start, start + 365 * DAY_MS), billing: 'yearly', poolCases: 240 });
    expect(await getEntitlement(ctx.db, userId, ctx.now())).toMatchObject({ monthlyLimit: null, period: 'month' });
    await ctx.close();
  });

  it('the trial reads as a month with no limit of its own', async () => {
    const ctx = await createTestContext();
    const { userId } = await setup(ctx);
    expect(await getEntitlement(ctx.db, userId, ctx.now())).toMatchObject({ isTrial: true, period: 'month', monthlyLimit: null });
    await ctx.close();
  });

  it('cancelled and not-yet-started subscriptions are never in force', async () => {
    const ctx = await createTestContext();
    const { userId, basicId } = await setup(ctx);
    const now = ctx.now();
    await ctx.db.insert(subscriptions).values([
      sub(userId, basicId, now - 5 * DAY_MS, now + 25 * DAY_MS, 'cancelled'),
      sub(userId, basicId, now + 25 * DAY_MS, now + 55 * DAY_MS, 'scheduled'),
    ]);
    expect(await getCurrentSubscription(ctx.db, userId, now)).toBeUndefined();
    await ctx.close();
  });
});
