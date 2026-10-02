import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { ledgerBalance } from '@casecapture/shared';
import { LEGACY_CREDITS } from '../test/legacyCatalog.js';
import { createTestContext, type TestContext } from '../test/helpers.js';
import { api, json, licenceOf, makeUser, syncEvents } from '../test/adminHelpers.js';
import { appSettings, bonusCredits, plans, quotaLedger, subscriptions, users, walletLedger } from '../db/schema.js';
import { DAY_MS } from '../lib/billingMath.js';
import { syncBalanceStmt } from '../services/quota.js';

const charge = (ctx: TestContext, token: string | null, caseRef: string, cycle = 1, reason = 'first') => api(ctx, token, '/v1/charges', { body: { caseRef, cycle, reason } });

async function credit(ctx: TestContext, userId: string, amount: number) {
  await ctx.db.insert(walletLedger).values({ userId, kind: 'topup', amount, createdAt: new Date(ctx.now()) });
  await syncBalanceStmt(ctx.db, userId);
}

async function balanceOf(ctx: TestContext, userId: string) {
  const [row] = await ctx.db.select({ b: users.walletBalance }).from(users).where(eq(users.id, userId));
  return row!.b;
}

async function expectBalanceMatchesLedger(ctx: TestContext, userId: string) {
  const rows = await ctx.db.select().from(walletLedger).where(eq(walletLedger.userId, userId));
  expect(await balanceOf(ctx, userId)).toBe(ledgerBalance(rows));
  expect(await balanceOf(ctx, userId)).toBeGreaterThanOrEqual(0);
}

const ledger = (ctx: TestContext, userId: string) => ctx.db.select().from(quotaLedger).where(eq(quotaLedger.userId, userId)).orderBy(sql`rowid`);

async function setCredits(ctx: TestContext, patch: Record<string, unknown>) {
  const value = { ...LEGACY_CREDITS, ...patch };
  await ctx.db.insert(appSettings).values({ key: 'credits', value }).onConflictDoUpdate({ target: appSettings.key, set: { value } });
}

async function subscribe(ctx: TestContext, userId: string, casesPerMonth: number | null) {
  const [basic] = await ctx.db.select().from(plans).where(eq(plans.code, 'basic'));
  await ctx.db.update(plans).set({ casesPerMonth }).where(eq(plans.id, basic!.id));
  await ctx.db.insert(subscriptions).values({
    userId,
    planId: basic!.id,
    billing: 'monthly',
    status: 'active',
    startsAt: new Date(ctx.now() - DAY_MS),
    endsAt: new Date(ctx.now() + 29 * DAY_MS),
    pricePaid: 30_000,
  });
}

describe('POST /v1/charges', () => {
  it('needs a signed-in account and a valid body', async () => {
    const ctx = await createTestContext();
    expect((await charge(ctx, null, randomUUID())).status).toBe(401);
    const dentist = await makeUser(ctx, 'user');
    expect((await api(ctx, dentist.token, '/v1/charges', { body: { caseRef: 'nope', cycle: 1, reason: 'first' } })).status).toBe(422);
    expect((await api(ctx, dentist.token, '/v1/charges', { body: { caseRef: randomUUID(), cycle: 1, reason: 'window_expired' } })).status).toBe(422);
    expect((await api(ctx, dentist.token, '/v1/charges', { body: { caseRef: randomUUID(), cycle: 2, reason: 'first' } })).status).toBe(422);
    // There is no way to name another dentist: unknown keys are refused.
    expect((await api(ctx, dentist.token, '/v1/charges', { body: { caseRef: randomUUID(), cycle: 1, reason: 'first', userId: randomUUID() } })).status).toBe(422);
    await ctx.close();
  });

  it('charges exactly one allowance, answers with the source and a fresh licence, and never caches', async () => {
    const ctx = await createTestContext();
    const dentist = await makeUser(ctx, 'user', { trialLimitOverride: 3 });
    const c = randomUUID();
    const res = await charge(ctx, dentist.token, c);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toContain('no-store');
    const body = await json(res);
    expect(body).toMatchObject({ source: 'trial', charged: 0, alreadyCharged: false, cycle: 1, reason: 'first', chargedAt: ctx.now() });
    expect(typeof body.licence).toBe('string');
    expect(await ledger(ctx, dentist.id)).toHaveLength(1);
    expect((await licenceOf(ctx, dentist.token)).quota.trialUsed).toBe(1);
    await ctx.close();
  });

  it('is idempotent: the same case and cycle again is a 200 that takes nothing', async () => {
    const ctx = await createTestContext();
    const dentist = await makeUser(ctx, 'user', { trialLimitOverride: 3 });
    const c = randomUUID();
    await charge(ctx, dentist.token, c);
    ctx.advance(60_000);
    const again = await json(await charge(ctx, dentist.token, c));
    expect(again).toMatchObject({ alreadyCharged: true, source: 'trial', cycle: 1 });
    expect(again.chargedAt).toBe(ctx.now() - 60_000);
    expect(await ledger(ctx, dentist.id)).toHaveLength(1);
    await ctx.close();
  });

  it('spends trial, then the plan allowance, then extra packs, then the wallet', async () => {
    const ctx = await createTestContext();
    const dentist = await makeUser(ctx, 'user');
    await subscribe(ctx, dentist.id, 1);
    await ctx.db.insert(bonusCredits).values({ userId: dentist.id, cases: 1, source: 'test' });
    await credit(ctx, dentist.id, 500);
    const cases = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
    const answers = [];
    for (const c of cases) answers.push(await charge(ctx, dentist.token, c));
    expect(answers.map((r) => r.status)).toEqual([200, 200, 200, 402]);
    expect((await ledger(ctx, dentist.id)).map((r) => [r.source, r.overage, r.charged])).toEqual([
      ['plan', false, 0],
      ['bonus', false, 0],
      ['wallet', false, 500],
    ]);
    expect(await json(answers[2]!)).toMatchObject({ source: 'wallet', charged: 500 });
    expect(await balanceOf(ctx, dentist.id)).toBe(0);
    await ctx.close();
  });

  it('a trial dentist uses the free cases first, then the wallet', async () => {
    const ctx = await createTestContext();
    const dentist = await makeUser(ctx, 'user', { trialLimitOverride: 1 });
    await credit(ctx, dentist.id, 1000);
    const a = await json(await charge(ctx, dentist.token, randomUUID()));
    const b = await json(await charge(ctx, dentist.token, randomUUID()));
    expect([a.source, b.source]).toEqual(['trial', 'wallet']);
    expect(await balanceOf(ctx, dentist.id)).toBe(500);
    await expectBalanceMatchesLedger(ctx, dentist.id);
    await ctx.close();
  });

  it('refuses with 402 no_allowance when nothing covers it, writes nothing, and says what is missing', async () => {
    const ctx = await createTestContext();
    const dentist = await makeUser(ctx, 'user', { trialLimitOverride: 1 });
    await charge(ctx, dentist.token, randomUUID());
    await credit(ctx, dentist.id, 499); // not enough for one case (price 500)
    const res = await charge(ctx, dentist.token, randomUUID());
    expect(res.status).toBe(402);
    expect((await json(res)).error).toMatchObject({
      code: 'no_allowance',
      fields: [
        { path: 'reason', code: 'trial_exhausted' },
        { path: 'canTopUp', code: 'true' },
      ],
    });
    expect(await ledger(ctx, dentist.id)).toHaveLength(1); // no overage row
    expect(await balanceOf(ctx, dentist.id)).toBe(499); // never negative, nothing taken
    await expectBalanceMatchesLedger(ctx, dentist.id);
    await ctx.close();
  });

  it('a subscriber with no allowance left is told limit_reached; with pay-as-you-go off there is no top-up offer', async () => {
    const ctx = await createTestContext();
    const dentist = await makeUser(ctx, 'user');
    await subscribe(ctx, dentist.id, 1);
    await setCredits(ctx, { enabled: false });
    expect((await charge(ctx, dentist.token, randomUUID())).status).toBe(200);
    const res = await charge(ctx, dentist.token, randomUUID());
    expect(res.status).toBe(402);
    expect((await json(res)).error.fields).toEqual([
      { path: 'reason', code: 'limit_reached' },
      { path: 'canTopUp', code: 'false' },
    ]);
    await ctx.close();
  });

  it('two requests for two different cases with ONE credit left: exactly one succeeds, the other is 402', async () => {
    for (let round = 0; round < 3; round++) {
      const ctx = await createTestContext();
      const dentist = await makeUser(ctx, 'user', { trialLimitOverride: 1 });
      const [a, b] = [randomUUID(), randomUUID()];
      const results = await Promise.all([charge(ctx, dentist.token, a), charge(ctx, dentist.token, b)]);
      expect(results.map((r) => r.status).sort()).toEqual([200, 402]);
      expect(await ledger(ctx, dentist.id)).toHaveLength(1);
      await ctx.close();
    }
  });

  it('two requests for two cases with ONE wallet credit left: exactly one pays, the balance never goes below zero', async () => {
    for (let round = 0; round < 3; round++) {
      const ctx = await createTestContext();
      const dentist = await makeUser(ctx, 'user', { trialLimitOverride: 1 });
      await charge(ctx, dentist.token, randomUUID());
      await credit(ctx, dentist.id, 500);
      const results = await Promise.all([charge(ctx, dentist.token, randomUUID()), charge(ctx, dentist.token, randomUUID())]);
      expect(results.map((r) => r.status).sort()).toEqual([200, 402]);
      expect(await balanceOf(ctx, dentist.id)).toBe(0);
      await expectBalanceMatchesLedger(ctx, dentist.id);
      expect((await ledger(ctx, dentist.id)).filter((r) => r.overage)).toHaveLength(0);
      await ctx.close();
    }
  });

  it('the same case and cycle sent at the same moment (two devices) is charged once; both get a 200', async () => {
    for (let round = 0; round < 3; round++) {
      const ctx = await createTestContext();
      const dentist = await makeUser(ctx, 'user', { trialLimitOverride: 5 });
      const c = randomUUID();
      const results = await Promise.all([charge(ctx, dentist.token, c), charge(ctx, dentist.token, c), charge(ctx, dentist.token, c)]);
      expect(results.map((r) => r.status)).toEqual([200, 200, 200]);
      const bodies = await Promise.all(results.map((r) => json(r)));
      expect(bodies.filter((b) => !b.alreadyCharged)).toHaveLength(1);
      expect(await ledger(ctx, dentist.id)).toHaveLength(1);
      await ctx.close();
    }
  });

  it('a new cycle (photos replaced) is a second charge; a window the server knows is not over cannot be claimed as expired', async () => {
    const ctx = await createTestContext();
    const dentist = await makeUser(ctx, 'user', { trialLimitOverride: 5 });
    const c = randomUUID();
    await charge(ctx, dentist.token, c);
    // A wrong device clock claims the window is over, but the server knows the case was charged just now: nothing is taken.
    const claimed = await json(await charge(ctx, dentist.token, c, 2, 'window_expired'));
    expect(claimed).toMatchObject({ alreadyCharged: true, cycle: 1 });
    // Photos replaced is the device's own judgement: the next cycle is charged.
    const replaced = await json(await charge(ctx, dentist.token, c, 2, 'photos_replaced'));
    expect(replaced).toMatchObject({ alreadyCharged: false, cycle: 2, reason: 'photos_replaced' });
    expect((await ledger(ctx, dentist.id)).map((r) => [r.cycle, r.reason])).toEqual([
      [1, 'first'],
      [2, 'photos_replaced'],
    ]);
    // Skipping ahead is normalised to the next cycle.
    const skip = await json(await charge(ctx, dentist.token, c, 9, 'photos_replaced'));
    expect(skip).toMatchObject({ cycle: 3 });
    await ctx.close();
  });

  it('when the free window of the known cycle is over the server charges the next cycle (window_expired), whatever the device said', async () => {
    const ctx = await createTestContext();
    const dentist = await makeUser(ctx, 'user', { trialLimitOverride: 5 });
    const c = randomUUID();
    await charge(ctx, dentist.token, c);
    ctx.advance(31 * DAY_MS);
    const body = await json(await charge(ctx, dentist.token, c, 1, 'first'));
    expect(body).toMatchObject({ alreadyCharged: false, cycle: 2, reason: 'window_expired' });
    // Retrying the same request is now a safe repeat.
    expect(await json(await charge(ctx, dentist.token, c, 1, 'first'))).toMatchObject({ alreadyCharged: true, cycle: 2 });
    expect((await ledger(ctx, dentist.id)).map((r) => [r.cycle, r.reason])).toEqual([
      [1, 'first'],
      [2, 'window_expired'],
    ]);
    // The window is an owner setting.
    await setCredits(ctx, { freeWindowDays: 7 });
    ctx.advance(8 * DAY_MS);
    expect(await json(await charge(ctx, dentist.token, c, 2, 'window_expired'))).toMatchObject({ cycle: 3, reason: 'window_expired' });
    await ctx.close();
  });

  it('an expired window with no allowance left is refused and nothing is written', async () => {
    const ctx = await createTestContext();
    const dentist = await makeUser(ctx, 'user', { trialLimitOverride: 1 });
    const c = randomUUID();
    await charge(ctx, dentist.token, c);
    ctx.advance(31 * DAY_MS);
    expect((await charge(ctx, dentist.token, c)).status).toBe(402);
    expect(await ledger(ctx, dentist.id)).toHaveLength(1);
    await ctx.close();
  });

  it('one dentist cannot charge, or see the charges of, another: each account has its own ledger', async () => {
    const ctx = await createTestContext();
    const a = await makeUser(ctx, 'user', { trialLimitOverride: 1 });
    const b = await makeUser(ctx, 'user', { trialLimitOverride: 1 });
    const c = randomUUID();
    await charge(ctx, a.token, c);
    // The same case id from another account is a different charge on that account's own allowance.
    expect(await json(await charge(ctx, b.token, c))).toMatchObject({ alreadyCharged: false });
    expect((await ledger(ctx, a.id)).length + (await ledger(ctx, b.id)).length).toBe(2);
    await ctx.close();
  });

  it('a suspended account is refused', async () => {
    const ctx = await createTestContext();
    const dentist = await makeUser(ctx, 'user', { status: 'suspended' });
    expect((await charge(ctx, dentist.token, randomUUID())).status).toBe(403);
    await ctx.close();
  });
});

describe('legacy case_counted events (old app versions) after the change', () => {
  it('are charged when an allowance exists, once, and recorded as a flagged overage when there is none', async () => {
    const ctx = await createTestContext();
    const dentist = await makeUser(ctx, 'user', { trialLimitOverride: 1 });
    const [a, b] = [randomUUID(), randomUUID()];
    await syncEvents(ctx, dentist.token, [{ type: 'case_counted', data: { caseId: a, specialty: 'ortho' } }]);
    await syncEvents(ctx, dentist.token, [{ type: 'case_counted', data: { caseId: a, specialty: 'ortho' } }]); // second copy: still once
    await credit(ctx, dentist.id, 300);
    await syncEvents(ctx, dentist.token, [{ type: 'case_counted', data: { caseId: b, specialty: 'ortho' }, at: ctx.now() - 60 * 60 * 1000 }]); // arrives an hour late
    const rows = await ledger(ctx, dentist.id);
    expect(rows.map((r) => [r.caseUuid === a ? 'a' : 'b', r.source, r.overage, r.charged])).toEqual([
      ['a', 'trial', false, 0],
      ['b', 'trial', true, 0],
    ]);
    expect(await balanceOf(ctx, dentist.id)).toBe(300); // never negative, nothing taken
    await expectBalanceMatchesLedger(ctx, dentist.id);
    await ctx.close();
  });

  it('a legacy charge that the app already made through /v1/charges is not charged again', async () => {
    const ctx = await createTestContext();
    const dentist = await makeUser(ctx, 'user', { trialLimitOverride: 3 });
    const c = randomUUID();
    await charge(ctx, dentist.token, c);
    await syncEvents(ctx, dentist.token, [{ type: 'case_counted', data: { caseId: c, specialty: 'ortho' } }]);
    expect(await ledger(ctx, dentist.id)).toHaveLength(1);
    await ctx.close();
  });
});
