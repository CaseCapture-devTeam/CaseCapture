import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createTestContext } from '../test/helpers.js';
import { eq } from 'drizzle-orm';
import { bonusCredits, quotaLedger, users } from '../db/schema.js';
import { monthlyPeriod } from '../lib/period.js';
import { runAtomic } from '../db/atomic.js';
import { DEFAULT_CREDITS_SETTINGS } from '@casecapture/shared';
import { canStartQueuedRenewal, chargePageStmts, chargeTeamStmts, chooseCharge, chooseSource, recordCountedCase, type ChargeContext } from './quota.js';
import { getUsage } from './usage.js';
import { trialEntitlement, type Entitlement } from './entitlement.js';

const FEATURES = { formats: ['pptx', 'pdf', 'html'] as ('pptx' | 'pdf' | 'html')[], watermark: false, branding: true, driveBackup: false, templates: true };

function planEntitlement(now: number, monthlyLimit: number | null): Entitlement {
  const start = now - 3 * 24 * 3600 * 1000;
  const p = monthlyPeriod(start, now);
  return {
    isTrial: false,
    plan: { id: 'basic', name: 'Basic', billing: 'monthly' },
    features: FEATURES,
    monthlyLimit,
    period: 'month',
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
    const db = ctx.db;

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
    const db = ctx.db;
    const caseUuid = randomUUID();
    const ent = planEntitlement(now, null);
    expect(await recordCountedCase(db, user!.id, { caseUuid, eventId: randomUUID() }, ent, now)).toBe(true);
    expect(await recordCountedCase(db, user!.id, { caseUuid, eventId: randomUUID() }, ent, now)).toBe(false);
    await ctx.close();
  });
});

describe('chooseCharge (trial -> plan -> extra-case pack -> wallet -> overage)', () => {
  const t = trialEntitlement({ trialCases: 3, countRule: 'export', offlineGraceDays: 14, trialFeatures: FEATURES });
  const plan = planEntitlement(Date.now(), 2);
  const wallet = (balance: number) => ({ balance, pricePerCase: 500 });
  const usage = (trialUsed: number, usedThisPeriod: number, bonusRemaining: number) => ({ trialUsed, usedThisPeriod, bonusRemaining });

  it('free trial cases come first, even when the wallet is full', () => {
    expect(chooseCharge(t, usage(2, 0, 0), wallet(9999))).toEqual({ source: 'trial', overage: false, charged: 0 });
  });
  it('a trial dentist past the free cases pays from the wallet', () => {
    expect(chooseCharge(t, usage(3, 0, 0), wallet(500))).toEqual({ source: 'wallet', overage: false, charged: 500 });
    expect(chooseCharge(t, usage(3, 0, 0), wallet(499))).toEqual({ source: 'trial', overage: true, charged: 0 });
  });
  it('a subscriber uses the plan allowance, then extra-case packs, then the wallet', () => {
    expect(chooseCharge(plan, usage(0, 1, 3), wallet(9999)).source).toBe('plan');
    expect(chooseCharge(plan, usage(0, 2, 3), wallet(9999)).source).toBe('bonus');
    expect(chooseCharge(plan, usage(0, 2, 0), wallet(9999))).toEqual({ source: 'wallet', overage: false, charged: 500 });
    expect(chooseCharge(plan, usage(0, 2, 0), wallet(0))).toEqual({ source: 'plan', overage: true, charged: 0 });
  });
  it('unlimited plans never touch the wallet', () => {
    expect(chooseCharge(planEntitlement(Date.now(), null), usage(0, 5000, 0), wallet(9999))).toEqual({ source: 'plan', overage: false, charged: 0 });
  });
  it('the wallet never goes below zero: when it cannot cover the price the charge is only flagged, nothing is taken', () => {
    expect(chooseCharge(t, usage(3, 0, 0), wallet(100))).toEqual({ source: 'trial', overage: true, charged: 0 });
    expect(chooseCharge(t, usage(3, 0, 0), wallet(0))).toEqual({ source: 'trial', overage: true, charged: 0 });
  });
  it('a yearly pool is just a bigger limit: case 180 comes from the plan, case 181 from the wallet (or is flagged)', () => {
    const pool = { ...planEntitlement(Date.now(), 180), period: 'year' as const };
    expect(chooseCharge(pool, usage(0, 179, 0), wallet(9999))).toEqual({ source: 'plan', overage: false, charged: 0 });
    expect(chooseCharge(pool, usage(0, 180, 0), wallet(9999))).toEqual({ source: 'wallet', overage: false, charged: 500 });
    expect(chooseCharge(pool, usage(0, 180, 0), wallet(0))).toEqual({ source: 'plan', overage: true, charged: 0 });
  });
});

describe('canStartQueuedRenewal (could a paid renewal start when the plan cases run out?)', () => {
  const base = { ...planEntitlement(Date.now(), 15), subscriptionEnd: 0 };
  const monthly = { ...base, subscriptionEnd: base.periodEnd };
  const pool = { ...base, plan: { id: 'basic', name: 'Basic', billing: 'yearly' as const }, monthlyLimit: 180, period: 'year' as const, periodEnd: 5_000_000_000, subscriptionEnd: 5_000_000_000 };

  it('a monthly plan with a limit, and a yearly pool: yes', () => {
    expect(canStartQueuedRenewal(monthly)).toBe(true);
    expect(canStartQueuedRenewal(pool)).toBe(true);
  });
  it('the trial, an unlimited plan, and a yearly subscription without a pool: no', () => {
    expect(canStartQueuedRenewal(trialEntitlement({ trialCases: 3, countRule: 'export', offlineGraceDays: 14, trialFeatures: FEATURES }))).toBe(false);
    expect(canStartQueuedRenewal({ ...monthly, monthlyLimit: null })).toBe(false);
    expect(canStartQueuedRenewal({ ...monthly, plan: { id: 'basic', name: 'Basic', billing: 'yearly' as const } })).toBe(false);
  });
  it('a plan with a long tail of extra days after this month: no (a fresh allowance is coming anyway)', () => {
    expect(canStartQueuedRenewal({ ...monthly, subscriptionEnd: monthly.periodEnd + 10 * 24 * 3600 * 1000 })).toBe(false);
    expect(canStartQueuedRenewal({ ...monthly, subscriptionEnd: monthly.periodEnd + 2 * 24 * 3600 * 1000 })).toBe(true);
  });
});

describe('the generalised free stage (ChargeContext.free) of once-per-case charges', () => {
  async function dentist(ctx: Awaited<ReturnType<typeof createTestContext>>) {
    const [user] = await ctx.db.insert(users).values({ name: 'Dr Free', email: 'free@example.com', phone: '01000000001', passwordHash: 'x' }).returning();
    return user!.id;
  }
  async function dentist2(ctx: Awaited<ReturnType<typeof createTestContext>>, tag: string) {
    const [user] = await ctx.db.insert(users).values({ name: 'Dr ' + tag, email: tag + '@example.com', phone: '0100000010' + tag.charCodeAt(0), passwordHash: 'x' }).returning();
    return user!.id;
  }
  const trial = (_now: number) => trialEntitlement({ trialCases: 3, countRule: 'export', offlineGraceDays: 14, trialFeatures: FEATURES });
  const ctxFor = (now: number, free?: ChargeContext['free']): ChargeContext => ({ ent: trial(now), credits: DEFAULT_CREDITS_SETTINGS, now, requireAllowance: true, free });
  const sourcesOf = async (ctx: Awaited<ReturnType<typeof createTestContext>>, userId: string, kind: string) =>
    (await ctx.db.select().from(quotaLedger).where(eq(quotaLedger.userId, userId))).filter((r) => r.kind === kind).map((r) => r.source);

  it('a team case: the first N rows are free_team, then the normal source; N = 0 or no free stage means no free row', async () => {
    const ctx = await createTestContext();
    const userId = await dentist(ctx);
    const now = ctx.now();
    for (let i = 0; i < 4; i++) await runAtomic(ctx.db, chargeTeamStmts(ctx.db, userId, { caseUuid: randomUUID(), eventId: randomUUID() }, ctxFor(now, { source: 'free_team', limit: 2 })));
    expect(await sourcesOf(ctx, userId, 'team_case')).toEqual(['free_team', 'free_team', 'trial', 'trial']);

    const none = await dentist2(ctx, 'a');
    await runAtomic(ctx.db, chargeTeamStmts(ctx.db, none, { caseUuid: randomUUID(), eventId: randomUUID() }, ctxFor(now, { source: 'free_team', limit: 0 })));
    await runAtomic(ctx.db, chargeTeamStmts(ctx.db, none, { caseUuid: randomUUID(), eventId: randomUUID() }, ctxFor(now)));
    expect(await sourcesOf(ctx, none, 'team_case')).toEqual(['trial', 'trial']);
    await ctx.close();
  });

  it('the two free sources are counted separately: free pages never use up free team cases and the reverse', async () => {
    const ctx = await createTestContext();
    const userId = await dentist(ctx);
    const now = ctx.now();
    const page = () => runAtomic(ctx.db, chargePageStmts(ctx.db, userId, { caseUuid: randomUUID(), eventId: randomUUID() }, ctxFor(now, { source: 'free_page', limit: 1 })));
    const team = () => runAtomic(ctx.db, chargeTeamStmts(ctx.db, userId, { caseUuid: randomUUID(), eventId: randomUUID() }, ctxFor(now, { source: 'free_team', limit: 1 })));
    await page();
    await team();
    await page();
    await team();
    expect(await sourcesOf(ctx, userId, 'patient_page')).toEqual(['free_page', 'trial']);
    expect(await sourcesOf(ctx, userId, 'team_case')).toEqual(['free_team', 'trial']);
    await ctx.close();
  });

  it('the same case is charged once however often it is sent, and writes no row at all when nothing covers it', async () => {
    const ctx = await createTestContext();
    const userId = await dentist(ctx);
    const now = ctx.now();
    const caseUuid = randomUUID();
    const free = ctxFor(now, { source: 'free_team', limit: 5 });
    await runAtomic(ctx.db, chargeTeamStmts(ctx.db, userId, { caseUuid, eventId: randomUUID() }, free));
    await runAtomic(ctx.db, chargeTeamStmts(ctx.db, userId, { caseUuid, eventId: randomUUID() }, free));
    expect(await sourcesOf(ctx, userId, 'team_case')).toEqual(['free_team']);
    // A trial of 0 cases with no wallet and no free stage: nothing covers it, so nothing is written (never an overage row).
    const broke = await dentist2(ctx, 'b');
    const empty: ChargeContext = { ...ctxFor(now), ent: { ...trial(now), trialLimit: 0 } };
    await runAtomic(ctx.db, chargeTeamStmts(ctx.db, broke, { caseUuid: randomUUID(), eventId: randomUUID() }, empty));
    expect(await sourcesOf(ctx, broke, 'team_case')).toEqual([]);
    await ctx.close();
  });
});
