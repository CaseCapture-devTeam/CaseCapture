import { eq } from 'drizzle-orm';
import { plans, subscriptions } from '../db/schema.js';
import { DAY_MS } from '../lib/billingMath.js';
import type { TestContext } from './helpers.js';

/** Put a dentist on a plan (by its code) for the next 29 days: the dentist then holds that plan's number of live share links (Basic 5, Pro 15; any other paid plan counts like Basic). */
export async function subscribeTo(ctx: TestContext, userId: string, code: string): Promise<void> {
  const [plan] = await ctx.db.select().from(plans).where(eq(plans.code, code));
  if (!plan) throw new Error(`no plan ${code} in this catalogue`);
  await ctx.db.insert(subscriptions).values({ userId, planId: plan.id, billing: 'monthly', status: 'active', startsAt: new Date(ctx.now() - DAY_MS), endsAt: new Date(ctx.now() + 29 * DAY_MS), pricePaid: 30_000 });
}
