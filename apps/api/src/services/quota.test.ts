import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createTestContext } from '../test/helpers.js';
import { eq } from 'drizzle-orm';
import { bonusCredits, quotaLedger, users } from '../db/schema.js';
import { monthlyPeriod } from '../lib/period.js';
import { chooseSource, recordCountedCase } from './quota.js';
import { getUsage } from './usage.js';
import { trialEntitlement, type Entitlement } from './entitlement.js';
import type { DbExecutor } from '../db/client.js';

const FEATURES = { formats: ['pptx', 'pdf', 'html'] as ('pptx' | 'pdf' | 'html')[], watermark: false, branding: true, driveBackup: false, templates: true };

function planEntitlement(now: number, monthlyLimit: number | null): Entitlement {
  const start = now - 3 * 24 * 3600 * 1000;
  const p = monthlyPeriod(start, now);
  return {
    isTrial: false,
    plan: { id: 'basic', name: 'Basic', billing: 'monthly' },
    features: FEATURES,
    monthlyLimit,
    periodStart: p.start,
    periodEnd: p.end,
    subscriptionEnd: p.end,
    trialLimit: 3,
  };
}

describe('chooseSource', () => {
  const plan = planEntitlement(Date.now(), 2);
  it('trial: always trial, overage once the limit is reached', () => {
    const t = trialEntitlement({ trialCases: 3, countRule: 'export', offlineGraceDays: 14, trialFeatures: FEATURES });
    expect(chooseSource(t, { trialUsed: 2, usedThisPeriod: 0, bonusRemaining: 0 })).toEqual({ source: 'trial', overage: false });
    expect(chooseSource(t, { trialUsed: 3, usedThisPeriod: 0, bonusRemaining: 0 })).toEqual({ source: 'trial', overage: true });
  });
  it('plan first, then bonus, then plan with overage', () => {
    expect(chooseSource(plan, { trialUsed: 0, usedThisPeriod: 1, bonusRemaining: 5 })).toEqual({ source: 'plan', overage: false });
    expect(chooseSource(plan, { trialUsed: 0, usedThisPeriod: 2, bonusRemaining: 5 })).toEqual({ source: 'bonus', overage: false });
    expect(chooseSource(plan, { trialUsed: 0, usedThisPeriod: 2, bonusRemaining: 0 })).toEqual({ source: 'plan', overage: true });
  });
  it('unlimited plans never overflow', () => {
    expect(chooseSource(planEntitlement(Date.now(), null), { trialUsed: 0, usedThisPeriod: 9999, bonusRemaining: 0 })).toEqual({ source: 'plan', overage: false });
  });
});

describe('recordCountedCase + getUsage on a plan', () => {
  it('consumes plan allowance, then bonus cases, then records overage; usage matches the ledger', async () => {
    const ctx = await createTestContext();
    const now = ctx.now();
    const [user] = await ctx.db
      .insert(users)
      .values({ name: 'Dr Test', email: 't@example.com', phone: '01000000000', passwordHash: 'x' })
      .returning();
    const userId = user!.id;
    await ctx.db.insert(bonusCredits).values({ userId, cases: 2, source: 'test' });
    const ent = planEntitlement(now, 2);
    const db = ctx.db as unknown as DbExecutor;

    const results: boolean[] = [];
    for (let i = 0; i < 6; i++) {
      results.push(await recordCountedCase(db, userId, { caseUuid: randomUUID(), eventId: randomUUID() }, ent, now));
    }
    expect(results.every(Boolean)).toBe(true);

    const usage = await getUsage(ctx.db, userId, ent);
    expect(usage).toEqual({ trialUsed: 0, usedThisPeriod: 4, bonusRemaining: 0 });
    // 2 plan + 2 bonus + 2 overage-plan rows => plan rows in the period = 4
    const rows = await ctx.db.select().from(quotaLedger).where(eq(quotaLedger.userId, userId));
    expect(rows.filter((r) => r.source === 'bonus')).toHaveLength(2);
    expect(rows.filter((r) => r.source === 'plan' && r.overage)).toHaveLength(2);
    await ctx.close();
  });

  it('is idempotent per case', async () => {
    const ctx = await createTestContext();
    const now = ctx.now();
    const [user] = await ctx.db
      .insert(users)
      .values({ name: 'Dr Test', email: 't@example.com', phone: '01000000000', passwordHash: 'x' })
      .returning();
    const db = ctx.db as unknown as DbExecutor;
    const caseUuid = randomUUID();
    const ent = planEntitlement(now, null);
    expect(await recordCountedCase(db, user!.id, { caseUuid, eventId: randomUUID() }, ent, now)).toBe(true);
    expect(await recordCountedCase(db, user!.id, { caseUuid, eventId: randomUUID() }, ent, now)).toBe(false);
    await ctx.close();
  });
});
