import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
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
    expect([ent.periodStart, ent.periodEnd]).toEqual([start, Date.UTC(2027, 1, 28, 10, 0, 0)]);
    // Feb 28 noon: the window has rolled over to Feb 28 - Mar 31 (not Mar 28).
    ent = await getEntitlement(ctx.db, userId, Date.UTC(2027, 1, 28, 12, 0, 0));
    expect([ent.periodStart, ent.periodEnd]).toEqual([Date.UTC(2027, 1, 28, 10, 0, 0), Date.UTC(2027, 2, 31, 10, 0, 0)]);
    // April 30 (30 days): Mar 31 - Apr 30.
    ent = await getEntitlement(ctx.db, userId, Date.UTC(2027, 3, 30, 10, 0, 1));
    expect([ent.periodStart, ent.periodEnd]).toEqual([Date.UTC(2027, 3, 30, 10, 0, 0), Date.UTC(2027, 4, 31, 10, 0, 0)]);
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
