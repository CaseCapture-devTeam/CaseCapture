import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { CASE_VIDEO_CLEAN_WALLET_CYCLE, CASE_VIDEO_WALLET_CYCLE } from '@casecapture/shared';
import { createTestContext, type TestContext } from '../test/helpers.js';
import { api, json, licenceOf, makeUser } from '../test/adminHelpers.js';
import { appSettings, bonusCredits, notifications, plans, quotaLedger, subscriptions, users, walletLedger } from '../db/schema.js';
import { DAY_MS } from '../lib/billingMath.js';
import { syncBalanceStmt } from '../services/quota.js';

/**
 * REMOVING "Made with CaseCapture" from a case video (kind 'video_clean') costs one case, once per case, with NO free first one (the owner's free first video does not
 * apply to it). It is paid from the same sources in the same order as a video after the free one: trial, plan allowance, extra pack, wallet (a case is 500 piasters in the
 * test context). It earns no level, weekly-goal or invite reward, and its wallet row carries cycle -3.
 */

const clean = (ctx: TestContext, token: string | null, caseRef: string, extra: Record<string, unknown> = {}) => api(ctx, token, '/v1/charges', { body: { caseRef, cycle: 1, reason: 'first', kind: 'video_clean', ...extra } });
const video = (ctx: TestContext, token: string, caseRef: string) => api(ctx, token, '/v1/charges', { body: { caseRef, cycle: 1, reason: 'first', kind: 'video' } });
const exportCharge = (ctx: TestContext, token: string, caseRef: string) => api(ctx, token, '/v1/charges', { body: { caseRef, cycle: 1, reason: 'first' } });

const setSetting = (ctx: TestContext, key: string, value: unknown) => ctx.db.insert(appSettings).values({ key, value }).onConflictDoUpdate({ target: appSettings.key, set: { value } });

async function subscribe(ctx: TestContext, userId: string, casesPerMonth: number | null) {
  const [basic] = await ctx.db.select().from(plans).where(eq(plans.code, 'basic'));
  await ctx.db.update(plans).set({ casesPerMonth }).where(eq(plans.id, basic!.id));
  await ctx.db.insert(subscriptions).values({ userId, planId: basic!.id, billing: 'monthly', status: 'active', startsAt: new Date(ctx.now() - DAY_MS), endsAt: new Date(ctx.now() + 29 * DAY_MS), pricePaid: 30_000 });
}
async function credit(ctx: TestContext, userId: string, amount: number) {
  await ctx.db.insert(walletLedger).values({ userId, kind: 'topup', amount, createdAt: new Date(ctx.now()) });
  await syncBalanceStmt(ctx.db, userId);
}
const rowsOf = (ctx: TestContext, userId: string) => ctx.db.select().from(quotaLedger).where(eq(quotaLedger.userId, userId)).orderBy(sql`rowid`);
const cleansOf = async (ctx: TestContext, userId: string) => (await rowsOf(ctx, userId)).filter((r) => r.kind === 'video_clean');
const balanceOf = async (ctx: TestContext, userId: string) => (await ctx.db.select({ b: users.walletBalance }).from(users).where(eq(users.id, userId)))[0]!.b;
const trialDentist = (ctx: TestContext, trial: number) => makeUser(ctx, 'user', { trialLimitOverride: trial });
async function walletDentist(ctx: TestContext) {
  const d = await makeUser(ctx, 'user', { trialLimitOverride: 1 });
  await ctx.db.insert(quotaLedger).values({ userId: d.id, caseUuid: randomUUID(), eventId: randomUUID(), source: 'trial', countedAt: new Date(ctx.now() - 5000), cycle: 1, reason: 'first' });
  return d;
}

describe('POST /v1/charges with kind "video_clean": the request', () => {
  it('refuses another cycle or reason, legacy, extra keys, a bad case id and a missing login', async () => {
    const ctx = await createTestContext();
    const d = await trialDentist(ctx, 3);
    const c = randomUUID();
    expect((await api(ctx, d.token, '/v1/charges', { body: { caseRef: c, cycle: 2, reason: 'window_expired', kind: 'video_clean' } })).status).toBe(422);
    expect((await clean(ctx, d.token, c, { legacy: true })).status).toBe(422);
    expect((await clean(ctx, d.token, c, { free: true })).status).toBe(422);
    expect((await clean(ctx, d.token, 'not-a-uuid')).status).toBe(422);
    expect((await clean(ctx, null, c)).status).toBe(401);
    expect(await rowsOf(ctx, d.id)).toHaveLength(0);
    await ctx.close();
  });
});

describe('a clean video has no free first one', () => {
  it('the owner free first video does not apply: the first clean video of a dentist is paid (trial here), and the free video is still left for the video itself', async () => {
    const ctx = await createTestContext();
    const d = await trialDentist(ctx, 3);
    const body = await json(await clean(ctx, d.token, randomUUID()));
    expect(body).toMatchObject({ source: 'trial', charged: 0, alreadyCharged: false, cycle: 1, reason: 'first' });
    expect(body.freeVideosLeft).toBeUndefined();
    expect((await licenceOf(ctx, d.token)).videos).toEqual({ free: 1, freeLeft: 1 });
    // The free first video is still free afterwards.
    expect((await json(await video(ctx, d.token, randomUUID()))).source).toBe('free_video');
    expect((await cleansOf(ctx, d.id)).map((r) => [r.source, r.kind, r.cycle, r.reason, r.charged, r.overage])).toEqual([['trial', 'video_clean', 1, 'first', 0, false]]);
    expect((await licenceOf(ctx, d.token)).quota.trialUsed).toBe(1);
    await ctx.close();
  });

  it('a dentist with an unused free video and a plan: the clean charge takes the plan case, never the free video', async () => {
    const ctx = await createTestContext();
    const d = await makeUser(ctx, 'user');
    await subscribe(ctx, d.id, 3);
    expect((await json(await clean(ctx, d.token, randomUUID()))).source).toBe('plan');
    const licence = await licenceOf(ctx, d.token);
    expect(licence.quota.usedThisPeriod).toBe(1);
    expect(licence.videos).toEqual({ free: 1, freeLeft: 1 });
    await ctx.close();
  });
});

describe('a clean video costs one case, once per case', () => {
  it('is charged from the plan allowance, then an extra pack, then the wallet, then refused (402 no_allowance)', async () => {
    const ctx = await createTestContext();
    const d = await makeUser(ctx, 'user');
    await subscribe(ctx, d.id, 1);
    await ctx.db.insert(bonusCredits).values({ userId: d.id, cases: 1, source: 'test' });
    await credit(ctx, d.id, 500);
    const answers = [];
    for (let i = 0; i < 4; i++) answers.push(await clean(ctx, d.token, randomUUID()));
    expect(answers.map((r) => r.status)).toEqual([200, 200, 200, 402]);
    expect((await cleansOf(ctx, d.id)).map((r) => [r.source, r.charged])).toEqual([
      ['plan', 0],
      ['bonus', 0],
      ['wallet', 500],
    ]);
    expect(await json(answers[2]!)).toMatchObject({ source: 'wallet', charged: 500, alreadyCharged: false });
    expect(await balanceOf(ctx, d.id)).toBe(0);
    const refused = await json(answers[3]!);
    expect(refused.error.code).toBe('no_allowance');
    expect(refused.error.fields).toEqual([
      { path: 'reason', code: 'limit_reached' },
      { path: 'canTopUp', code: 'true' },
    ]);
    expect(await cleansOf(ctx, d.id)).toHaveLength(3);
    expect(await ctx.db.select().from(walletLedger).where(and(eq(walletLedger.userId, d.id), eq(walletLedger.kind, 'charge')))).toHaveLength(1);
    await ctx.close();
  });

  it('a trial dentist with no trial case left is refused with trial_exhausted', async () => {
    const ctx = await createTestContext();
    const d = await trialDentist(ctx, 1);
    expect((await clean(ctx, d.token, randomUUID())).status).toBe(200);
    const refused = await clean(ctx, d.token, randomUUID());
    expect(refused.status).toBe(402);
    expect((await json(refused)).error.fields).toContainEqual({ path: 'reason', code: 'trial_exhausted' });
    await ctx.close();
  });

  it('the same case again (any device, a retry) takes nothing more', async () => {
    const ctx = await createTestContext();
    const d = await walletDentist(ctx);
    await credit(ctx, d.id, 1500);
    const c = randomUUID();
    expect(await json(await clean(ctx, d.token, c))).toMatchObject({ source: 'wallet', charged: 500, alreadyCharged: false });
    expect(await json(await clean(ctx, d.token, c))).toMatchObject({ alreadyCharged: true, cycle: 1 });
    expect(await json(await clean(ctx, d.token, c))).toMatchObject({ alreadyCharged: true });
    expect(await cleansOf(ctx, d.id)).toHaveLength(1);
    expect(await balanceOf(ctx, d.id)).toBe(1000);
    await ctx.close();
  });

  it('the export, video and clean video of ONE case are three charges that never meet, each with its own wallet row (cycles 1, -2, -3)', async () => {
    const ctx = await createTestContext();
    await setSetting(ctx, 'video_free', 0);
    const d = await walletDentist(ctx);
    await credit(ctx, d.id, 5000);
    const c = randomUUID();
    expect((await json(await exportCharge(ctx, d.token, c))).source).toBe('wallet');
    expect((await json(await video(ctx, d.token, c))).source).toBe('wallet');
    expect(await json(await clean(ctx, d.token, c))).toMatchObject({ source: 'wallet', charged: 500, alreadyCharged: false });
    expect(await json(await clean(ctx, d.token, c))).toMatchObject({ alreadyCharged: true });
    expect(await json(await video(ctx, d.token, c))).toMatchObject({ alreadyCharged: true });
    expect((await rowsOf(ctx, d.id)).filter((r) => r.source !== 'trial').map((r) => [r.kind, r.cycle])).toEqual([
      ['export', 1],
      ['video', 1],
      ['video_clean', 1],
    ]);
    const wallet = await ctx.db.select().from(walletLedger).where(and(eq(walletLedger.userId, d.id), eq(walletLedger.kind, 'charge')));
    expect(wallet.map((w) => [w.cycle, w.amount, w.caseRef === c]).sort((x, y) => (x[0] as number) - (y[0] as number))).toEqual([
      [CASE_VIDEO_CLEAN_WALLET_CYCLE, -500, true],
      [CASE_VIDEO_WALLET_CYCLE, -500, true],
      [1, -500, true],
    ]);
    expect(CASE_VIDEO_CLEAN_WALLET_CYCLE).toBe(-3);
    expect(await balanceOf(ctx, d.id)).toBe(3500);
    await ctx.close();
  });

  it('a double tap (two requests at the same moment for the same case) charges once', async () => {
    const ctx = await createTestContext();
    const d = await walletDentist(ctx);
    await credit(ctx, d.id, 500);
    const c = randomUUID();
    const [a, b] = await Promise.all([clean(ctx, d.token, c), clean(ctx, d.token, c)]);
    expect([a.status, b.status]).toEqual([200, 200]);
    const bodies = [await json(a), await json(b)];
    expect(bodies.filter((x) => x.alreadyCharged === false)).toHaveLength(1);
    expect(await cleansOf(ctx, d.id)).toHaveLength(1);
    expect(await balanceOf(ctx, d.id)).toBe(0);
    await ctx.close();
  });

  it('two requests for two cases with ONE wallet credit left: exactly one pays, the balance never goes below zero', async () => {
    const ctx = await createTestContext();
    const d = await walletDentist(ctx);
    await credit(ctx, d.id, 500);
    const results = await Promise.all([clean(ctx, d.token, randomUUID()), clean(ctx, d.token, randomUUID())]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 402]);
    expect(await balanceOf(ctx, d.id)).toBe(0);
    expect(await cleansOf(ctx, d.id)).toHaveLength(1);
    await ctx.close();
  });

  it('a suspended account is refused, like for an export', async () => {
    const ctx = await createTestContext();
    const d = await makeUser(ctx, 'user', { status: 'suspended' });
    expect((await clean(ctx, d.token, randomUUID())).status).toBe(403);
    expect(await rowsOf(ctx, d.id)).toHaveLength(0);
    await ctx.close();
  });

  it('works for a dentist on an unlimited plan: it takes nothing from the wallet', async () => {
    const ctx = await createTestContext();
    const d = await makeUser(ctx, 'user');
    await subscribe(ctx, d.id, null);
    await credit(ctx, d.id, 700);
    expect(await json(await clean(ctx, d.token, randomUUID()))).toMatchObject({ source: 'plan', charged: 0 });
    expect(await balanceOf(ctx, d.id)).toBe(700);
    await ctx.close();
  });

  it('earns no notice and no gift (only an export can reach a level, a goal or an invite reward)', async () => {
    const ctx = await createTestContext();
    const d = await walletDentist(ctx);
    await credit(ctx, d.id, 5000);
    for (let i = 0; i < 6; i++) expect((await clean(ctx, d.token, randomUUID())).status).toBe(200);
    expect(await ctx.db.select().from(notifications).where(eq(notifications.userId, d.id))).toHaveLength(0);
    expect(await ctx.db.select().from(walletLedger).where(and(eq(walletLedger.userId, d.id), eq(walletLedger.kind, 'bonus')))).toHaveLength(0);
    await ctx.close();
  });
});

describe('the wallet history lists a clean video that cost no credits', () => {
  it('GET /v1/wallet answers it in `pages` as video_clean (a plan case), next to the video', async () => {
    const ctx = await createTestContext();
    const d = await makeUser(ctx, 'user');
    await subscribe(ctx, d.id, 5);
    await clean(ctx, d.token, randomUUID());
    await video(ctx, d.token, randomUUID());
    const res = await api(ctx, d.token, '/v1/wallet');
    const body = await json(res);
    expect(body.pages.map((p: { kind: string; source: string }) => [p.kind, p.source]).sort()).toEqual([
      ['video', 'free_video'],
      ['video_clean', 'plan'],
    ]);
    await ctx.close();
  });
});
