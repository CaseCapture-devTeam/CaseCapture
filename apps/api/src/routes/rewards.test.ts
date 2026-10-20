import { randomUUID } from 'node:crypto';
import { and, eq, like, sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ENGAGEMENT_SETTINGS,
  licenceRewardsSchema,
  rewardWeek,
  rewardWeekIso,
  rewardWeekStart,
  streakReason,
  weeklyReason,
  type EngagementSettings,
} from '@casecapture/shared';
import { createTestContext, type TestContext } from '../test/helpers.js';
import { api, json, licenceOf, makeUser } from '../test/adminHelpers.js';
import { appSettings, quotaLedger, users, walletLedger } from '../db/schema.js';
import { DAY_MS } from '../lib/billingMath.js';
import { rewardGiftStmts, rewardWeekSql, streakRun } from '../services/rewards.js';
import { syncBalanceStmt } from '../services/quota.js';

const HOUR = 60 * 60 * 1000;
const PRICE = 1_000; // the simple catalogue's price per case, in piasters

/** Settings: the owner's streak and weekly goal (everything else stays at the defaults). */
async function setRewards(ctx: TestContext, patch: Partial<Pick<EngagementSettings, 'streak' | 'weeklyGoal'>>) {
  const value = { ...DEFAULT_ENGAGEMENT_SETTINGS, ...patch };
  await ctx.db.insert(appSettings).values({ key: 'engagement', value }).onConflictDoUpdate({ target: appSettings.key, set: { value } });
}

/** A Wednesday noon of a reward week a few weeks ahead of today (the clock only ever moves forward, so signed tokens stay valid). */
const WEEK0 = rewardWeek(Date.now()) + 2;
const inWeek = (k: number, extra = 3 * DAY_MS + 12 * HOUR) => rewardWeekStart(WEEK0 + k) + extra;

/** A dentist whose free trial is used up and who has a full wallet: every case is paid from the wallet (a qualifying source). */
async function walletDentist(ctx: TestContext, over: Partial<typeof users.$inferInsert> = {}) {
  const dentist = await makeUser(ctx, 'user', { trialLimitOverride: 1, ...over });
  // The one free-trial case is already used (it counts toward the level, never toward a reward).
  await ctx.db.insert(quotaLedger).values({ userId: dentist.id, caseUuid: randomUUID(), eventId: randomUUID(), source: 'trial', countedAt: new Date(ctx.now() - 30 * DAY_MS) });
  await ctx.db.insert(walletLedger).values({ userId: dentist.id, kind: 'topup', amount: 1_000_000, createdAt: new Date(ctx.now()) });
  await ctx.db.update(users).set({ walletBalance: 1_000_000 }).where(eq(users.id, dentist.id));
  return dentist;
}

const charge = (ctx: TestContext, token: string, caseRef = randomUUID(), cycle = 1, reason = 'first') => api(ctx, token, '/v1/charges', { body: { caseRef, cycle, reason } });
const bonuses = (ctx: TestContext, userId: string, prefix: string) =>
  ctx.db.select().from(walletLedger).where(and(eq(walletLedger.userId, userId), eq(walletLedger.kind, 'bonus'), like(walletLedger.reason, `${prefix}%`)));
const countedEvent = () => ({ id: randomUUID(), type: 'case_counted', at: Date.now(), data: { caseId: randomUUID(), specialty: 'ortho' } });
const syncBody = (events: unknown[], deviceId = randomUUID()) => ({ deviceId, events });

describe('the reward week in SQL', () => {
  it("gives exactly what the shared formula gives around every Saturday midnight of 2026 (both Cairo clock changes included), in four zones", async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const now = Date.UTC(2026, 10, 15, 12);
    const samples: number[] = [Date.UTC(2026, 0, 1), Date.UTC(2026, 11, 31, 23, 59, 59, 999)];
    // every Saturday midnight of 2026 (in Cairo): a millisecond before, at, after
    for (let week = rewardWeek(Date.UTC(2026, 0, 1)); week < rewardWeek(Date.UTC(2027, 0, 1)); week += 1) {
      const edge = rewardWeekStart(week);
      samples.push(edge - 1, edge, edge + 1);
    }
    for (const tz of ['Africa/Cairo', 'Asia/Riyadh', 'America/New_York', 'Pacific/Auckland']) {
      for (const ms of samples) {
        const [row] = await ctx.db.all<{ w: number }>(sql`select ${rewardWeekSql(sql.raw(String(ms)), now, tz)} as w`);
        expect(Number(row!.w), `${tz} ${new Date(ms).toISOString()}`).toBe(rewardWeek(ms, tz));
      }
    }
    // And through a real column, with a bound value (the way the ledger rows are read).
    const dentist = await makeUser(ctx, 'user');
    const edge = rewardWeekStart(rewardWeek(Date.UTC(2026, 5, 5, 12))); // a Saturday 00:00 in Cairo summer time = Friday 21:00 UTC
    expect(new Date(edge).toISOString()).toMatch(/T21:00:00.000Z$/);
    await ctx.db.insert(quotaLedger).values({ userId: dentist.id, caseUuid: 'a', eventId: 'a', source: 'wallet', countedAt: new Date(edge - 1) });
    await ctx.db.insert(quotaLedger).values({ userId: dentist.id, caseUuid: 'b', eventId: 'b', source: 'wallet', countedAt: new Date(edge) });
    const rows = await ctx.db.all<{ w: number }>(sql`select ${rewardWeekSql(sql.raw('counted_at'), now)} as w from quota_ledger order by counted_at`);
    expect(rows.map((r) => Number(r.w))).toEqual([rewardWeek(edge) - 1, rewardWeek(edge)]);
    await ctx.close();
  });

  it('streakRun: a run is alive when last week qualified, and breaks after a gap', () => {
    expect(streakRun(new Set([5, 6, 7]), 7)).toBe(3);
    expect(streakRun(new Set([5, 6]), 7)).toBe(2); // this week has no case yet, last week did
    expect(streakRun(new Set([5]), 7)).toBe(0);
    expect(streakRun(new Set([3, 4, 6, 7]), 7)).toBe(2);
    expect(streakRun(new Set(), 7)).toBe(0);
  });
});

describe('defaults write nothing', () => {
  it('no statement at all while both gifts are 0, switched off, or a case costs nothing', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const base = { now: ctx.now(), credits: { pricePerCase: 1_000 }, engagement: DEFAULT_ENGAGEMENT_SETTINGS };
    expect(rewardGiftStmts(ctx.db, 'u', base)).toHaveLength(0);
    const on = { streak: { enabled: true, everyWeeks: 4, giftCredits: 1 }, weeklyGoal: { enabled: true, cases: 3, giftCredits: 1 } };
    expect(rewardGiftStmts(ctx.db, 'u', { ...base, engagement: on }).length).toBe(3); // weekly, streak, balance
    expect(rewardGiftStmts(ctx.db, 'u', { ...base, engagement: { ...on, weeklyGoal: { ...on.weeklyGoal, enabled: false } } }).length).toBe(2);
    expect(rewardGiftStmts(ctx.db, 'u', { ...base, engagement: { ...on, streak: { ...on.streak, enabled: false } } }).length).toBe(2);
    expect(rewardGiftStmts(ctx.db, 'u', { ...base, credits: { pricePerCase: 0 }, engagement: on })).toHaveLength(0);
    await ctx.close();
  });

  it('a dentist with the default settings earns no bonus row however many cases they add', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const dentist = await walletDentist(ctx);
    ctx.setNow(inWeek(0));
    for (let i = 0; i < 5; i++) expect((await charge(ctx, dentist.token)).status).toBe(200);
    expect(await bonuses(ctx, dentist.id, '')).toHaveLength(0);
    await ctx.close();
  });
});

describe('the weekly goal gift', () => {
  it('is paid once in the week the goal is reached, at giftCredits x price, and again the next week', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    await setRewards(ctx, { weeklyGoal: { enabled: true, cases: 3, giftCredits: 2 } });
    ctx.setNow(inWeek(0));
    const dentist = await walletDentist(ctx);
    const balanceBefore = 1_000_000;
    await charge(ctx, dentist.token);
    await charge(ctx, dentist.token);
    expect(await bonuses(ctx, dentist.id, 'weekly:')).toHaveLength(0);
    await charge(ctx, dentist.token);
    const paid = await bonuses(ctx, dentist.id, 'weekly:');
    expect(paid).toHaveLength(1);
    expect(paid[0]).toMatchObject({ reason: weeklyReason(WEEK0), amount: 2 * PRICE });
    await charge(ctx, dentist.token);
    await charge(ctx, dentist.token);
    expect(await bonuses(ctx, dentist.id, 'weekly:')).toHaveLength(1);
    // The cached balance follows the ledger: 5 cases paid, 1 gift received.
    const [row] = await ctx.db.select({ b: users.walletBalance }).from(users).where(eq(users.id, dentist.id));
    expect(row!.b).toBe(balanceBefore - 5 * PRICE + 2 * PRICE);

    ctx.setNow(inWeek(1));
    for (let i = 0; i < 3; i++) await charge(ctx, dentist.token);
    expect((await bonuses(ctx, dentist.id, 'weekly:')).map((r) => r.reason)).toEqual(expect.arrayContaining([weeklyReason(WEEK0), weeklyReason(WEEK0 + 1)]));
    expect(await bonuses(ctx, dentist.id, 'weekly:')).toHaveLength(2);
    await ctx.close();
  });

  it('puts the Friday 22:00 UTC edge in the right week', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    await setRewards(ctx, { weeklyGoal: { enabled: true, cases: 2, giftCredits: 1 } });
    const start = rewardWeekStart(WEEK0 + 1);
    ctx.setNow(start - 5_000); // Friday 21:59:55 UTC = still the old week
    const dentist = await walletDentist(ctx);
    await charge(ctx, dentist.token);
    ctx.setNow(start + 1_000); // Friday 22:00:01 UTC = the new week: the first case of the new week
    await charge(ctx, dentist.token);
    expect(await bonuses(ctx, dentist.id, 'weekly:')).toHaveLength(0); // one case in each week
    await charge(ctx, dentist.token);
    expect((await bonuses(ctx, dentist.id, 'weekly:')).map((r) => r.reason)).toEqual([weeklyReason(WEEK0 + 1)]);
    await ctx.close();
  });

  it('is paid once when the same events arrive twice, and once when two devices sync at the same moment', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    await setRewards(ctx, { weeklyGoal: { enabled: true, cases: 3, giftCredits: 1 } });
    ctx.setNow(inWeek(0));
    const dentist = await walletDentist(ctx);
    const body = syncBody([countedEvent(), countedEvent(), countedEvent()]);
    expect((await api(ctx, dentist.token, '/v1/sync', { body })).status).toBe(200);
    expect((await api(ctx, dentist.token, '/v1/sync', { body })).status).toBe(200);
    expect(await bonuses(ctx, dentist.id, 'weekly:')).toHaveLength(1);

    const racer = await walletDentist(ctx);
    const results = await Promise.all([
      api(ctx, racer.token, '/v1/sync', { body: syncBody([countedEvent(), countedEvent()]) }),
      api(ctx, racer.token, '/v1/sync', { body: syncBody([countedEvent(), countedEvent()]) }),
    ]);
    expect(results.map((r) => r.status)).toEqual([200, 200]);
    expect(await bonuses(ctx, racer.id, 'weekly:')).toHaveLength(1);
    await ctx.close();
  });

  it('never counts re-exports, overage rows or free-trial cases', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    await setRewards(ctx, { weeklyGoal: { enabled: true, cases: 2, giftCredits: 1 } });
    ctx.setNow(inWeek(0));
    const dentist = await walletDentist(ctx);
    const at = new Date(ctx.now() - HOUR);
    const row = (extra: Partial<typeof quotaLedger.$inferInsert>) => ctx.db.insert(quotaLedger).values({ userId: dentist.id, caseUuid: randomUUID(), eventId: randomUUID(), source: 'wallet', countedAt: at, ...extra });
    await row({ cycle: 2, reason: 'photos_replaced' }); // a re-export
    await row({ overage: true, source: 'plan' }); // an overage
    await row({ source: 'trial' }); // a free-trial case
    await charge(ctx, dentist.token); // the only qualifying case so far
    expect(await bonuses(ctx, dentist.id, 'weekly:')).toHaveLength(0);
    // A re-export through the API (the next cycle of the case just charged) does not count either.
    const caseRef = randomUUID();
    await charge(ctx, dentist.token, caseRef); // qualifying case number 2 -> the goal is reached
    expect(await bonuses(ctx, dentist.id, 'weekly:')).toHaveLength(1);

    const second = await walletDentist(ctx);
    const caseTwo = randomUUID();
    await charge(ctx, second.token, caseTwo);
    expect((await charge(ctx, second.token, caseTwo, 2, 'photos_replaced')).status).toBe(200);
    expect(await bonuses(ctx, second.id, 'weekly:')).toHaveLength(0);

    // A trial dentist: every case is a trial case, nothing is ever paid.
    const trial = await makeUser(ctx, 'user', { trialLimitOverride: 5 });
    for (let i = 0; i < 4; i++) expect((await charge(ctx, trial.token)).status).toBe(200);
    expect(await bonuses(ctx, trial.id, 'weekly:')).toHaveLength(0);
    await ctx.close();
  });

  it('is not paid retroactively when the owner raises the gift later, and a repeat of a counted case pays nothing', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    ctx.setNow(inWeek(0));
    const dentist = await walletDentist(ctx);
    const first = randomUUID();
    for (let i = 0; i < 2; i++) await charge(ctx, dentist.token);
    await charge(ctx, dentist.token, first); // the goal (3) is reached while the gift is still 0
    await setRewards(ctx, { weeklyGoal: { enabled: true, cases: 3, giftCredits: 4 } });
    await charge(ctx, dentist.token, first); // a repeat: writes no case
    expect(await bonuses(ctx, dentist.id, 'weekly:')).toHaveLength(0);
    await ctx.close();
  });
});

describe('the streak gift', () => {
  it('is paid at week N and 2N while the streak holds, not at N+1', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    await setRewards(ctx, { streak: { enabled: true, everyWeeks: 2, giftCredits: 3 } });
    ctx.setNow(inWeek(0));
    const dentist = await walletDentist(ctx);
    const paidWeeks = async () => (await bonuses(ctx, dentist.id, 'streak:')).map((r) => r.reason).sort();
    await charge(ctx, dentist.token);
    expect(await paidWeeks()).toEqual([]);
    ctx.setNow(inWeek(1));
    await charge(ctx, dentist.token);
    const rows = await bonuses(ctx, dentist.id, 'streak:');
    expect(rows.map((r) => r.reason)).toEqual([streakReason(WEEK0 + 1)]);
    expect(rows[0]!.amount).toBe(3 * PRICE);
    ctx.setNow(inWeek(2));
    await charge(ctx, dentist.token);
    expect(await paidWeeks()).toEqual([streakReason(WEEK0 + 1)]); // N+1: nothing
    ctx.setNow(inWeek(3));
    await charge(ctx, dentist.token);
    await charge(ctx, dentist.token); // a second case in the same week pays nothing more
    expect(await paidWeeks()).toEqual([streakReason(WEEK0 + 1), streakReason(WEEK0 + 3)]);
    await ctx.close();
  });

  it('a broken streak starts again from zero', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    await setRewards(ctx, { streak: { enabled: true, everyWeeks: 3, giftCredits: 1 } });
    ctx.setNow(inWeek(0));
    const dentist = await walletDentist(ctx);
    for (const k of [0, 1]) {
      ctx.setNow(inWeek(k));
      await charge(ctx, dentist.token);
    }
    // week 2 is missed; weeks 3 and 4 do not complete three in a row (2 is empty)
    for (const k of [3, 4]) {
      ctx.setNow(inWeek(k));
      await charge(ctx, dentist.token);
    }
    expect(await bonuses(ctx, dentist.id, 'streak:')).toHaveLength(0);
    ctx.setNow(inWeek(5)); // 3, 4, 5 in a row
    await charge(ctx, dentist.token);
    expect((await bonuses(ctx, dentist.id, 'streak:')).map((r) => r.reason)).toEqual([streakReason(WEEK0 + 5)]);
    await ctx.close();
  });

  it('is paid through a sync as well, once', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    await setRewards(ctx, { streak: { enabled: true, everyWeeks: 2, giftCredits: 1 } });
    const dentist = await walletDentist(ctx);
    for (const k of [0, 1]) {
      ctx.setNow(inWeek(k));
      const body = syncBody([countedEvent()]);
      await api(ctx, dentist.token, '/v1/sync', { body });
      await api(ctx, dentist.token, '/v1/sync', { body });
    }
    expect((await bonuses(ctx, dentist.id, 'streak:')).map((r) => r.reason)).toEqual([streakReason(WEEK0 + 1)]);
    await ctx.close();
  });
});

describe('what a gift costs in database calls', () => {
  it('a charge costs the same number of D1 calls with both gifts on as with the defaults', async () => {
    const meter = { calls: 0 };
    const ctx = await createTestContext({ simpleCatalogue: true, d1Meter: meter });
    const calls = async (token: string) => {
      meter.calls = 0;
      const res = await charge(ctx, token);
      expect(res.status).toBe(200);
      return meter.calls;
    };
    const a = await walletDentist(ctx);
    const off = await calls(a.token);
    await setRewards(ctx, { streak: { enabled: true, everyWeeks: 2, giftCredits: 1 }, weeklyGoal: { enabled: true, cases: 1, giftCredits: 0 } });
    const b = await walletDentist(ctx);
    const on = await calls(b.token);
    expect(on).toBe(off);
    await setRewards(ctx, { streak: { enabled: true, everyWeeks: 2, giftCredits: 1 }, weeklyGoal: { enabled: true, cases: 2, giftCredits: 1 } });
    const c = await walletDentist(ctx);
    await charge(ctx, c.token);
    const reached = await calls(c.token); // this one pays the weekly gift
    expect(reached).toBe(off);
    expect(await bonuses(ctx, c.id, 'weekly:')).toHaveLength(1);
    await ctx.close();
  });
});

describe('the licence card carries the rewards', () => {
  it('has the documented shape, counts this week and the run, and lists the recent gifts without raw reasons', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    await setRewards(ctx, { streak: { enabled: true, everyWeeks: 2, giftCredits: 1 }, weeklyGoal: { enabled: true, cases: 3, giftCredits: 2 } });
    const dentist = await walletDentist(ctx);
    ctx.setNow(inWeek(0));
    await charge(ctx, dentist.token);
    let rewards = (await licenceOf(ctx, dentist.token)).rewards!;
    expect(licenceRewardsSchema.safeParse(rewards).success).toBe(true);
    expect(rewards).toMatchObject({ week: WEEK0, weekly: { cases: 1, rewarded: false }, streak: { weeks: 1, lastWeek: WEEK0, lastGiftWeek: null }, giftsEarned: 0, recent: [] });

    ctx.setNow(inWeek(1));
    await charge(ctx, dentist.token);
    await charge(ctx, dentist.token);
    await charge(ctx, dentist.token);
    rewards = (await licenceOf(ctx, dentist.token)).rewards!;
    expect(licenceRewardsSchema.safeParse(rewards).success).toBe(true);
    expect(rewards.week).toBe(WEEK0 + 1);
    expect(rewards.weekly).toEqual({ cases: 3, rewarded: true });
    expect(rewards.streak).toEqual({ weeks: 2, lastWeek: WEEK0 + 1, lastGiftWeek: WEEK0 + 1 });
    expect(rewards.giftsEarned).toBe(3); // 2 weekly + 1 streak
    expect(rewards.recent.map((g) => [g.kind, g.cases]).sort()).toEqual([['streak', 1], ['weekly', 2]]);
    expect(JSON.stringify(rewards)).not.toContain('weekly:');

    // A quiet week: the run is alive while last week qualified, and gone after a gap.
    ctx.setNow(inWeek(2));
    expect((await licenceOf(ctx, dentist.token)).rewards!.streak.weeks).toBe(2);
    ctx.setNow(inWeek(3));
    expect((await licenceOf(ctx, dentist.token)).rewards!.streak.weeks).toBe(0);
    // Gifts older than 30 days drop out of `recent` but stay in the total.
    ctx.setNow(inWeek(8));
    const old = (await licenceOf(ctx, dentist.token)).rewards!;
    expect(old.recent).toEqual([]);
    expect(old.giftsEarned).toBe(3);
    await ctx.close();
  });

  it('is still a valid card with the same level and wallet numbers as before', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const dentist = await walletDentist(ctx);
    ctx.setNow(inWeek(0));
    await charge(ctx, dentist.token);
    const claims = await licenceOf(ctx, dentist.token);
    expect(claims.wallet?.balance).toBe(1_000_000 - PRICE);
    expect(claims.level).toMatchObject({ id: 'bronze', cases: 2 }); // the used trial case and this one
    await ctx.close();
  });
});

describe('GET /v1/wallet/gifts', () => {
  it('needs a login and starts empty', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    expect((await api(ctx, null, '/v1/wallet/gifts')).status).toBe(401);
    const dentist = await makeUser(ctx, 'user');
    expect(await json(await api(ctx, dentist.token, '/v1/wallet/gifts'))).toEqual({ gifts: [] });
    await ctx.close();
  });

  it('labels each gift by kind and never shows the raw reason, staff notes, recharge bonuses or other dentists', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const dentist = await makeUser(ctx, 'user');
    const other = await makeUser(ctx, 'user');
    const owner = await makeUser(ctx, 'owner');
    const price = 1_000;
    const t = ctx.now();
    const gift = (userId: string, amount: number, reason: string | null, at: number, extra: Partial<typeof walletLedger.$inferInsert> = {}) =>
      ctx.db.insert(walletLedger).values({ userId, kind: 'bonus', amount, reason, createdAt: new Date(at), ...extra });
    await gift(dentist.id, 2 * price, 'level:silver', t - 5 * 1000);
    await gift(dentist.id, 1 * price, streakReason(WEEK0), t - 4 * 1000);
    await gift(dentist.id, 3 * price, weeklyReason(WEEK0), t - 3 * 1000);
    await gift(dentist.id, 2 * price, 'referral:inviter:someone', t - 2 * 1000);
    await gift(dentist.id, 1 * price, 'campaign:eid', t - 1000);
    await gift(dentist.id, 9 * price, 'level:nonsense', t); // not a known level: left out
    await gift(dentist.id, 9 * price, 'secret staff note', t); // not a known kind: left out
    await gift(other.id, 7 * price, 'level:gold', t); // somebody else
    // An admin adjustment carrying staff text never appears.
    expect((await api(ctx, owner.token, `/v1/admin/users/${dentist.id}/wallet/adjust`, { body: { amount: 5 * price, reason: 'goodwill after the outage level:gold' } })).status).toBe(201);
    await syncBalanceStmt(ctx.db, dentist.id);

    const res = await api(ctx, dentist.token, '/v1/wallet/gifts');
    expect(res.status).toBe(200);
    const body = await json<{ gifts: { id: string; kind: string; cases: number; levelId?: string; at: number }[] }>(res);
    expect(body.gifts.map((g) => [g.kind, g.cases, g.levelId])).toEqual([
      ['campaign', 1, undefined],
      ['invite', 2, undefined],
      ['weekly', 3, undefined],
      ['streak', 1, undefined],
      ['level', 2, 'silver'],
    ]);
    for (const g of body.gifts) expect(Object.keys(g).sort()).toEqual(g.levelId ? ['at', 'cases', 'id', 'kind', 'levelId'] : ['at', 'cases', 'id', 'kind']);
    const text = JSON.stringify(body);
    for (const leak of ['goodwill', 'outage', 'secret', 'someone', 'eid', 'weekly:', 'streak:', 'referral:', 'campaign:', rewardWeekIso(WEEK0)]) expect(text).not.toContain(leak);
    await ctx.close();
  });

  it('answers with the newest 100 at most, in two database calls', async () => {
    const meter = { calls: 0 };
    const ctx = await createTestContext({ simpleCatalogue: true, d1Meter: meter });
    const dentist = await makeUser(ctx, 'user');
    for (let i = 0; i < 105; i++) await ctx.db.insert(walletLedger).values({ userId: dentist.id, kind: 'bonus', amount: 1_000, reason: 'campaign:c' + i, createdAt: new Date(ctx.now() + i) });
    meter.calls = 0;
    const res = await api(ctx, dentist.token, '/v1/wallet/gifts');
    const calls = meter.calls;
    const body = await json<{ gifts: { at: number }[] }>(res);
    expect(body.gifts).toHaveLength(100);
    expect(body.gifts[0]!.at).toBeGreaterThan(body.gifts[99]!.at);
    expect(calls).toBeLessThanOrEqual(2 + 2); // the access-token check reads the account; the endpoint itself costs two
    await ctx.close();
  });

  it('counts streak and weekly gifts in the wallet page total', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const dentist = await makeUser(ctx, 'user');
    await ctx.db.insert(walletLedger).values({ userId: dentist.id, kind: 'bonus', amount: 2_000, reason: streakReason(WEEK0), createdAt: new Date(ctx.now()) });
    await ctx.db.insert(walletLedger).values({ userId: dentist.id, kind: 'bonus', amount: 1_000, reason: weeklyReason(WEEK0), createdAt: new Date(ctx.now()) });
    await syncBalanceStmt(ctx.db, dentist.id);
    expect((await json(await api(ctx, dentist.token, '/v1/wallet'))).giftsEarned).toBe(3);
    await ctx.close();
  });
});

describe('five loyalty levels', () => {
  it('pays each level gift once and the licence names the level and the next one', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const tier = (id: string, minCases: number, giftCredits: number) => ({ id, name: { en: id, ar: id }, minCases, giftCredits });
    const levels = { enabled: true, tiers: [tier('bronze', 0, 0), tier('silver', 2, 1), tier('gold', 3, 2), tier('platinum', 4, 3), tier('diamond', 6, 4)] };
    const value = { ...DEFAULT_ENGAGEMENT_SETTINGS, levels };
    await ctx.db.insert(appSettings).values({ key: 'engagement', value }).onConflictDoUpdate({ target: appSettings.key, set: { value } });
    const dentist = await walletDentist(ctx); // 1 trial case already counted
    for (let i = 0; i < 4; i++) await charge(ctx, dentist.token); // 5 cases: silver, gold and platinum reached
    const levelGifts = (await bonuses(ctx, dentist.id, 'level:')).map((r) => [r.reason, r.amount]).sort();
    expect(levelGifts).toEqual([['level:gold', 2_000], ['level:platinum', 3_000], ['level:silver', 1_000]]);
    const claims = await licenceOf(ctx, dentist.token);
    expect(claims.level).toMatchObject({ id: 'platinum', cases: 5, next: { id: 'diamond', minCases: 6, giftCredits: 4 } });
    await charge(ctx, dentist.token);
    expect((await licenceOf(ctx, dentist.token)).level).toMatchObject({ id: 'diamond', next: null });
    expect(await bonuses(ctx, dentist.id, 'level:')).toHaveLength(4);
    await ctx.close();
  });
});
